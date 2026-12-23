package imagegen

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/lox/wandiweather/internal/forecast"
	"github.com/openai/openai-go/v3"
	"github.com/openai/openai-go/v3/auth"
	"github.com/openai/openai-go/v3/option"
)

const defaultModel = "gpt-image-2.6-flare"

// Generator handles weather image generation using OpenAI's API.
type Generator struct {
	images    openai.ImageService
	model     string
	federated bool
}

// NewGenerator uses exactly one credential source. The SDK reopens the
// projected file on exchange, so kubelet rotation needs no restart.
func NewGenerator() (*Generator, error) {
	apiKey := os.Getenv("OPENAI_API_KEY")
	provider, hasProvider := os.LookupEnv("OPENAI_IDENTITY_PROVIDER_ID")
	account, hasAccount := os.LookupEnv("OPENAI_SERVICE_ACCOUNT_ID")
	path, hasPath := os.LookupEnv("OPENAI_K8S_TOKEN_PATH")
	if hasProvider || hasAccount || hasPath {
		if provider == "" || account == "" || path == "" || apiKey != "" {
			return nil, errors.New("OpenAI workload identity requires provider ID, service account ID and token path without OPENAI_API_KEY")
		}
		// Use the service directly so ambient SDK headers and OPENAI_BASE_URL
		// cannot redirect a federated bearer to a different endpoint.
		images := openai.NewImageService(option.WithEnvironmentProduction(), option.WithMaxRetries(0),
			option.WithWorkloadIdentity(auth.WorkloadIdentity{
				IdentityProviderID:   provider,
				ServiceAccountID:     account,
				Provider:             auth.K8sServiceAccountTokenProvider(path),
				RefreshBufferSeconds: 60, // The SDK default exceeds the 10-minute projection.
			}))
		return &Generator{images: images, model: defaultModel, federated: true}, nil
	}
	if apiKey == "" {
		return nil, errors.New("no OpenAI credentials configured")
	}
	return &Generator{images: openai.NewClient(option.WithAPIKey(apiKey)).Images, model: defaultModel}, nil
}

// Shape is a painting's orientation.
type Shape string

const (
	// Landscape is the 1536x1024 banner used by the web page and the iOS app.
	Landscape Shape = "landscape"
	// Portrait is a 1024x1536 painting composed for phone screens.
	Portrait Shape = "portrait"
)

// CacheKey returns the cache key for a condition painted in this shape.
// Landscape keeps the bare condition so existing cached paintings stay valid.
func (s Shape) CacheKey(condition forecast.WeatherCondition) forecast.WeatherCondition {
	if s == Portrait {
		return condition + "_portrait"
	}
	return condition
}

// Generate creates an image for the given weather condition, time of day, smoke level and shape.
// Returns the image as PNG bytes.
func (g *Generator) Generate(ctx context.Context, condition forecast.WeatherCondition, tod forecast.TimeOfDay, smoke forecast.SmokeLevel, t time.Time, shape Shape) ([]byte, error) {
	moon := forecast.GetMoonPhase(t)
	prompt := forecast.BuildPromptWithTimeAndMoonAndSmoke(condition, tod, moon, smoke)
	fullCondition := forecast.ConditionWithTimeAndSmoke(condition, tod, smoke)

	size := openai.ImageGenerateParamsSize1536x1024
	composition := "Wide panoramic composition suitable for a website header banner."
	if shape == Portrait {
		size = openai.ImageGenerateParamsSize1024x1536
		composition = "Tall portrait composition for a phone screen: open sky across the upper half, the mountains and valley across the lower half."
	}
	prompt += "\n\nComposition: " + composition

	log.Printf("Generating %s weather image for: %s (moon: %s)", shape, fullCondition, moon)

	params := openai.ImageGenerateParams{
		Model:        g.model,
		Prompt:       prompt,
		Size:         size,
		Quality:      openai.ImageGenerateParamsQualityMedium, // Low looked soft when shown full-bleed
		OutputFormat: openai.ImageGenerateParamsOutputFormatPNG,
	}
	var response *http.Response
	resp, err := g.images.Generate(ctx, params, option.WithResponseInto(&response))
	// The SDK evicts the bearer on 401 even if reading the error body fails.
	// Only replay that explicit rejection: other failures may have incurred a charge.
	if g.federated && response != nil && response.StatusCode == http.StatusUnauthorized && ctx.Err() == nil {
		resp, err = g.images.Generate(ctx, params)
	}
	if err != nil {
		return nil, fmt.Errorf("image generation failed: %w", err)
	}

	if len(resp.Data) == 0 {
		return nil, errors.New("no image data returned")
	}

	// Decode base64 image data
	imageData := resp.Data[0].B64JSON
	if imageData == "" {
		return nil, errors.New("empty image data returned")
	}

	imageBytes, err := base64.StdEncoding.DecodeString(imageData)
	if err != nil {
		return nil, fmt.Errorf("failed to decode image data: %w", err)
	}

	log.Printf("Successfully generated image for: %s (%d bytes)", fullCondition, len(imageBytes))
	return imageBytes, nil
}
