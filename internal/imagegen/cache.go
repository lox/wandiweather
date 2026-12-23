package imagegen

import (
	"log"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/lox/wandiweather/internal/forecast"
)

// Cache provides file-based caching for generated weather images.
type Cache struct {
	dir      string
	maxAge   time.Duration
	disabled bool
}

// NewCache creates a new image cache in the specified directory.
// Images are refreshed after maxAge to provide variety.
// If the directory cannot be created, the cache is disabled.
func NewCache(dir string) *Cache {
	if err := os.MkdirAll(dir, 0755); err != nil {
		log.Printf("image cache disabled: could not create directory %q: %v", dir, err)
		return &Cache{disabled: true}
	}
	return &Cache{
		dir:    dir,
		maxAge: 7 * 24 * time.Hour, // Refresh weekly for variety
	}
}

// path returns the cache file path for a condition.
func (c *Cache) path(condition forecast.WeatherCondition) string {
	return filepath.Join(c.dir, "weather_"+string(condition)+".png")
}

// Get retrieves a cached image if it exists and is not stale.
// Returns the image bytes and true if found, or nil and false if not cached or stale.
func (c *Cache) Get(condition forecast.WeatherCondition) ([]byte, bool) {
	if c.disabled || !isSafeConditionKey(condition) {
		return nil, false
	}

	path := c.path(condition)
	info, err := os.Stat(path)
	if err != nil {
		return nil, false
	}

	// Check if stale
	if time.Since(info.ModTime()) > c.maxAge {
		return nil, false
	}

	data, err := os.ReadFile(path)
	if err != nil {
		return nil, false
	}

	return data, true
}

// Set stores an image in the cache using an atomic write (temp file + rename).
func (c *Cache) Set(condition forecast.WeatherCondition, data []byte) error {
	if c.disabled || !isSafeConditionKey(condition) {
		return nil
	}

	return writeFileAtomic(c.path(condition), data)
}

func writeFileAtomic(finalPath string, data []byte) error {
	dir := filepath.Dir(finalPath)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}

	tmpFile, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return err
	}
	tmpPath := tmpFile.Name()
	cleanup := func() {
		_ = os.Remove(tmpPath)
	}

	if _, err := tmpFile.Write(data); err != nil {
		_ = tmpFile.Close()
		cleanup()
		return err
	}
	if err := tmpFile.Close(); err != nil {
		cleanup()
		return err
	}
	if err := os.Chmod(tmpPath, 0644); err != nil {
		cleanup()
		return err
	}
	if err := os.Rename(tmpPath, finalPath); err != nil {
		cleanup()
		return err
	}
	return nil
}

// GetFallback returns a fresh landscape painting, optionally excluding smoke.
func (c *Cache) GetFallback(smokeFreeOnly bool) ([]byte, bool) {
	if c.disabled {
		return nil, false
	}

	entries, err := os.ReadDir(c.dir)
	if err != nil {
		return nil, false
	}

	for _, entry := range entries {
		if entry.IsDir() || filepath.Ext(entry.Name()) != ".png" || strings.HasSuffix(entry.Name(), "_portrait.png") {
			continue
		}
		if smokeFreeOnly && !strings.HasSuffix(entry.Name(), "_"+string(forecast.SmokeClear)+".png") {
			continue
		}

		path := filepath.Join(c.dir, entry.Name())
		info, err := entry.Info()
		if err != nil {
			continue
		}

		// Skip stale images
		if time.Since(info.ModTime()) > c.maxAge {
			continue
		}

		data, err := os.ReadFile(path)
		if err == nil {
			return data, true
		}
	}

	return nil, false
}
