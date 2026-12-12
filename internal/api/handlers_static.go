package api

import (
	"bytes"
	"embed"
	"net/http"
	"time"
)

//go:embed static/favicon.svg static/favicon.ico static/favicon-32x32.png static/apple-touch-icon.png static/app/*.jpg
var staticFS embed.FS

func serveEmbeddedAsset(path, contentType string) http.HandlerFunc {
	data, err := staticFS.ReadFile(path)
	if err != nil {
		panic("missing embedded static asset " + path + ": " + err.Error())
	}

	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		w.Header().Set("Content-Type", contentType)
		w.Header().Set("Cache-Control", "public, max-age=86400")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		http.ServeContent(w, r, path, time.Time{}, bytes.NewReader(data))
	}
}
