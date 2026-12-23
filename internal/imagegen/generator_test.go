package imagegen

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/iotest"
	"time"

	"github.com/lox/wandiweather/internal/forecast"
	"github.com/openai/openai-go/v3"
	"github.com/openai/openai-go/v3/option"
)

func clearWorkloadIdentity(t *testing.T) {
	t.Helper()
	for _, name := range []string{"OPENAI_IDENTITY_PROVIDER_ID", "OPENAI_SERVICE_ACCOUNT_ID", "OPENAI_K8S_TOKEN_PATH"} {
		t.Setenv(name, "") // Restore the original environment on cleanup.
		if err := os.Unsetenv(name); err != nil {
			t.Fatal(err)
		}
	}
}

func TestNewGenerator_MissingAPIKey(t *testing.T) {
	clearWorkloadIdentity(t)
	t.Setenv("OPENAI_API_KEY", "")
	if _, err := NewGenerator(); err == nil {
		t.Fatal("NewGenerator() error = nil, want non-nil")
	}
}

func TestNewGeneratorRejectsMixedOrIncompleteIdentity(t *testing.T) {
	t.Setenv("OPENAI_API_KEY", "test-key")
	for _, name := range []string{"OPENAI_IDENTITY_PROVIDER_ID", "OPENAI_SERVICE_ACCOUNT_ID", "OPENAI_K8S_TOKEN_PATH"} {
		clearWorkloadIdentity(t)
		t.Setenv(name, "partial")
		if _, err := NewGenerator(); err == nil {
			t.Fatalf("fell back to an API key with only %s set", name)
		}
	}
	for _, tc := range []struct{ key, provider, account, path string }{
		{"test-key", "provider", "account", "/token"},
		{"test-key", "provider", "", ""},
		{"", "", "account", "/token"},
		{"", "provider", "", "/token"},
		{"", "provider", "account", ""},
	} {
		t.Setenv("OPENAI_API_KEY", tc.key)
		t.Setenv("OPENAI_IDENTITY_PROVIDER_ID", tc.provider)
		t.Setenv("OPENAI_SERVICE_ACCOUNT_ID", tc.account)
		t.Setenv("OPENAI_K8S_TOKEN_PATH", tc.path)
		if _, err := NewGenerator(); err == nil {
			t.Fatal("accepted mixed or incomplete workload identity")
		}
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func workloadGenerator(t *testing.T) (*Generator, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "token")
	t.Setenv("OPENAI_API_KEY", "")
	t.Setenv("OPENAI_IDENTITY_PROVIDER_ID", "provider")
	t.Setenv("OPENAI_SERVICE_ACCOUNT_ID", "account")
	t.Setenv("OPENAI_K8S_TOKEN_PATH", path)
	t.Setenv("OPENAI_BASE_URL", "https://unrelated.invalid")
	gen, err := NewGenerator()
	if err != nil {
		t.Fatal(err)
	}
	return gen, path
}

func TestWorkloadIdentityRetriesOnlyOneExplicitRejection(t *testing.T) {
	gen, path := workloadGenerator(t)
	if err := os.WriteFile(path, []byte("projected"), 0600); err != nil {
		t.Fatal(err)
	}
	var exchanges, attempts int
	var status int
	var truncated bool
	var accepted string
	transport := roundTripFunc(func(r *http.Request) (*http.Response, error) {
		defer r.Body.Close()
		w := httptest.NewRecorder()
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Host == "auth.openai.com" {
			exchanges++
			fmt.Fprintf(w, `{"access_token":"fresh-%d","expires_in":500}`, exchanges)
		} else {
			attempts++
			if status == 0 {
				return nil, io.ErrUnexpectedEOF
			}
			if accepted != "" && r.Header.Get("Authorization") == accepted {
				w.WriteString(`{"data":[{"b64_json":"cG5n"}]}`)
			} else {
				w.WriteHeader(status)
				if truncated {
					resp := w.Result()
					resp.Body = io.NopCloser(iotest.ErrReader(io.ErrUnexpectedEOF))
					return resp, nil
				}
				w.WriteString(`{"error":{"message":"rejected"}}`)
			}
		}
		return w.Result(), nil
	})
	gen.images.Options = append(gen.images.Options, option.WithHTTPClient(&http.Client{Transport: transport}))
	for _, tc := range []struct {
		accept                    string
		failure, requests, tokens int
		truncated                 bool
	}{
		{"Bearer fresh-1", http.StatusUnauthorized, 1, 1, false},
		{"Bearer fresh-2", http.StatusUnauthorized, 2, 2, false},
		{"", http.StatusServiceUnavailable, 1, 2, false},
		{"", 0, 1, 2, false},
		{"Bearer fresh-3", http.StatusUnauthorized, 2, 3, true},
		{"", http.StatusUnauthorized, 2, 4, false},
	} {
		accepted, status, attempts, truncated = tc.accept, tc.failure, 0, tc.truncated
		_, err := gen.Generate(t.Context(), forecast.ConditionStorm, forecast.TimeDay, forecast.SmokeClear, time.Now(), Landscape)
		if (err != nil) != (accepted == "") || attempts != tc.requests || exchanges != tc.tokens {
			t.Fatalf("status %d: %d attempts, %d exchanges, error %v", status, attempts, exchanges, err)
		}
	}
}

func TestWorkloadIdentityRotationAndRecovery(t *testing.T) {
	gen, path := workloadGenerator(t)
	var exchanges, images int
	transport := roundTripFunc(func(r *http.Request) (*http.Response, error) {
		defer r.Body.Close()
		w := httptest.NewRecorder()
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.String() {
		case "https://auth.openai.com/oauth/token":
			exchanges++
			var body map[string]string
			if json.NewDecoder(r.Body).Decode(&body) != nil || body["identity_provider_id"] != "provider" ||
				body["service_account_id"] != "account" || r.Header.Get("Authorization") != "" {
				t.Fatal("invalid exchange")
			}
			switch body["subject_token"] {
			case "first":
				w.WriteString(`{"access_token":"one","expires_in":0}`)
			case "outage":
				w.WriteHeader(http.StatusServiceUnavailable)
			case "rotated":
				w.WriteString(`{"access_token":"two","expires_in":500}`)
			default:
				w.WriteHeader(http.StatusForbidden)
				w.WriteString(`{"error":"invalid_grant","error_description":"wrong-subject"}`)
			}
		case "https://api.openai.com/v1/images/generations":
			want := "Bearer two"
			if images == 0 {
				want = "Bearer one"
			}
			if r.Header.Get("Authorization") != want {
				t.Fatal("inference did not use the exchanged bearer")
			}
			images++
			w.WriteString(`{"data":[{"b64_json":"cG5n"}]}`)
		default:
			t.Fatal("unexpected destination")
		}
		return w.Result(), nil
	})
	gen.images.Options = append(gen.images.Options, option.WithHTTPClient(&http.Client{Transport: transport}))
	for _, token := range []string{"first", "wrong-subject", "outage", "rotated", "rotated"} {
		if err := os.WriteFile(path, []byte(token), 0600); err != nil {
			t.Fatal(err)
		}
		data, err := gen.Generate(t.Context(), forecast.ConditionStorm, forecast.TimeDay, forecast.SmokeClear, time.Now(), Landscape)
		if token == "wrong-subject" || token == "outage" {
			if err == nil || strings.Contains(err.Error(), token) || images != 1 {
				t.Fatal("denied identity must stop before inference and redact the provider response")
			}
		} else if err != nil || string(data) != "png" {
			t.Fatalf("expected image: %v", err)
		}
	}
	if exchanges != 4 || images != 3 {
		t.Fatalf("got %d exchanges, %d images; expected reuse of the unexpired bearer", exchanges, images)
	}
}

func TestGeneratorGenerate_UsesActiveModelAndDecodesPNG(t *testing.T) {
	clearWorkloadIdentity(t)
	t.Setenv("OPENAI_API_KEY", "test-key")

	wantBytes := []byte("\x89PNG\r\n\x1a\nfake-png-payload")
	var gotReq struct {
		Model        string `json:"model"`
		Prompt       string `json:"prompt"`
		Size         string `json:"size"`
		Quality      string `json:"quality"`
		OutputFormat string `json:"output_format"`
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer test-key" {
			t.Error("missing API key authentication")
		}
		if r.Method != http.MethodPost || r.URL.Path != "/images/generations" {
			t.Errorf("unexpected request: %s %s", r.Method, r.URL.Path)
			http.NotFound(w, r)
			return
		}
		if err := json.NewDecoder(r.Body).Decode(&gotReq); err != nil {
			t.Errorf("decode request: %v", err)
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"created": time.Now().Unix(),
			"data": []map[string]string{
				{"b64_json": base64.StdEncoding.EncodeToString(wantBytes)},
			},
		})
	}))
	t.Cleanup(srv.Close)

	t.Setenv("OPENAI_BASE_URL", srv.URL)
	gen, err := NewGenerator()
	if err != nil {
		t.Fatalf("NewGenerator() error = %v", err)
	}

	tests := []struct {
		shape           Shape
		wantSize        string
		wantComposition string
	}{
		{Landscape, "1536x1024", "Wide panoramic composition"},
		{Portrait, "1024x1536", "Tall portrait composition"},
	}
	for _, tt := range tests {
		gotBytes, err := gen.Generate(
			context.Background(),
			forecast.ConditionStorm,
			forecast.TimeDay,
			forecast.SmokeClear,
			time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC),
			tt.shape,
		)
		if err != nil {
			t.Fatalf("Generate(%s) error = %v", tt.shape, err)
		}
		if string(gotBytes) != string(wantBytes) {
			t.Fatalf("Generate(%s) bytes = %q, want %q", tt.shape, gotBytes, wantBytes)
		}
		if gotReq.Model != "gpt-image-2.6-flare" {
			t.Fatalf("model = %q, want %q", gotReq.Model, "gpt-image-2.6-flare")
		}
		if gotReq.Size != tt.wantSize {
			t.Fatalf("%s size = %q, want %q", tt.shape, gotReq.Size, tt.wantSize)
		}
		if gotReq.Quality != "medium" {
			t.Fatalf("quality = %q, want %q", gotReq.Quality, "medium")
		}
		if gotReq.OutputFormat != "png" {
			t.Fatalf("output_format = %q, want %q", gotReq.OutputFormat, "png")
		}
		if !strings.Contains(gotReq.Prompt, "Wandiligong") || !strings.Contains(gotReq.Prompt, tt.wantComposition) {
			t.Fatalf("%s prompt = %q, want Wandiligong and %q", tt.shape, gotReq.Prompt, tt.wantComposition)
		}
	}
}

func TestGeneratorGenerate_ReturnsAPIError(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"error":{"message":"The model does not exist.","type":"image_generation_user_error","param":"model","code":"invalid_value"}}`))
	}))
	t.Cleanup(srv.Close)

	gen := &Generator{
		images: openai.NewImageService(
			option.WithAPIKey("test-key"),
			option.WithBaseURL(srv.URL),
			option.WithMaxRetries(0),
		),
		model: defaultModel,
	}

	_, err := gen.Generate(
		context.Background(),
		forecast.ConditionClearCool,
		forecast.TimeDay,
		forecast.SmokeClear,
		time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC),
		Landscape,
	)
	if err == nil {
		t.Fatal("Generate() error = nil, want non-nil")
	}
	if !strings.Contains(err.Error(), "400 Bad Request") {
		t.Fatalf("Generate() error = %q, want 400 Bad Request", err.Error())
	}
}
