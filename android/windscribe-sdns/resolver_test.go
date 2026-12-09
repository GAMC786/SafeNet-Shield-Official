package sdns

import (
	"context"
	"errors"
	"net/netip"
	"sync/atomic"
	"testing"
	"time"

	"github.com/AdguardTeam/dnsproxy/upstream"
	"github.com/ameshkov/dnsstamps"
	"github.com/miekg/dns"
)

type closeTrackingUpstream struct {
	closeCalls int
	closeErr   error
}

func (u *closeTrackingUpstream) Exchange(*dns.Msg) (*dns.Msg, error) {
	return nil, errors.New("not used")
}

func (u *closeTrackingUpstream) Address() string { return "test" }

func (u *closeTrackingUpstream) Close() error {
	u.closeCalls++
	return u.closeErr
}

func stampFor(proto dnsstamps.StampProtoType) string {
	s := &dnsstamps.ServerStamp{
		ServerAddrStr: netip.MustParseAddrPort("1.2.3.4:443").String(),
		ProviderName:  "resolver.example",
		Path:          "/dns-query",
		Proto:         proto,
	}
	if proto == dnsstamps.StampProtoTypeDNSCrypt {
		s.ServerPk = make([]byte, 32)
		s.ProviderName = "2.dnscrypt-cert.example"
	}
	return s.String()
}

func TestNewAcceptsSupportedStampProtocols(t *testing.T) {
	for _, proto := range []dnsstamps.StampProtoType{
		dnsstamps.StampProtoTypePlain,
		dnsstamps.StampProtoTypeDNSCrypt,
		dnsstamps.StampProtoTypeDoH,
		dnsstamps.StampProtoTypeTLS,
		dnsstamps.StampProtoTypeDoQ,
	} {
		t.Run(proto.String(), func(t *testing.T) {
			r, err := New(stampFor(proto), time.Second)
			if err != nil {
				t.Fatalf("New() error = %v", err)
			}
			_ = r.Close()
		})
	}
}

func TestNewRejectsMalformedAndUnsupportedStamps(t *testing.T) {
	for _, stamp := range []string{"", "sdns://not-base64", "sdns://CA"} {
		if r, err := New(stamp, time.Second); err == nil || r != nil {
			t.Fatalf("New(%q) = resolver %v, error %v; want rejection", stamp, r, err)
		}
	}
}

func TestConfigStampBuildsBootstrappedProviderStamps(t *testing.T) {
	tests := []struct {
		name     string
		config   ResolverConfig
		proto    dnsstamps.StampProtoType
		address  string
		provider string
		path     string
	}{
		{
			name:    "plain IPv4",
			config:  ResolverConfig{Type: "plain", Primary: "1.1.1.1"},
			proto:   dnsstamps.StampProtoTypePlain,
			address: "1.1.1.1:53",
		},
		{
			name:     "DoT",
			config:   ResolverConfig{Type: "dot", Primary: "family.cloudflare-dns.com", BootstrapIP: "1.1.1.3"},
			proto:    dnsstamps.StampProtoTypeTLS,
			address:  "1.1.1.3:853",
			provider: "family.cloudflare-dns.com",
		},
		{
			name:     "DoH",
			config:   ResolverConfig{Type: "doh", Primary: "https://dns.google/dns-query", BootstrapIP: "8.8.8.8"},
			proto:    dnsstamps.StampProtoTypeDoH,
			address:  "8.8.8.8:443",
			provider: "dns.google",
			path:     "/dns-query",
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			envelope, err := ConfigStamp(test.config)
			if err != nil {
				t.Fatal(err)
			}
			stamp, err := stampFromConfig(envelope)
			if err != nil {
				t.Fatal(err)
			}
			parsed, err := dnsstamps.NewServerStampFromString(stamp)
			if err != nil {
				t.Fatal(err)
			}
			if parsed.Proto != test.proto || parsed.ServerAddrStr != test.address ||
				parsed.ProviderName != test.provider || parsed.Path != test.path {
				t.Fatalf("stamp = %#v, want proto=%v address=%q provider=%q path=%q",
					parsed, test.proto, test.address, test.provider, test.path)
			}
			if _, err := New(envelope, time.Second); err != nil {
				t.Fatalf("New(envelope) error = %v", err)
			}
		})
	}
}

func TestConfigStampBuildsBootstrappedSecondaryEndpoints(t *testing.T) {
	tests := []struct {
		name          string
		config        ResolverConfig
		proto         dnsstamps.StampProtoType
		serverAddress string
		provider      string
		path          string
	}{
		{
			name:          "plain",
			config:        ResolverConfig{Type: "plain", Primary: "1.1.1.1", Secondary: "8.8.8.8"},
			proto:         dnsstamps.StampProtoTypePlain,
			serverAddress: "8.8.8.8:53",
		},
		{
			name:          "DoT",
			config:        ResolverConfig{Type: "dot", Primary: "dns.primary.example", BootstrapIP: "1.1.1.1", Secondary: "dns.backup.example", SecondaryBootstrap: "8.8.8.8"},
			proto:         dnsstamps.StampProtoTypeTLS,
			serverAddress: "8.8.8.8:853",
			provider:      "dns.backup.example",
		},
		{
			name:          "DoH",
			config:        ResolverConfig{Type: "doh", Primary: "https://primary.example/dns-query", BootstrapIP: "1.1.1.1", Secondary: "https://backup.example/resolve", SecondaryBootstrap: "8.8.8.8"},
			proto:         dnsstamps.StampProtoTypeDoH,
			serverAddress: "8.8.8.8:443",
			provider:      "backup.example",
			path:          "/resolve",
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			envelope, err := ConfigStamp(test.config)
			if err != nil {
				t.Fatal(err)
			}
			_, secondary, err := stampsFromConfig(envelope)
			if err != nil {
				t.Fatal(err)
			}
			parsed, err := dnsstamps.NewServerStampFromString(secondary)
			if err != nil {
				t.Fatal(err)
			}
			if parsed.Proto != test.proto || parsed.ServerAddrStr != test.serverAddress ||
				parsed.ProviderName != test.provider || parsed.Path != test.path {
				t.Fatalf("secondary stamp = %#v, want proto=%v address=%q provider=%q path=%q",
					parsed, test.proto, test.serverAddress, test.provider, test.path)
			}
			resolver, err := New(envelope, time.Second)
			if err != nil {
				t.Fatalf("New(envelope) error = %v", err)
			}
			if resolver.secondary == nil {
				t.Fatal("New(envelope) did not create a secondary upstream")
			}
			if err := resolver.Close(); err != nil {
				t.Fatalf("Close() error = %v", err)
			}
		})
	}
}

func TestConfigStampRejectsInvalidSecondaryEndpoint(t *testing.T) {
	tests := []ResolverConfig{
		{Type: "plain", Primary: "1.1.1.1", Secondary: "backup.example"},
		{Type: "dot", Primary: "dns.example", BootstrapIP: "1.1.1.1", Secondary: "backup.example"},
		{Type: "doh", Primary: "https://dns.example/query", BootstrapIP: "1.1.1.1", Secondary: "http://backup.example/query", SecondaryBootstrap: "8.8.8.8"},
		{Type: "doh", Primary: "https://dns.example/query", BootstrapIP: "1.1.1.1", Secondary: "https://user@backup.example/query", SecondaryBootstrap: "8.8.8.8"},
		{Type: "doh", Primary: "https://dns.example/query", BootstrapIP: "1.1.1.1", Secondary: "https://backup.example:99999/query", SecondaryBootstrap: "8.8.8.8"},
		{Type: "sdns", Primary: "sdns://valid-stamp", Secondary: "8.8.8.8"},
	}
	for _, config := range tests {
		envelope, err := ConfigStamp(config)
		if err != nil {
			t.Fatal(err)
		}
		if _, _, err := stampsFromConfig(envelope); err == nil {
			t.Fatalf("stampsFromConfig(%+v) unexpectedly succeeded", config)
		}
	}
}

func TestConfigStampRejectsMissingBootstrapAndInvalidDoH(t *testing.T) {
	for _, config := range []ResolverConfig{
		{Type: "dot", Primary: "dns.example"},
		{Type: "doh", Primary: "http://dns.example/query", BootstrapIP: "1.2.3.4"},
		{Type: "plain", Primary: "resolver.example"},
	} {
		envelope, err := ConfigStamp(config)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := stampFromConfig(envelope); err == nil {
			t.Fatalf("stampFromConfig(%+v) unexpectedly succeeded", config)
		}
	}
}

func TestExchangeRejectsNonQuestionMessagesWithoutNetwork(t *testing.T) {
	r, err := New(stampFor(dnsstamps.StampProtoTypeTLS), time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()

	response := new(dns.Msg)
	response.SetReply(&dns.Msg{})
	raw, err := response.Pack()
	if err != nil {
		t.Fatal(err)
	}
	_, err = r.Exchange(context.Background(), raw)
	if !errors.Is(err, ErrInvalidQuestion) {
		t.Fatalf("Exchange() error = %v, want ErrInvalidQuestion", err)
	}
}

func TestExchangeRejectsMalformedMessage(t *testing.T) {
	r, err := New(stampFor(dnsstamps.StampProtoTypeDoQ), time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	_, err = r.Exchange(context.Background(), []byte{1, 2, 3})
	if err == nil {
		t.Fatal("Exchange() unexpectedly accepted malformed DNS")
	}
}

func TestCloseReturnsTheSameErrorIdempotently(t *testing.T) {
	closeErr := errors.New("close failed")
	upstream := &closeTrackingUpstream{closeErr: closeErr}
	r := &Resolver{
		upstream:        upstream,
		timeout:         time.Second,
		inFlight:        make(chan struct{}, maxInFlightExchanges),
		secondaryFlight: make(chan struct{}, maxInFlightExchanges),
	}
	if err := r.Close(); !errors.Is(err, closeErr) {
		t.Fatalf("first Close() error = %v, want %v", err, closeErr)
	}
	if err := r.Close(); !errors.Is(err, closeErr) {
		t.Fatalf("second Close() error = %v, want %v", err, closeErr)
	}
	if upstream.closeCalls != 1 {
		t.Fatalf("upstream Close() called %d times, want once", upstream.closeCalls)
	}
}

type scriptedUpstream struct {
	calls    atomic.Int32
	response *dns.Msg
	err      error
	called   chan struct{}
}

func (u *scriptedUpstream) Exchange(req *dns.Msg) (*dns.Msg, error) {
	u.calls.Add(1)
	if u.called != nil {
		select {
		case u.called <- struct{}{}:
		default:
		}
	}
	if u.err != nil {
		return nil, u.err
	}
	if u.response != nil {
		return u.response.Copy(), nil
	}
	response := new(dns.Msg)
	response.SetReply(req)
	return response, nil
}

func (u *scriptedUpstream) Address() string { return "scripted" }
func (u *scriptedUpstream) Close() error    { return nil }

var _ upstream.Upstream = (*scriptedUpstream)(nil)

func TestExchangeUsesSecondaryOnlyAfterPrimaryFailure(t *testing.T) {
	tests := []struct {
		name          string
		primaryErr    error
		secondaryErr  error
		wantErr       bool
		wantPrimary   int
		wantSecondary int
	}{
		{name: "primary success", wantPrimary: 1},
		{name: "secondary success", primaryErr: errors.New("primary unavailable"), wantPrimary: 1, wantSecondary: 1},
		{name: "total failure", primaryErr: errors.New("primary unavailable"), secondaryErr: errors.New("secondary unavailable"), wantErr: true, wantPrimary: 1, wantSecondary: 1},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			primary := &scriptedUpstream{err: test.primaryErr}
			secondary := &scriptedUpstream{err: test.secondaryErr}
			resolver := &Resolver{
				upstream:        primary,
				secondary:       secondary,
				timeout:         time.Second,
				inFlight:        make(chan struct{}, maxInFlightExchanges),
				secondaryFlight: make(chan struct{}, maxInFlightExchanges),
			}
			query := new(dns.Msg)
			query.SetQuestion("example.com.", dns.TypeA)
			raw, err := query.Pack()
			if err != nil {
				t.Fatal(err)
			}
			response, err := resolver.Exchange(context.Background(), raw)
			if (err != nil) != test.wantErr {
				t.Fatalf("Exchange() error = %v, wantErr %t", err, test.wantErr)
			}
			if !test.wantErr {
				var decoded dns.Msg
				if unpackErr := decoded.Unpack(response); unpackErr != nil {
					t.Fatalf("response is invalid DNS: %v", unpackErr)
				}
				if decoded.Id != query.Id || len(decoded.Question) != 1 {
					t.Fatalf("response = %+v, does not match query", &decoded)
				}
			}
			if primary.calls.Load() != int32(test.wantPrimary) || secondary.calls.Load() != int32(test.wantSecondary) {
				t.Fatalf("upstream calls = primary:%d secondary:%d, want primary:%d secondary:%d",
					primary.calls.Load(), secondary.calls.Load(), test.wantPrimary, test.wantSecondary)
			}
		})
	}
}

func TestExchangeFailureIsBoundedAndFallsBackAfterTimeout(t *testing.T) {
	primary := &blockingUpstream{release: make(chan struct{})}
	secondary := &scriptedUpstream{}
	resolver := &Resolver{
		upstream:        primary,
		secondary:       secondary,
		timeout:         20 * time.Millisecond,
		inFlight:        make(chan struct{}, maxInFlightExchanges),
		secondaryFlight: make(chan struct{}, maxInFlightExchanges),
	}
	query := new(dns.Msg)
	query.SetQuestion("example.com.", dns.TypeA)
	raw, err := query.Pack()
	if err != nil {
		t.Fatal(err)
	}
	response, err := resolver.Exchange(context.Background(), raw)
	if err != nil {
		t.Fatalf("Exchange() error = %v", err)
	}
	if len(response) == 0 || secondary.calls.Load() != 1 || primary.calls.Load() != 1 {
		t.Fatalf("timeout fallback result length=%d calls primary:%d secondary:%d",
			len(response), primary.calls.Load(), secondary.calls.Load())
	}
	close(primary.release)
}

func TestExchangeDoesNotFallbackAfterCallerCancellation(t *testing.T) {
	primary := &scriptedUpstream{err: errors.New("primary unavailable")}
	secondary := &scriptedUpstream{}
	resolver := &Resolver{
		upstream:        primary,
		secondary:       secondary,
		timeout:         time.Second,
		inFlight:        make(chan struct{}, maxInFlightExchanges),
		secondaryFlight: make(chan struct{}, maxInFlightExchanges),
	}
	query := new(dns.Msg)
	query.SetQuestion("example.com.", dns.TypeA)
	raw, err := query.Pack()
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := resolver.Exchange(ctx, raw); !errors.Is(err, context.Canceled) {
		t.Fatalf("Exchange() error = %v, want context.Canceled", err)
	}
	if primary.calls.Load() != 0 || secondary.calls.Load() != 0 {
		t.Fatalf("cancelled exchange reached upstreams: primary:%d secondary:%d",
			primary.calls.Load(), secondary.calls.Load())
	}
}

type blockingUpstream struct {
	calls   atomic.Int32
	release chan struct{}
}

func (u *blockingUpstream) Exchange(*dns.Msg) (*dns.Msg, error) {
	u.calls.Add(1)
	<-u.release
	return nil, errors.New("primary exchange released")
}

func (u *blockingUpstream) Address() string { return "blocking" }
func (u *blockingUpstream) Close() error    { return nil }
