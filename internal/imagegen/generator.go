package imagegen

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"log"
	"os"
	"time"

	"github.com/lox/wandiweather/internal/forecast"
	"github.com/openai/openai-go/v3"
	"github.com/openai/openai-go/v3/option"
)

const defaultModel = "gpt-image-2.6-flare"

// Generator handles weather image generation using OpenAI's API.
type Generator struct {
	client openai.Client
	model  string
}

// NewGenerator creates a new image generator.
// It reads the OPENAI_API_KEY environment variable for authentication.
func NewGenerator() (*Generator, error) {
	apiKey := os.Getenv("OPENAI_API_KEY")
	if apiKey == "" {
		return nil, errors.New("OPENAI_API_KEY environment variable not set")
	}

	client := openai.NewClient(
		option.WithAPIKey(apiKey),
	)

	return &Generator{
		client: client,
		model:  defaultModel,
	}, nil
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

	resp, err := g.client.Images.Generate(ctx, openai.ImageGenerateParams{
		Model:        g.model,
		Prompt:       prompt,
		Size:         size,
		Quality:      openai.ImageGenerateParamsQualityMedium, // Low looked soft when shown full-bleed
		OutputFormat: openai.ImageGenerateParamsOutputFormatPNG,
	})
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
