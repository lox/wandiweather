package httputil

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"time"
)

const DefaultTimeout = 30 * time.Second

// NewClient returns an HTTP client with standard timeout configuration.
func NewClient() *http.Client {
	return &http.Client{
		Timeout: DefaultTimeout,
	}
}

// Get strips the request URL from transport errors before they reach the
// ingest audit log. Weather Underground and Ecowitt put keys in the query.
func Get(ctx context.Context, client *http.Client, endpoint string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, errors.New("invalid weather request URL")
	}
	resp, err := client.Do(req)
	if e, ok := err.(*url.Error); ok {
		return nil, e.Err
	}
	return resp, err
}
