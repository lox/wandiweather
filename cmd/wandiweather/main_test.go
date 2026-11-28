package main

import (
	"database/sql"
	"path/filepath"
	"testing"
)

func TestModeRequiresPWSKey(t *testing.T) {
	tests := []struct {
		name                   string
		noPoll                 bool
		once                   bool
		backfill               bool
		daily                  bool
		backfillDaily          bool
		airQualityBackfillDays int
		want                   bool
	}{
		{name: "default server mode requires key", want: true},
		{name: "once requires key", once: true, want: true},
		{name: "history backfill requires key", backfill: true, want: true},
		{name: "history backfill still requires key when combined with air quality backfill", backfill: true, airQualityBackfillDays: 7, want: true},
		{name: "server only does not require key", noPoll: true, want: false},
		{name: "once still requires key when combined with no-poll", noPoll: true, once: true, want: true},
		{name: "daily jobs do not require key", daily: true, want: false},
		{name: "daily jobs outrank once", daily: true, once: true, want: false},
		{name: "daily backfill does not require key", backfillDaily: true, want: false},
		{name: "daily backfill outranks once", backfillDaily: true, once: true, want: false},
		{name: "air quality backfill does not require key", airQualityBackfillDays: 7, want: false},
		{name: "air quality backfill outranks once", airQualityBackfillDays: 7, once: true, want: false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := modeRequiresPWSKey(tt.noPoll, tt.once, tt.backfill, tt.airQualityBackfillDays, tt.daily, tt.backfillDaily)
			if got != tt.want {
				t.Fatalf("modeRequiresPWSKey() = %t, want %t", got, tt.want)
			}
		})
	}
}

func TestSQLiteDSNEnablesForeignKeys(t *testing.T) {
	db, err := sql.Open("sqlite", sqliteDSN(filepath.Join(t.TempDir(), "test.db")))
	if err != nil {
		t.Fatalf("open database: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	var enabled int
	if err := db.QueryRow("PRAGMA foreign_keys").Scan(&enabled); err != nil {
		t.Fatalf("query foreign_keys pragma: %v", err)
	}
	if enabled != 1 {
		t.Fatalf("foreign_keys = %d, want 1", enabled)
	}
}

func TestImageCacheDir(t *testing.T) {
	tests := []struct {
		name   string
		dbPath string
		want   string
	}{
		{name: "production volume db", dbPath: "/data/wandiweather.db", want: "/data/images"},
		{name: "local relative db", dbPath: "data/wandiweather.db", want: "data/images"},
		{name: "db with query params", dbPath: "/data/wandiweather.db?_pragma=busy_timeout(5000)", want: "/data/images"},
		{name: "in-memory db falls back", dbPath: ":memory:", want: "data/images"},
		{name: "sqlite uri falls back", dbPath: "file::memory:?cache=shared", want: "data/images"},
		{name: "empty path falls back", dbPath: "", want: "data/images"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := imageCacheDir(tt.dbPath); got != tt.want {
				t.Fatalf("imageCacheDir(%q) = %q, want %q", tt.dbPath, got, tt.want)
			}
		})
	}
}
