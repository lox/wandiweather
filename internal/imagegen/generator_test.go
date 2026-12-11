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

func TestNewGenerator_MissingAPIKey(t *testing.T) {
	t.Setenv("OPENAI_API_KEY", "")
	if _, err := NewGenerator(); err == nil {
		t.Fatal("NewGenerator() error = nil, want non-nil")
	}
}

func TestGeneratorGenerate_UsesActiveModelAndDecodesPNG(t *testing.T) {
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

	gen, err := NewGenerator()
	if err != nil {
		t.Fatalf("NewGenerator() error = %v", err)
	}
	gen.client = openai.NewClient(
		option.WithAPIKey("test-key"),
		option.WithBaseURL(srv.URL),
		option.WithMaxRetries(0),
	)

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
		Landscape,
	)
	if err == nil {
		t.Fatal("Generate() error = nil, want non-nil")
	}
	if !strings.Contains(err.Error(), "400 Bad Request") {
		t.Fatalf("Generate() error = %q, want 400 Bad Request", err.Error())
	}
}
