package valley

import (
	"io/fs"
	"net/http"
	"net/http/httptest"
	"path"
	"regexp"
	"strings"
	"testing"
)

func get(t *testing.T, target string) *httptest.ResponseRecorder {
	t.Helper()
	w := httptest.NewRecorder()
	Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, target, nil))
	return w
}

// TestPageLoads follows the page as a browser would: its script, every module
// that script imports, and the model files the manifest names. A file git
// ignored, or an extension with no content type, otherwise shows only as a page
// that never finishes loading.
func TestPageLoads(t *testing.T) {
	page := get(t, "/valley")
	if page.Code != http.StatusOK || page.Header().Get("Cache-Control") != "no-cache" {
		t.Fatalf("GET /valley = %d, Cache-Control %q; want 200, no-cache", page.Code, page.Header().Get("Cache-Control"))
	}
	entry := regexp.MustCompile(`import\('(\\/valley\\/[0-9a-f]+)/(js/main\.js)'\)`).FindStringSubmatch(page.Body.String())
	if entry == nil {
		t.Fatal("the page names no script under a version")
	}
	base := strings.ReplaceAll(entry[1], `\/`, "/")

	module := regexp.MustCompile(`(?:from |new URL\()'(\.{1,2}/[^']+\.js)'`)
	file := regexp.MustCompile(`"([^"]+\.(?:webp|gz))"`)
	queue := []string{entry[2], "model/manifest.json"}
	seen := map[string]bool{}
	for len(queue) > 0 {
		name := queue[0]
		queue = queue[1:]
		if seen[name] {
			continue
		}
		seen[name] = true
		w := get(t, base+"/"+name)
		if w.Code != http.StatusOK {
			t.Errorf("GET %s/%s = %d", base, name, w.Code)
			continue
		}
		if cc := w.Header().Get("Cache-Control"); cc != "public, max-age=31536000, immutable" {
			t.Errorf("%s: Cache-Control %q", name, cc)
		}
		switch {
		case strings.HasSuffix(name, ".json"):
			for _, m := range file.FindAllStringSubmatch(w.Body.String(), -1) {
				queue = append(queue, "model/"+m[1])
			}
		case strings.HasSuffix(name, ".js"):
			if ct := w.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/javascript") {
				t.Errorf("%s: Content-Type %q, which browsers refuse to run", name, ct)
			}
			for _, m := range module.FindAllStringSubmatch(w.Body.String(), -1) {
				queue = append(queue, path.Join(path.Dir(name), m[1]))
			}
		}
	}
	for _, want := range []string{"js/worker.js", "vendor/three.js", "model/features.json.gz"} {
		if !seen[want] {
			t.Errorf("never reached %s: the walk missed part of the page", want)
		}
	}

	// The code builds the names of tree blocks and textures from counts, so
	// check that everything embedded is served.
	err := fs.WalkDir(embedded, "web", func(name string, entry fs.DirEntry, err error) error {
		asset := strings.TrimPrefix(name, "web/")
		if err != nil || entry.IsDir() || asset == "index.html" || seen[asset] {
			return err
		}
		if w := get(t, base+"/"+asset); w.Code != http.StatusOK {
			t.Errorf("GET %s/%s = %d", base, asset, w.Code)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestOtherAddresses(t *testing.T) {
	current := "/valley/" + build().version
	for _, tt := range []struct {
		target string
		code   int
	}{
		{"/valley/000000000000/js/main.js", http.StatusNotFound}, // another build's assets
		{current + "/js/missing.js", http.StatusNotFound},
		{current + "/js", http.StatusNotFound},
		{current + "/index.html", http.StatusNotFound}, // the unrendered template
		{"/valley/", http.StatusMovedPermanently},
	} {
		if w := get(t, tt.target); w.Code != tt.code {
			t.Errorf("GET %s = %d, want %d", tt.target, w.Code, tt.code)
		}
	}
}
