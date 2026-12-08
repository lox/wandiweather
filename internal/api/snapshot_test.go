package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// TestAPISnapshots records /api/current, /api/forecast, /api/hourly and
// /api/widget for every scenario at 30-minute steps over 48 hours of clock
// time, into $WANDI_SNAPSHOT_DIR. Run it on two refs and diff the
// directories to prove a refactor changes no output:
//
//	WANDI_SNAPSHOT_DIR=/tmp/before go test ./internal/api -run TestAPISnapshots
//
// It is skipped when the variable is unset.
func TestAPISnapshots(t *testing.T) {
	dir := os.Getenv("WANDI_SNAPSHOT_DIR")
	if dir == "" {
		t.Skip("set WANDI_SNAPSHOT_DIR to record API snapshots")
	}
	loc, err := time.LoadLocation("Australia/Melbourne")
	if err != nil {
		t.Fatal(err)
	}
	day := time.Now().In(loc)
	y, m, d := day.Date()
	start := time.Date(y, m, d, 0, 0, 0, 0, loc)

	for _, sc := range scenarios {
		for step := 0; step < 96; step++ {
			now := start.Add(time.Duration(step) * 30 * time.Minute)
			t.Run(fmt.Sprintf("%s/%02d", sc.name, step), func(t *testing.T) {
				t.Parallel()
				srv := seedScenario(t, sc, day, now)
				out := filepath.Join(dir, sc.name, fmt.Sprintf("day%d-%s", step/48, now.Format("1504")))
				if err := os.MkdirAll(out, 0o755); err != nil {
					t.Fatal(err)
				}
				for name, path := range map[string]string{
					"current":  "/api/current",
					"forecast": "/api/forecast",
					"hourly":   "/api/hourly?hours=72",
					"widget":   "/api/widget",
				} {
					w := httptest.NewRecorder()
					srv.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
					var v any
					if err := json.Unmarshal(w.Body.Bytes(), &v); err != nil {
						t.Fatalf("decode %s (%d): %v", path, w.Code, err)
					}
					b, _ := json.MarshalIndent(dropKey(v, "CreatedAt"), "", "  ")
					if err := os.WriteFile(filepath.Join(out, name+".json"), b, 0o644); err != nil {
						t.Fatal(err)
					}
				}
			})
		}
	}
}

// dropKey removes key at every depth: row insert times (CreatedAt) come from
// the database clock and differ between runs.
func dropKey(v any, key string) any {
	switch x := v.(type) {
	case map[string]any:
		delete(x, key)
		for k, e := range x {
			x[k] = dropKey(e, key)
		}
	case []any:
		for i, e := range x {
			x[i] = dropKey(e, key)
		}
	}
	return v
}
