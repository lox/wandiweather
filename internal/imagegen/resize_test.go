package imagegen

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"os"
	"testing"
	"time"

	"github.com/lox/wandiweather/internal/forecast"
)

func makeTestPNG(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := range h {
		for x := range w {
			img.Set(x, y, color.RGBA{R: uint8(x % 256), G: uint8(y % 256), B: 180, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}
	return buf.Bytes()
}

func TestResizeBanner(t *testing.T) {
	t.Parallel()

	src := makeTestPNG(t, 1536, 1024)

	jpgBytes, err := ResizeBanner(src, 640, true)
	if err != nil {
		t.Fatalf("ResizeBanner jpeg: %v", err)
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(jpgBytes))
	if err != nil {
		t.Fatalf("DecodeConfig jpeg: %v", err)
	}
	if format != "jpeg" {
		t.Fatalf("format = %q, want jpeg", format)
	}
	if cfg.Width != 640 || cfg.Height != 427 {
		t.Fatalf("dimensions = %dx%d, want 640x427", cfg.Width, cfg.Height)
	}

	// Requesting larger than source preserves source size without upscaling.
	pngBytes, err := ResizeBanner(src, 2000, false)
	if err != nil {
		t.Fatalf("ResizeBanner png: %v", err)
	}
	cfg, format, err = image.DecodeConfig(bytes.NewReader(pngBytes))
	if err != nil {
		t.Fatalf("DecodeConfig png: %v", err)
	}
	if format != "png" || cfg.Width != 1536 || cfg.Height != 1024 {
		t.Fatalf("got %s %dx%d, want png 1536x1024", format, cfg.Width, cfg.Height)
	}
}

func TestCacheResizedInvalidatesWhenBaseUpdated(t *testing.T) {
	t.Parallel()

	cache := NewCache(t.TempDir())
	cond := forecast.ConditionWithTimeAndSmoke(forecast.ConditionClearCool, forecast.TimeDay, forecast.SmokeClear)

	if err := cache.Set(cond, []byte("base-v1")); err != nil {
		t.Fatalf("Set base: %v", err)
	}
	if err := cache.SetResized(cond, 640, true, []byte("resized-v1")); err != nil {
		t.Fatalf("SetResized: %v", err)
	}

	got, ok := cache.GetResized(cond, 640, true)
	if !ok || string(got) != "resized-v1" {
		t.Fatalf("GetResized() = (%q, %v), want (resized-v1, true)", string(got), ok)
	}

	// Simulate regenerating the base image with a newer mtime.
	future := time.Now().Add(2 * time.Second)
	if err := os.Chtimes(cache.path(cond), future, future); err != nil {
		t.Fatalf("Chtimes base: %v", err)
	}

	if _, ok := cache.GetResized(cond, 640, true); ok {
		t.Fatalf("expected stale resized image to be invalidated after base update")
	}

	// Reject traversal/invalid keys safely for both base and resized caches.
	traversal := forecast.WeatherCondition("../../etc/passwd")
	if err := cache.Set(traversal, []byte("bad")); err != nil {
		t.Fatalf("Set traversal returned unexpected err: %v", err)
	}
	if _, ok := cache.Get(traversal); ok {
		t.Fatalf("expected unsafe base condition key to be rejected")
	}
	if err := cache.SetResized(traversal, 640, true, []byte("bad")); err != nil {
		t.Fatalf("SetResized traversal returned unexpected err: %v", err)
	}
	if _, ok := cache.GetResized(traversal, 640, true); ok {
		t.Fatalf("expected unsafe resized condition key to be rejected")
	}

	// Resized files must stay under resized/ and not pollute base cache fallback lookups.
	entries, err := os.ReadDir(cache.dir)
	if err != nil {
		t.Fatalf("ReadDir cache: %v", err)
	}
	var pngFiles []string
	for _, entry := range entries {
		if !entry.IsDir() {
			pngFiles = append(pngFiles, entry.Name())
		}
	}
	wantName := "weather_" + string(cond) + ".png"
	if len(pngFiles) != 1 || pngFiles[0] != wantName {
		t.Fatalf("base cache files = %v, want [%s]", pngFiles, wantName)
	}
}

func TestCacheGetFallbackIgnoresPortraitPaintings(t *testing.T) {
	t.Parallel()

	cache := NewCache(t.TempDir())
	cond := forecast.ConditionWithTimeAndSmoke(forecast.ConditionClearCool, forecast.TimeDay, forecast.SmokeClear)
	if err := cache.Set(Portrait.CacheKey(cond), []byte("portrait")); err != nil {
		t.Fatalf("Set portrait: %v", err)
	}
	if got, ok := cache.GetFallback(false); ok {
		t.Fatalf("GetFallback(false) = %q, want no landscape fallback when only a portrait is cached", got)
	}

	if err := cache.Set(Landscape.CacheKey(cond), []byte("landscape")); err != nil {
		t.Fatalf("Set landscape: %v", err)
	}
	for _, smokeFreeOnly := range []bool{false, true} {
		if got, ok := cache.GetFallback(smokeFreeOnly); !ok || string(got) != "landscape" {
			t.Fatalf("GetFallback(%v) = (%q, %v), want (landscape, true)", smokeFreeOnly, got, ok)
		}
	}
}
