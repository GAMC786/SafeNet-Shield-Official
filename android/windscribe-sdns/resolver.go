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
	"strconv"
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
	upstream        upstream.Upstream
	secondary       upstream.Upstream
	timeout         time.Duration
	closeOnce       sync.Once
	closeErr        error
	inFlight        chan struct{}
	secondaryFlight chan struct{}
}

// New validates stamp and creates a resolver without making a network request.
// Supported stamp protocols are DNSCrypt, DoH, DoT, and DoQ. ODoH and relay
// stamps are intentionally rejected because dnsproxy's upstream package does
// not implement them as recursive DNS resolvers.
func New(stamp string, timeout time.Duration) (*Resolver, error) {
	if stamp == "" {
		return nil, fmt.Errorf("%w: stamp is empty", ErrInvalidStamp)
	}
	var secondaryStamp string
	if strings.HasPrefix(stamp, configStampPrefix) {
		var err error
		stamp, secondaryStamp, err = stampsFromConfig(stamp)
		if err != nil {
			return nil, err
		}
	}
	if timeout <= 0 {
		timeout = defaultTimeout
	}
	primary, err := newUpstream(stamp, timeout)
	if err != nil {
		return nil, err
	}
	var secondary upstream.Upstream
	if secondaryStamp != "" {
		secondary, err = newUpstream(secondaryStamp, timeout)
		if err != nil {
			_ = primary.Close()
			return nil, err
		}
	}
	return &Resolver{
		upstream:        primary,
		secondary:       secondary,
		timeout:         timeout,
		inFlight:        make(chan struct{}, maxInFlightExchanges),
		secondaryFlight: make(chan struct{}, maxInFlightExchanges),
	}, nil
}

func newUpstream(stamp string, timeout time.Duration) (upstream.Upstream, error) {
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
	// AddressToUpstream performs the remaining protocol/address validation.
	// It constructs clients only; no exchange or bootstrap query occurs here.
	u, err := upstream.AddressToUpstream(stamp, &upstream.Options{Timeout: timeout})
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidStamp, err)
	}
	return u, nil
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
	Type               string `json:"type"`
	Primary            string `json:"primaryAddress"`
	BootstrapIP        string `json:"bootstrapIp,omitempty"`
	Secondary          string `json:"secondaryAddress,omitempty"`
	SecondaryBootstrap string `json:"secondaryBootstrapIp,omitempty"`
}

func stampFromConfig(encoded string) (string, error) {
	primary, _, err := stampsFromConfig(encoded)
	return primary, err
}

func stampsFromConfig(encoded string) (string, string, error) {
	payload, err := base64.RawURLEncoding.DecodeString(strings.TrimPrefix(encoded, configStampPrefix))
	if err != nil || len(payload) == 0 || len(payload) > 4096 {
		return "", "", fmt.Errorf("%w: resolver configuration envelope is invalid", ErrInvalidStamp)
	}
	var config ResolverConfig
	if err := json.Unmarshal(payload, &config); err != nil {
		return "", "", fmt.Errorf("%w: resolver configuration is invalid", ErrInvalidStamp)
	}
	if config.Type == "sdns" {
		if !strings.HasPrefix(config.Primary, "sdns://") || strings.TrimSpace(config.Secondary) != "" {
			return "", "", fmt.Errorf("%w: selected resolver stamp is invalid", ErrInvalidStamp)
		}
		return config.Primary, "", nil
	}

	primary, err := stampForConfigEndpoint(config.Type, config.Primary, config.BootstrapIP)
	if err != nil {
		return "", "", err
	}
	secondaryAddress := strings.TrimSpace(config.Secondary)
	if secondaryAddress == "" {
		return primary, "", nil
	}
	secondary, err := stampForConfigEndpoint(config.Type, secondaryAddress, config.SecondaryBootstrap)
	if err != nil {
		return "", "", fmt.Errorf("invalid secondary resolver: %w", err)
	}
	return primary, secondary, nil
}

func stampForConfigEndpoint(resolverType, address, bootstrapIP string) (string, error) {
	proto := dnsstamps.StampProtoTypePlain
	port := "53"
	host := strings.TrimSpace(address)
	path := ""
	switch resolverType {
	case "plain":
	case "dot":
		proto = dnsstamps.StampProtoTypeTLS
		port = "853"
	case "doh":
		proto = dnsstamps.StampProtoTypeDoH
		port = "443"
		endpoint, parseErr := url.Parse(address)
		if parseErr != nil || !strings.EqualFold(endpoint.Scheme, "https") ||
			endpoint.Hostname() == "" || endpoint.User != nil || endpoint.Fragment != "" {
			return "", fmt.Errorf("%w: DoH endpoint must be an HTTPS URL without credentials or fragments", ErrInvalidStamp)
		}
		host = endpoint.Hostname()
		if endpoint.Port() != "" {
			customPort, portErr := strconv.Atoi(endpoint.Port())
			if portErr != nil || customPort < 1 || customPort > 65535 {
				return "", fmt.Errorf("%w: DoH endpoint port is invalid", ErrInvalidStamp)
			}
			port = endpoint.Port()
		}
		path = endpoint.EscapedPath()
		if path == "" {
			path = "/dns-query"
		}
		if endpoint.RawQuery != "" {
			path += "?" + endpoint.RawQuery
		}
	default:
		return "", fmt.Errorf("%w: unsupported resolver type %q", ErrUnsupportedStamp, resolverType)
	}

	serverIP := net.ParseIP(strings.Trim(bootstrapIP, "[]"))
	if serverIP == nil && resolverType == "plain" {
		serverIP = net.ParseIP(strings.Trim(host, "[]"))
	}
	if serverIP == nil {
		return "", fmt.Errorf("%w: resolver bootstrap IP is required", ErrInvalidStamp)
	}
	if resolverType == "plain" {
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

	attemptTimeout := r.timeout
	if attemptTimeout <= 0 {
		attemptTimeout = defaultTimeout
	}
	totalTimeout := attemptTimeout
	if r.secondary != nil {
		if totalTimeout > time.Duration((1<<63-1)/2) {
			totalTimeout = time.Duration(1<<63 - 1)
		} else {
			totalTimeout *= 2
		}
	}
	exchangeCtx, cancel := context.WithTimeout(ctx, totalTimeout)
	defer cancel()
	primaryCtx, cancelPrimary := context.WithTimeout(exchangeCtx, attemptTimeout)
	response, primaryErr := r.exchangeWithTimeout(primaryCtx, r.upstream, r.inFlight, req)
	cancelPrimary()
	if primaryErr == nil {
		return response, nil
	}
	if r.secondary == nil {
		return nil, fmt.Errorf("SDNS primary exchange failed: %w", primaryErr)
	}
	if err := exchangeCtx.Err(); err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return nil, ErrExchangeTimeout
		}
		return nil, err
	}
	secondaryCtx, cancelSecondary := context.WithTimeout(exchangeCtx, attemptTimeout)
	defer cancelSecondary()
	response, secondaryErr := r.exchangeWithTimeout(secondaryCtx, r.secondary, r.secondaryFlight, req)
	if secondaryErr != nil {
		return nil, fmt.Errorf("SDNS primary exchange failed (%v); secondary exchange failed: %w", primaryErr, secondaryErr)
	}
	return response, nil
}

func (r *Resolver) exchangeWithTimeout(ctx context.Context, u upstream.Upstream, inFlight chan struct{}, req *dns.Msg) ([]byte, error) {
	if err := ctx.Err(); err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return nil, ErrExchangeTimeout
		}
		return nil, err
	}
	select {
	case inFlight <- struct{}{}:
	case <-ctx.Done():
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return nil, ErrExchangeTimeout
		}
		return nil, ctx.Err()
	}
	if err := ctx.Err(); err != nil {
		<-inFlight
		if errors.Is(err, context.DeadlineExceeded) {
			return nil, ErrExchangeTimeout
		}
		return nil, err
	}
	result := make(chan exchangeResult, 1)
	request := req.Copy()
	go func() {
		defer func() { <-inFlight }()
		resp, err := u.Exchange(request)
		result <- exchangeResult{resp: resp, err: err}
	}()
	select {
	case <-ctx.Done():
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return nil, ErrExchangeTimeout
		}
		return nil, ctx.Err()
	case result := <-result:
		if result.err != nil {
			return nil, result.err
		}
		if result.resp == nil {
			return nil, errors.New("DNS exchange returned an empty response")
		}
		response, err := result.resp.Pack()
		if err != nil {
			return nil, fmt.Errorf("invalid DNS response: %w", err)
		}
		return response, nil
	}
}

// Close releases resolver resources. It is safe to call more than once.
func (r *Resolver) Close() error {
	if r == nil || r.upstream == nil {
		return nil
	}
	r.closeOnce.Do(func() {
		r.closeErr = r.upstream.Close()
		if r.secondary != nil {
			r.closeErr = errors.Join(r.closeErr, r.secondary.Close())
		}
	})
	return r.closeErr
}

type exchangeResult struct {
	resp *dns.Msg
	err  error
}
