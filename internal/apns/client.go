package apns

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net/http"
	neturl "net/url"
	"os"
	"strings"
	"sync"
	"time"
)

const (
	productionHost = "https://api.push.apple.com"
	sandboxHost    = "https://api.sandbox.push.apple.com"
	defaultBundle  = "com.wandiweather.app"
	jwtTTL         = 45 * time.Minute // Apple accepts tokens for up to 60 minutes.
)

// ErrInvalidToken indicates APNs rejected the device/activity push token
// (e.g. 410 Unregistered or 400 BadDeviceToken) so callers should clear it.
var ErrInvalidToken = errors.New("apns: invalid or unregistered token")

// Config configures an APNs HTTP/2 client using token-based (.p8) auth.
type Config struct {
	KeyID          string
	TeamID         string
	BundleID       string
	PrivateKeyPEM  []byte
	ProductionHost string // Optional override for tests.
	SandboxHost    string // Optional override for tests.
	HTTPClient     *http.Client
	Now            func() time.Time
}

// Client sends ActivityKit Live Activity pushes directly to APNs over HTTP/2
// using Go stdlib crypto and net/http (zero external dependencies).
type Client struct {
	keyID          string
	teamID         string
	bundleID       string
	key            *ecdsa.PrivateKey
	productionHost string
	sandboxHost    string
	httpClient     *http.Client
	now            func() time.Time

	jwtMu     sync.Mutex
	cachedJWT string
	jwtIssued time.Time
}

// Sender is the minimal interface used by Evaluator for easy testing.
type Sender interface {
	SendLiveActivity(ctx context.Context, token string, sandbox bool, payload []byte) error
}

// NewClient constructs a validated APNs Client from a .p8 PEM private key.
func NewClient(cfg Config) (*Client, error) {
	if strings.TrimSpace(cfg.KeyID) == "" {
		return nil, fmt.Errorf("apns: missing key ID")
	}
	if strings.TrimSpace(cfg.TeamID) == "" {
		return nil, fmt.Errorf("apns: missing team ID")
	}
	if len(cfg.PrivateKeyPEM) == 0 {
		return nil, fmt.Errorf("apns: missing private key PEM")
	}
	key, err := parseP8PrivateKey(cfg.PrivateKeyPEM)
	if err != nil {
		return nil, err
	}
	bundleID := strings.TrimSpace(cfg.BundleID)
	if bundleID == "" {
		bundleID = defaultBundle
	}
	prod := cfg.ProductionHost
	if prod == "" {
		prod = productionHost
	}
	sbx := cfg.SandboxHost
	if sbx == "" {
		sbx = sandboxHost
	}
	httpClient := cfg.HTTPClient
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 5 * time.Second}
	}
	nowFn := cfg.Now
	if nowFn == nil {
		nowFn = time.Now
	}
	return &Client{
		keyID:          strings.TrimSpace(cfg.KeyID),
		teamID:         strings.TrimSpace(cfg.TeamID),
		bundleID:       bundleID,
		key:            key,
		productionHost: strings.TrimRight(prod, "/"),
		sandboxHost:    strings.TrimRight(sbx, "/"),
		httpClient:     httpClient,
		now:            nowFn,
	}, nil
}

// NewClientFromEnv loads APNs credentials from environment variables:
//   - APNS_KEY_ID
//   - APNS_TEAM_ID
//   - APNS_KEY_B64 (base64-encoded .p8) or APNS_KEY_PATH (path to .p8)
//   - APNS_BUNDLE_ID (optional, defaults to com.wandiweather.app)
//
// Returns (nil, nil) when no APNs variables are set so APNs stays cleanly optional.
func NewClientFromEnv() (*Client, error) {
	keyID := strings.TrimSpace(os.Getenv("APNS_KEY_ID"))
	teamID := strings.TrimSpace(os.Getenv("APNS_TEAM_ID"))
	keyB64 := strings.TrimSpace(os.Getenv("APNS_KEY_B64"))
	keyPath := strings.TrimSpace(os.Getenv("APNS_KEY_PATH"))
	bundleID := strings.TrimSpace(os.Getenv("APNS_BUNDLE_ID"))

	if keyID == "" && teamID == "" && keyB64 == "" && keyPath == "" {
		return nil, nil
	}
	var pemBytes []byte
	var err error
	switch {
	case keyB64 != "":
		pemBytes, err = base64.StdEncoding.DecodeString(keyB64)
		if err != nil {
			return nil, fmt.Errorf("apns: decode APNS_KEY_B64: %w", err)
		}
	case keyPath != "":
		pemBytes, err = os.ReadFile(keyPath)
		if err != nil {
			return nil, fmt.Errorf("apns: read APNS_KEY_PATH: %w", err)
		}
	default:
		return nil, fmt.Errorf("apns: set APNS_KEY_B64 or APNS_KEY_PATH when APNS_KEY_ID/APNS_TEAM_ID are configured")
	}

	return NewClient(Config{
		KeyID:         keyID,
		TeamID:        teamID,
		BundleID:      bundleID,
		PrivateKeyPEM: pemBytes,
	})
}

func parseP8PrivateKey(pemBytes []byte) (*ecdsa.PrivateKey, error) {
	block, _ := pem.Decode(pemBytes)
	if block == nil {
		return nil, fmt.Errorf("apns: invalid PEM block in private key")
	}
	parsed, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		ecKey, ecErr := x509.ParseECPrivateKey(block.Bytes)
		if ecErr != nil {
			return nil, fmt.Errorf("apns: parse private key: %w", err)
		}
		parsed = ecKey
	}
	key, ok := parsed.(*ecdsa.PrivateKey)
	if !ok {
		return nil, fmt.Errorf("apns: private key is not ECDSA")
	}
	if key.Curve != elliptic.P256() {
		return nil, fmt.Errorf("apns: expected P-256 ECDSA key, got %s", key.Curve.Params().Name)
	}
	return key, nil
}

// SendLiveActivity delivers a pre-encoded Live Activity JSON payload to APNs.
func (c *Client) SendLiveActivity(ctx context.Context, token string, sandbox bool, payload []byte) error {
	jwt, err := c.bearerToken()
	if err != nil {
		return err
	}

	host := c.productionHost
	if sandbox {
		host = c.sandboxHost
	}
	url := fmt.Sprintf("%s/3/device/%s", host, token)

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(payload))
	if err != nil {
		return fmt.Errorf("apns: build request: %w", err)
	}
	req.Header.Set("authorization", "bearer "+jwt)
	req.Header.Set("apns-push-type", "liveactivity")
	req.Header.Set("apns-topic", c.bundleID+".push-type.liveactivity")
	req.Header.Set("apns-priority", "10")
	req.Header.Set("content-type", "application/json")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		// url.Error's message includes the request URL, which holds the token.
		var urlErr *neturl.Error
		if errors.As(err, &urlErr) {
			return fmt.Errorf("apns: send request: %s: %w", urlErr.Op, urlErr.Err)
		}
		return fmt.Errorf("apns: send request: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusOK {
		return nil
	}

	body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	var apnsErr struct {
		Reason string `json:"reason"`
	}
	_ = json.Unmarshal(body, &apnsErr)

	if resp.StatusCode == http.StatusGone ||
		apnsErr.Reason == "BadDeviceToken" ||
		apnsErr.Reason == "Unregistered" ||
		apnsErr.Reason == "DeviceTokenNotForTopic" {
		return fmt.Errorf("%w: status=%d reason=%s", ErrInvalidToken, resp.StatusCode, apnsErr.Reason)
	}
	return fmt.Errorf("apns: rejected status=%d reason=%s body=%s", resp.StatusCode, apnsErr.Reason, strings.TrimSpace(string(body)))
}

func (c *Client) bearerToken() (string, error) {
	c.jwtMu.Lock()
	defer c.jwtMu.Unlock()

	now := c.now().UTC()
	if c.cachedJWT != "" && now.Sub(c.jwtIssued) < jwtTTL {
		return c.cachedJWT, nil
	}

	headerJSON, err := json.Marshal(struct {
		Alg string `json:"alg"`
		Kid string `json:"kid"`
	}{Alg: "ES256", Kid: c.keyID})
	if err != nil {
		return "", err
	}
	claimsJSON, err := json.Marshal(struct {
		Iss string `json:"iss"`
		Iat int64  `json:"iat"`
	}{Iss: c.teamID, Iat: now.Unix()})
	if err != nil {
		return "", err
	}

	signingInput := base64.RawURLEncoding.EncodeToString(headerJSON) + "." + base64.RawURLEncoding.EncodeToString(claimsJSON)
	digest := sha256.Sum256([]byte(signingInput))
	r, s, err := ecdsa.Sign(rand.Reader, c.key, digest[:])
	if err != nil {
		return "", fmt.Errorf("apns: sign JWT: %w", err)
	}

	sig := make([]byte, 64)
	rBytes := r.Bytes()
	sBytes := s.Bytes()
	copy(sig[32-len(rBytes):32], rBytes)
	copy(sig[64-len(sBytes):64], sBytes)

	tok := signingInput + "." + base64.RawURLEncoding.EncodeToString(sig)
	c.cachedJWT = tok
	c.jwtIssued = now
	return tok, nil
}
