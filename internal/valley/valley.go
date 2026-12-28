// Package valley serves the 3D Wandiligong valley: a model built from open
// survey and satellite data by tools/valley, and the WebGL viewer that draws
// it. The viewer is plain ES modules, so there is no JavaScript build step.
package valley

import (
	"bytes"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"html/template"
	"io"
	"io/fs"
	"net/http"
	"path"
	"strings"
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
	".mp3":  "audio/mpeg",
	// The viewer unpacks these itself, so they carry no Content-Encoding.
	".gz": "application/octet-stream",
}

// site is the page and the embedded file at each address it names. Browsers and
// Cloudflare keep a file for good, so its address holds a hash of what is in
// it. Each recording and model file has its own hash so that a release
// leaves unchanged files in the cache. Scripts import each other by
// relative path, so they share one.
type site struct {
	page  []byte
	files map[string]string
}

var build = sync.OnceValue(func() site { return assemble(embedded) })

func assemble(source fs.FS) site {
	files := map[string]string{}
	model := map[string]string{} // address of each file, by its name in the model
	audio := map[string]string{} // fetched only when the listener turns sound on
	var scripts []string
	code := sha256.New()
	err := fs.WalkDir(source, "web", func(name string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		data, err := fs.ReadFile(source, name)
		dir, file, _ := strings.Cut(strings.TrimPrefix(name, "web/"), "/")
		if dir == "model" || dir == "audio" {
			sum := sha256.Sum256(data)
			address := "/valley/" + hex.EncodeToString(sum[:6]) + "/" + dir + "/" + file
			files[address] = name
			if dir == "audio" {
				audio[file] = address
			} else {
				model[file] = address
			}
		} else if path.Ext(name) == ".js" {
			scripts = append(scripts, strings.TrimPrefix(name, "web/"))
			code.Write([]byte(name))
			code.Write(data)
		}
		return err
	})
	if err != nil {
		panic("read embedded valley: " + err.Error())
	}
	assets := "/valley/" + hex.EncodeToString(code.Sum(nil)[:6])
	for i, name := range scripts {
		scripts[i] = assets + "/" + name
		files[scripts[i]] = "web/" + name
	}

	data, err := fs.ReadFile(source, "web/model/manifest.json")
	var manifest map[string]any
	if err == nil {
		err = json.Unmarshal(data, &manifest)
	}
	if err != nil {
		panic("read valley manifest: " + err.Error())
	}
	manifest["files"] = model
	manifest["audio"] = audio
	var page bytes.Buffer
	if err := template.Must(template.ParseFS(source, "web/index.html")).Execute(&page, map[string]any{"Assets": assets, "Scripts": scripts, "Manifest": manifest}); err != nil {
		panic("render valley page: " + err.Error())
	}
	return site{page.Bytes(), files}
}

// Handler serves the page at /valley and its files at /valley/<hash>/.
func Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /valley", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(build().page))
	})
	mux.HandleFunc("GET /valley/{hash}/{file...}", func(w http.ResponseWriter, r *http.Request) {
		name := build().files[r.URL.Path]
		file, err := embedded.Open(name)
		if err != nil {
			// Cloudflare has browsers keep a plain 404 for four hours. A page caught
			// between two releases would then stay broken however often it is reloaded.
			w.Header().Set("Cache-Control", "no-store")
			http.NotFound(w, r)
			return
		}
		defer file.Close()
		w.Header().Set("Content-Type", contentTypes[path.Ext(name)])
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
