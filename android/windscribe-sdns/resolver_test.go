package sdns

import (
	"context"
	"errors"
	"net/netip"
	"testing"
	"time"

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
		upstream: upstream,
		timeout:  time.Second,
		inFlight: make(chan struct{}, maxInFlightExchanges),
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
