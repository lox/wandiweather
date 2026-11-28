package imagegen

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/forecast"
	"github.com/openai/openai-go/v3"
	"github.com/openai/openai-go/v3/option"
)

func TestNewGenerator(t *testing.T) {
	t.Run("missing api key", func(t *testing.T) {
		t.Setenv("OPENAI_API_KEY", "")
		if _, err := NewGenerator(); err == nil {
			t.Fatal("NewGenerator() error = nil, want non-nil")
		}
	})

	t.Run("uses active default model", func(t *testing.T) {
		t.Setenv("OPENAI_API_KEY", "test-key")
		gen, err := NewGenerator()
		if err != nil {
			t.Fatalf("NewGenerator() error = %v", err)
		}
		if gen.model != "gpt-image-2.6-flare" {
			t.Fatalf("gen.model = %q, want %q", gen.model, "gpt-image-2.6-flare")
		}
	})
}

func TestGeneratorGenerate_UsesActiveModelAndDecodesPNG(t *testing.T) {
	t.Parallel()

	wantBytes := []byte("\x89PNG\r\n\x1a\nfake-png-payload")
	var gotReq struct {
		Model        string `json:"model"`
		Prompt       string `json:"prompt"`
		Size         string `json:"size"`
		Quality      string `json:"quality"`
		OutputFormat string `json:"output_format"`
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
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

	gen := &Generator{
		client: openai.NewClient(
			option.WithAPIKey("test-key"),
			option.WithBaseURL(srv.URL),
			option.WithMaxRetries(0),
		),
		model: defaultModel,
	}

	gotBytes, err := gen.Generate(
		context.Background(),
		forecast.ConditionStorm,
		forecast.TimeDay,
		forecast.SmokeClear,
		time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC),
	)
	if err != nil {
		t.Fatalf("Generate() error = %v", err)
	}
	if string(gotBytes) != string(wantBytes) {
		t.Fatalf("Generate() bytes = %q, want %q", gotBytes, wantBytes)
	}
	if gotReq.Model != "gpt-image-2.6-flare" {
		t.Fatalf("model = %q, want %q", gotReq.Model, "gpt-image-2.6-flare")
	}
	if gotReq.Size != "1536x1024" {
		t.Fatalf("size = %q, want %q", gotReq.Size, "1536x1024")
	}
	if gotReq.Quality != "low" {
		t.Fatalf("quality = %q, want %q", gotReq.Quality, "low")
	}
	if gotReq.OutputFormat != "png" {
		t.Fatalf("output_format = %q, want %q", gotReq.OutputFormat, "png")
	}
	if !strings.Contains(gotReq.Prompt, "Wandiligong") {
		t.Fatalf("prompt = %q, want Wandiligong valley description", gotReq.Prompt)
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
		client: openai.NewClient(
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
	)
	if err == nil {
		t.Fatal("Generate() error = nil, want non-nil")
	}
	if !strings.Contains(err.Error(), "400 Bad Request") {
		t.Fatalf("Generate() error = %q, want 400 Bad Request", err.Error())
	}
}
