package valley

import (
	"bytes"
	"encoding/json"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path"
	"regexp"
	"slices"
	"strings"
	"testing"
	"testing/fstest"
)

func get(t *testing.T, target string) *httptest.ResponseRecorder {
	t.Helper()
	w := httptest.NewRecorder()
	Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, target, nil))
	return w
}

// kept gets a file that browsers and Cloudflare may keep for good.
func kept(t *testing.T, address string) *httptest.ResponseRecorder {
	t.Helper()
	w := get(t, address)
	if h := w.Header(); w.Code != http.StatusOK || h.Get("Cache-Control") != "public, max-age=31536000, immutable" || h.Get("Content-Type") == "" {
		t.Errorf("GET %s = %d, Cache-Control %q, Content-Type %q", address, w.Code, h.Get("Cache-Control"), h.Get("Content-Type"))
	}
	return w
}

// scripts returns the address the page's scripts are under.
func scripts(t *testing.T, page string) string {
	t.Helper()
	entry := regexp.MustCompile(`import\('(\\/valley\\/[0-9a-f]+)/js/main\.js'\)`).FindStringSubmatch(page)
	if entry == nil {
		t.Fatal("the page names no script under a hash")
	}
	return strings.ReplaceAll(entry[1], `\/`, "/")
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
	html := page.Body.String()
	base := scripts(t, html)

	module := regexp.MustCompile(`(?:from |new URL\()'(\.{1,2}/[^']+\.js)'`)
	file := regexp.MustCompile(`files\['([^']+)'\]`)
	queue := []string{"js/main.js"}
	seen := map[string]bool{}
	var named []string // model files, by the scripts and then the manifest
	for len(queue) > 0 {
		name := queue[0]
		queue = queue[1:]
		if seen[name] {
			continue
		}
		seen[name] = true
		w := kept(t, base+"/"+name)
		if ct := w.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/javascript") {
			t.Errorf("%s: Content-Type %q, which browsers refuse to run", name, ct)
		}
		for _, m := range module.FindAllStringSubmatch(w.Body.String(), -1) {
			queue = append(queue, path.Join(path.Dir(name), m[1]))
		}
		for _, m := range file.FindAllStringSubmatch(w.Body.String(), -1) {
			named = append(named, m[1])
		}
	}
	for _, want := range []string{"js/worker.js", "vendor/three.js"} {
		if !seen[want] {
			t.Errorf("never reached %s: the walk missed part of the page", want)
		}
	}
	// The page fetches the scripts it lists all at once, in browsers that can run
	// them. One left out arrives a round trip after the script that imports it.
	list := regexp.MustCompile(`if \(able\) (\[.*?\])\.forEach`).FindStringSubmatch(html)
	if list == nil {
		t.Fatal("the page lists no scripts")
	}
	var listed []string
	if err := json.Unmarshal([]byte(list[1]), &listed); err != nil {
		t.Fatal(err)
	}
	var run []string
	for name := range seen {
		run = append(run, base+"/"+name)
	}
	slices.Sort(listed)
	if slices.Sort(run); !slices.Equal(listed, run) {
		t.Errorf("the page lists the scripts %v and runs %v", listed, run)
	}

	data := regexp.MustCompile(`<script type="application/json" id="manifest">(.*)</script>`).FindStringSubmatch(html)
	if data == nil {
		t.Fatal("the page has no manifest")
	}
	var manifest map[string]any
	var model struct{ Files, Audio map[string]string }
	if err := json.Unmarshal([]byte(data[1]), &manifest); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(data[1]), &model); err != nil {
		t.Fatal(err)
	}
	for name, address := range model.Files {
		want, err := embedded.ReadFile("web/model/" + name)
		if got := kept(t, address).Body.Bytes(); err != nil || !bytes.Equal(got, want) {
			t.Errorf("%s does not hold %s", address, name)
		}
	}
	for name, address := range model.Audio {
		want, err := embedded.ReadFile("web/audio/" + name)
		got := kept(t, address)
		if err != nil || !bytes.Equal(got.Body.Bytes(), want) || got.Header().Get("Content-Type") != "audio/mpeg" {
			t.Errorf("%s does not serve the audio clip %s", address, name)
		}
		seen["audio/"+name] = true
	}
	delete(manifest, "files")
	rest, err := json.Marshal(manifest)
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range regexp.MustCompile(`"([^"]+\.(?:webp|gz))"`).FindAllStringSubmatch(string(rest), -1) {
		named = append(named, m[1])
	}
	for _, name := range named {
		if model.Files[name] == "" {
			t.Errorf("the page needs %s, which has no address", name)
		}
	}

	// The code builds the names of tree blocks and textures from counts, so
	// check that everything embedded is served.
	err = fs.WalkDir(embedded, "web", func(name string, entry fs.DirEntry, err error) error {
		asset := strings.TrimPrefix(name, "web/")
		if err == nil && !entry.IsDir() && asset != "index.html" && !seen[asset] && model.Files[strings.TrimPrefix(asset, "model/")] == "" {
			t.Errorf("%s is embedded and has no address", asset)
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
}

// TestRelease checks what a release makes everyone fetch again. The model is
// 21 MB, and most releases change only scripts.
func TestRelease(t *testing.T) {
	release := func(changed string) map[string]string {
		files := fstest.MapFS{"web/model/manifest.json": {Data: []byte("{}")}}
		for _, name := range []string{"index.html", "js/main.js", "js/worker.js", "model/moon.webp", "model/trees/0-0.bin.gz", "audio/creek.mp3"} {
			files["web/"+name] = &fstest.MapFile{Data: []byte(name)}
			if name == changed {
				files["web/"+name].Data = []byte("changed")
			}
		}
		return assemble(files).files
	}
	before := release("nothing")
	for _, tt := range []struct {
		changed string
		fetched []string
	}{
		{"nothing", nil},
		{"index.html", nil},
		{"js/worker.js", []string{"web/js/main.js", "web/js/worker.js"}},
		{"model/moon.webp", []string{"web/model/moon.webp"}},
		{"audio/creek.mp3", []string{"web/audio/creek.mp3"}},
	} {
		var fetched []string
		for address, name := range release(tt.changed) {
			if before[address] == "" {
				fetched = append(fetched, name)
			}
		}
		if slices.Sort(fetched); !slices.Equal(fetched, tt.fetched) {
			t.Errorf("a release that changes %s sends %v again, want %v", tt.changed, fetched, tt.fetched)
		}
	}
}

func TestExport(t *testing.T) {
	dir := t.TempDir() + "/dist"
	if err := Export(dir); err != nil {
		t.Fatal(err)
	}
	page := get(t, "/valley").Body.Bytes()
	if got, err := os.ReadFile(dir + "/index.html"); err != nil || !bytes.Equal(got, page) {
		t.Fatalf("exported page differs from /valley: %v", err)
	}
	urls := regexp.MustCompile(`/valley/[0-9a-f]+/[\w./-]+`).FindAllString(strings.ReplaceAll(string(page), `\/`, "/"), -1)
	if len(urls) == 0 {
		t.Fatal("no assets in page")
	}
	for _, url := range urls {
		if got, err := os.ReadFile(dir + url); err != nil || !bytes.Equal(got, kept(t, url).Body.Bytes()) {
			t.Errorf("export differs from %s: %v", url, err)
		}
	}
}

func TestOtherAddresses(t *testing.T) {
	current := scripts(t, get(t, "/valley").Body.String())
	for _, target := range []string{
		"/valley/000000000000/js/main.js", // another build's scripts
		"/valley/000000000000/model/signs.webp",
		current + "/js/missing.js",
		current + "/js",
		current + "/index.html", // the unrendered template
	} {
		// A stored 404 would outlast the release that caused it.
		if w := get(t, target); w.Code != http.StatusNotFound || w.Header().Get("Cache-Control") != "no-store" {
			t.Errorf("GET %s = %d, Cache-Control %q; want 404, no-store", target, w.Code, w.Header().Get("Cache-Control"))
		}
	}
	if w := get(t, "/valley/"); w.Code != http.StatusMovedPermanently {
		t.Errorf("GET /valley/ = %d, want 301", w.Code)
	}
}
