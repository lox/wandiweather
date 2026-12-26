// Package valley serves the 3D Wandiligong valley: a model built from open
// survey and satellite data by tools/valley, and the WebGL viewer that draws
// it. The viewer is plain ES modules, so there is no JavaScript build step.
package valley

import (
	"bytes"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"html/template"
	"io"
	"io/fs"
	"net/http"
	"path"
	"sync"
	"time"
)

//go:embed web
var embedded embed.FS

var contentTypes = map[string]string{
	".js":   "text/javascript; charset=utf-8",
	".css":  "text/css; charset=utf-8",
	".json": "application/json",
	".webp": "image/webp",
	// The viewer unpacks these itself, so they carry no Content-Encoding.
	".gz": "application/octet-stream",
}

// build is the page and the version its assets are served under: a hash of
// every file, so browsers can keep an asset for good and never mix two builds.
var build = sync.OnceValue(func() (b struct {
	version string
	page    []byte
}) {
	hash := sha256.New()
	err := fs.WalkDir(embedded, "web", func(name string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		data, err := embedded.ReadFile(name)
		hash.Write([]byte(name))
		hash.Write(data)
		return err
	})
	if err != nil {
		panic("read embedded valley: " + err.Error())
	}
	b.version = hex.EncodeToString(hash.Sum(nil))[:12]
	var page bytes.Buffer
	if err := template.Must(template.ParseFS(embedded, "web/index.html")).Execute(&page, map[string]string{"Assets": "/valley/" + b.version}); err != nil {
		panic("render valley page: " + err.Error())
	}
	b.page = page.Bytes()
	return b
})

// Handler serves the page at /valley and its assets at /valley/<version>/.
func Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /valley", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(build().page))
	})
	mux.HandleFunc("GET /valley/{version}/{asset...}", func(w http.ResponseWriter, r *http.Request) {
		name := r.PathValue("asset")
		contentType := contentTypes[path.Ext(name)]
		file, err := embedded.Open("web/" + name)
		if err != nil || contentType == "" || r.PathValue("version") != build().version {
			http.NotFound(w, r)
			return
		}
		defer file.Close()
		w.Header().Set("Content-Type", contentType)
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		http.ServeContent(w, r, "", time.Time{}, file.(io.ReadSeeker))
	})
	mux.HandleFunc("GET /valley/{$}", func(w http.ResponseWriter, r *http.Request) {
		target := "/valley"
		if r.URL.RawQuery != "" {
			target += "?" + r.URL.RawQuery
		}
		http.Redirect(w, r, target, http.StatusMovedPermanently)
	})
	return mux
}
