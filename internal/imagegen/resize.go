package imagegen

import (
	"bytes"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"os"
	"path/filepath"
	"strings"

	"github.com/lox/wandiweather/internal/forecast"
	"golang.org/x/image/draw"
)

func isSafeConditionKey(condition forecast.WeatherCondition) bool {
	s := string(condition)
	if s == "" || len(s) > 64 {
		return false
	}
	for _, r := range s {
		if !((r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '_') {
			return false
		}
	}
	return !strings.Contains(s, "..")
}

// ResizeBanner scales a banner image down to fit within maxWidth while preserving
// aspect ratio. When asJPEG is true it encodes as JPEG (quality 85) for compact
// delivery to mobile widgets; otherwise it encodes as PNG.
func ResizeBanner(srcData []byte, maxWidth int, asJPEG bool) ([]byte, error) {
	if maxWidth <= 0 {
		return nil, fmt.Errorf("invalid max width: %d", maxWidth)
	}

	src, _, err := image.Decode(bytes.NewReader(srcData))
	if err != nil {
		return nil, fmt.Errorf("decode banner image: %w", err)
	}

	bounds := src.Bounds()
	srcW := bounds.Dx()
	srcH := bounds.Dy()
	if srcW <= 0 || srcH <= 0 {
		return nil, fmt.Errorf("invalid source dimensions: %dx%d", srcW, srcH)
	}

	var dst image.Image = src
	if maxWidth < srcW {
		newW := maxWidth
		newH := max(1, (srcH*newW+srcW/2)/srcW)
		scaled := image.NewRGBA(image.Rect(0, 0, newW, newH))
		draw.BiLinear.Scale(scaled, scaled.Bounds(), src, bounds, draw.Over, nil)
		dst = scaled
	}

	var out bytes.Buffer
	if asJPEG {
		if err := jpeg.Encode(&out, dst, &jpeg.Options{Quality: 85}); err != nil {
			return nil, fmt.Errorf("encode resized jpeg: %w", err)
		}
	} else {
		if err := png.Encode(&out, dst); err != nil {
			return nil, fmt.Errorf("encode resized png: %w", err)
		}
	}

	return out.Bytes(), nil
}

func (c *Cache) resizedPath(condition forecast.WeatherCondition, width int, asJPEG bool) string {
	ext := "png"
	if asJPEG {
		ext = "jpg"
	}
	return filepath.Join(c.dir, "resized", fmt.Sprintf("weather_%s_w%d.%s", string(condition), width, ext))
}

// GetResized retrieves a cached resized variant if it exists and is at least as
// fresh as the underlying full-resolution cached image.
func (c *Cache) GetResized(condition forecast.WeatherCondition, width int, asJPEG bool) ([]byte, bool) {
	if c.disabled || !isSafeConditionKey(condition) {
		return nil, false
	}

	resizedPath := c.resizedPath(condition, width, asJPEG)
	resizedInfo, err := os.Stat(resizedPath)
	if err != nil {
		return nil, false
	}

	// Invalidate if the base image was regenerated more recently.
	if baseInfo, err := os.Stat(c.path(condition)); err == nil {
		if baseInfo.ModTime().After(resizedInfo.ModTime()) {
			return nil, false
		}
	}

	data, err := os.ReadFile(resizedPath)
	if err != nil {
		return nil, false
	}
	return data, true
}

// SetResized stores a resized variant using atomic write under a dedicated
// resized/ subdirectory so base cache listing and fallback lookup stay clean.
func (c *Cache) SetResized(condition forecast.WeatherCondition, width int, asJPEG bool, data []byte) error {
	if c.disabled || !isSafeConditionKey(condition) {
		return nil
	}

	finalPath := c.resizedPath(condition, width, asJPEG)
	dir := filepath.Dir(finalPath)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}

	tmpFile, err := os.CreateTemp(dir, "resized-*.tmp")
	if err != nil {
		return err
	}
	tmpPath := tmpFile.Name()
	if _, err := tmpFile.Write(data); err != nil {
		tmpFile.Close()
		os.Remove(tmpPath)
		return err
	}
	if err := tmpFile.Close(); err != nil {
		os.Remove(tmpPath)
		return err
	}
	if err := os.Chmod(tmpPath, 0644); err != nil {
		os.Remove(tmpPath)
		return err
	}
	if err := os.Rename(tmpPath, finalPath); err != nil {
		os.Remove(tmpPath)
		return err
	}
	return nil
}
