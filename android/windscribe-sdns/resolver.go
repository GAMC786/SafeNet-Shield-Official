// Package sdns provides the SafeNet DNS resolver used by the WireGuard
// packet path. Resolver settings are converted to a DNS stamp before use so
// hostname bootstrap can be pinned to an address resolved before tunnel start.
package sdns

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/AdguardTeam/dnsproxy/upstream"
	"github.com/ameshkov/dnsstamps"
	"github.com/miekg/dns"
)

const (
	defaultTimeout       = 10 * time.Second
	maxInFlightExchanges = 32
	configStampPrefix    = "sdns://safenet-config/"
)

var (
	ErrInvalidStamp     = errors.New("invalid SDNS stamp")
	ErrUnsupportedStamp = errors.New("unsupported SDNS stamp protocol")
	ErrInvalidQuestion  = errors.New("DNS message must contain exactly one question")
	ErrNotQuestion      = errors.New("DNS message contains response records")
	ErrExchangeTimeout  = errors.New("DNS exchange timed out")
)

// Resolver is safe for concurrent Exchange calls.
type Resolver struct {
	upstream  upstream.Upstream
	timeout   time.Duration
	closeOnce sync.Once
	closeErr  error
	inFlight  chan struct{}
}

// New validates stamp and creates a resolver without making a network request.
// Supported stamp protocols are DNSCrypt, DoH, DoT, and DoQ. ODoH and relay
// stamps are intentionally rejected because dnsproxy's upstream package does
// not implement them as recursive DNS resolvers.
func New(stamp string, timeout time.Duration) (*Resolver, error) {
	if stamp == "" {
		return nil, fmt.Errorf("%w: stamp is empty", ErrInvalidStamp)
	}
	if strings.HasPrefix(stamp, configStampPrefix) {
		var err error
		stamp, err = stampFromConfig(stamp)
		if err != nil {
			return nil, err
		}
	}
	parsed, err := dnsstamps.NewServerStampFromString(stamp)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidStamp, err)
	}

	switch parsed.Proto {
	case dnsstamps.StampProtoTypePlain,
		dnsstamps.StampProtoTypeDNSCrypt,
		dnsstamps.StampProtoTypeDoH,
		dnsstamps.StampProtoTypeTLS,
		dnsstamps.StampProtoTypeDoQ:
	default:
		return nil, fmt.Errorf("%w: %v", ErrUnsupportedStamp, parsed.Proto)
	}
	host, _, splitErr := net.SplitHostPort(parsed.ServerAddrStr)
	if splitErr != nil {
		host = parsed.ServerAddrStr
	}
	if net.ParseIP(strings.Trim(host, "[]")) == nil {
		return nil, fmt.Errorf("%w: hostname bootstrap is disabled", ErrInvalidStamp)
	}
	if timeout <= 0 {
		timeout = defaultTimeout
	}
	// AddressToUpstream performs the remaining protocol/address validation.
	// It constructs clients only; no exchange or bootstrap query occurs here.
	u, err := upstream.AddressToUpstream(stamp, &upstream.Options{Timeout: timeout})
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidStamp, err)
	}
	return &Resolver{
		upstream: u,
		timeout:  timeout,
		inFlight: make(chan struct{}, maxInFlightExchanges),
	}, nil
}

// ConfigStamp packages a selected SafeNet resolver for the Android
// WireGuard bridge. The value is an internal metadata envelope, not a public
// DNS stamp; New validates and converts it before creating an upstream.
func ConfigStamp(config ResolverConfig) (string, error) {
	raw, err := json.Marshal(config)
	if err != nil {
		return "", fmt.Errorf("%w: invalid resolver configuration", ErrInvalidStamp)
	}
	if len(raw) > 4096 {
		return "", fmt.Errorf("%w: resolver configuration is too large", ErrInvalidStamp)
	}
	return configStampPrefix + base64.RawURLEncoding.EncodeToString(raw), nil
}

type ResolverConfig struct {
	Type        string `json:"type"`
	Primary     string `json:"primaryAddress"`
	BootstrapIP string `json:"bootstrapIp,omitempty"`
}

func stampFromConfig(encoded string) (string, error) {
	payload, err := base64.RawURLEncoding.DecodeString(strings.TrimPrefix(encoded, configStampPrefix))
	if err != nil || len(payload) == 0 || len(payload) > 4096 {
		return "", fmt.Errorf("%w: resolver configuration envelope is invalid", ErrInvalidStamp)
	}
	var config ResolverConfig
	if err := json.Unmarshal(payload, &config); err != nil {
		return "", fmt.Errorf("%w: resolver configuration is invalid", ErrInvalidStamp)
	}
	if config.Type == "sdns" {
		if !strings.HasPrefix(config.Primary, "sdns://") {
			return "", fmt.Errorf("%w: selected resolver stamp is invalid", ErrInvalidStamp)
		}
		return config.Primary, nil
	}

	proto := dnsstamps.StampProtoTypePlain
	port := "53"
	host := strings.TrimSpace(config.Primary)
	path := ""
	switch config.Type {
	case "plain":
	case "dot":
		proto = dnsstamps.StampProtoTypeTLS
		port = "853"
	case "doh":
		proto = dnsstamps.StampProtoTypeDoH
		port = "443"
		endpoint, parseErr := url.Parse(config.Primary)
		if parseErr != nil || endpoint.Scheme != "https" || endpoint.Hostname() == "" {
			return "", fmt.Errorf("%w: DoH endpoint must be an HTTPS URL", ErrInvalidStamp)
		}
		host = endpoint.Hostname()
		path = endpoint.EscapedPath()
		if path == "" {
			path = "/dns-query"
		}
		if endpoint.RawQuery != "" {
			path += "?" + endpoint.RawQuery
		}
	default:
		return "", fmt.Errorf("%w: unsupported resolver type %q", ErrUnsupportedStamp, config.Type)
	}

	serverIP := net.ParseIP(strings.Trim(config.BootstrapIP, "[]"))
	if serverIP == nil && config.Type == "plain" {
		serverIP = net.ParseIP(strings.Trim(host, "[]"))
	}
	if serverIP == nil {
		return "", fmt.Errorf("%w: resolver bootstrap IP is required", ErrInvalidStamp)
	}
	if config.Type == "plain" {
		host = ""
	}
	serverAddress := net.JoinHostPort(serverIP.String(), port)
	return (&dnsstamps.ServerStamp{
		Proto:         proto,
		ServerAddrStr: serverAddress,
		ProviderName:  host,
		Path:          path,
	}).String(), nil
}

// Exchange forwards one DNS question and returns its packed response.
// The input must be a query, not a response or multi-question message.
func (r *Resolver) Exchange(ctx context.Context, rawDNSMessage []byte) ([]byte, error) {
	if r == nil || r.upstream == nil {
		return nil, errors.New("SDNS resolver is nil")
	}
	if ctx == nil {
		return nil, errors.New("DNS exchange context is nil")
	}
	req := new(dns.Msg)
	if err := req.Unpack(rawDNSMessage); err != nil {
		return nil, fmt.Errorf("invalid DNS message: %w", err)
	}
	if len(req.Question) != 1 {
		return nil, ErrInvalidQuestion
	}
	if len(req.Answer) != 0 || len(req.Ns) != 0 {
		return nil, ErrNotQuestion
	}
	for _, extra := range req.Extra {
		if _, ok := extra.(*dns.OPT); !ok {
			return nil, ErrNotQuestion
		}
	}

	exchangeCtx, cancel := context.WithTimeout(ctx, r.timeout)
	defer cancel()
	select {
	case r.inFlight <- struct{}{}:
	case <-exchangeCtx.Done():
		if errors.Is(exchangeCtx.Err(), context.DeadlineExceeded) {
			return nil, ErrExchangeTimeout
		}
		return nil, exchangeCtx.Err()
	}
	result := make(chan exchangeResult, 1)
	go func() {
		defer func() { <-r.inFlight }()
		resp, err := r.upstream.Exchange(req)
		result <- exchangeResult{resp: resp, err: err}
	}()
	select {
	case <-exchangeCtx.Done():
		if errors.Is(exchangeCtx.Err(), context.DeadlineExceeded) {
			return nil, ErrExchangeTimeout
		}
		return nil, exchangeCtx.Err()
	case result := <-result:
		if result.err != nil {
			return nil, fmt.Errorf("SDNS exchange failed: %w", result.err)
		}
		if result.resp == nil {
			return nil, errors.New("SDNS exchange returned an empty response")
		}
		response, err := result.resp.Pack()
		if err != nil {
			return nil, fmt.Errorf("invalid SDNS response: %w", err)
		}
		return response, nil
	}
}

// Close releases resolver resources. It is safe to call more than once.
func (r *Resolver) Close() error {
	if r == nil || r.upstream == nil {
		return nil
	}
	r.closeOnce.Do(func() { r.closeErr = r.upstream.Close() })
	return r.closeErr
}

type exchangeResult struct {
	resp *dns.Msg
	err  error
}
