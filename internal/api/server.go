package api

import (
	"context"
	"html/template"
	"log"
	"net/http"
	"net/http/pprof"
	"os"
	"sync"
	"time"

	"github.com/lox/wandiweather/internal/ecowitt"
	"github.com/lox/wandiweather/internal/imagegen"
	"github.com/lox/wandiweather/internal/store"
	"github.com/lox/wandiweather/internal/valley"
	"github.com/prometheus/client_golang/prometheus/promhttp"

	_ "github.com/lox/wandiweather/internal/metrics" // Register metrics
)

type airQualityProvider interface {
	CurrentAirQuality() (*ecowitt.AirQualityReading, error)
}

// Server is the HTTP server for the weather API.
type Server struct {
	store            *store.Store
	port             string
	loc              *time.Location
	tmpl             *template.Template
	airQuality       airQualityProvider
	airQualityPaused bool
	imageCache       *imagegen.Cache
	imageGen         *imagegen.Generator
	genMu            sync.Mutex // Prevents concurrent generation of same image
	ogImageCache     *imagegen.OGImageCache
	pushEnabled      bool
	pushLimiter      pushRateLimiter
	hourly           localHourly
	replay           accuracyCache
	now              func() time.Time
}

// NewServer creates a new Server instance.
func NewServer(store *store.Store, port string, loc *time.Location, airQuality airQualityProvider, imageCacheDir string) *Server {
	tmpl := newTemplates()

	if imageCacheDir == "" {
		imageCacheDir = "data/images"
	}

	// Image generation is optional. Cached images remain available without credentials.
	var imageGen *imagegen.Generator
	if gen, err := imagegen.NewGenerator(); err != nil {
		log.Printf("Image generation disabled: %v", err)
	} else {
		imageGen = gen
	}

	return &Server{
		store:            store,
		port:             port,
		loc:              loc,
		tmpl:             tmpl,
		airQuality:       airQuality,
		airQualityPaused: os.Getenv("DISABLE_CURRENT_AIR_QUALITY") == "1",
		imageCache:       imagegen.NewCache(imageCacheDir),
		imageGen:         imageGen,
		ogImageCache:     imagegen.NewOGImageCache(5 * time.Minute),
		hourly:           localHourly{disabled: os.Getenv("DISABLE_LOCAL_HOURLY") == "1"},
		now:              time.Now,
	}
}

func (s *Server) nowTime() time.Time {
	if s.now != nil {
		return s.now()
	}
	return time.Now()
}

// ImageGenerator returns the image generator for use by the scheduler.
func (s *Server) ImageGenerator() *imagegen.Generator {
	return s.imageGen
}

// ImageCache returns the image cache for use by the scheduler.
func (s *Server) ImageCache() *imagegen.Cache {
	return s.imageCache
}

// ImageGenMutex returns a pointer to the image generation mutex for coordinating
// between the HTTP handler and scheduler to prevent duplicate API calls.
func (s *Server) ImageGenMutex() *sync.Mutex {
	return &s.genMu
}

// SetPushEnabled marks whether APNs Live Activity delivery is configured on this server.
func (s *Server) SetPushEnabled(enabled bool) {
	s.pushEnabled = enabled
}

// Handler returns the HTTP handler with all routes registered.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()

	// Page handlers
	mux.HandleFunc("/", s.handleIndex)
	mux.HandleFunc("/accuracy", s.handleAccuracy)
	mux.HandleFunc("/data", s.handleData)
	mux.HandleFunc("/privacy", s.handlePrivacy)
	mux.HandleFunc("/support", s.handleSupport)
	mux.HandleFunc("/app", s.handleApp)
	mux.Handle("/valley", valley.Handler())
	mux.Handle("/valley/", valley.Handler())
	mux.HandleFunc("/health", s.handleHealth)
	mux.HandleFunc("GET /health/ecowitt", s.handleEcowittHealth)

	// Partials (HTMX)
	mux.HandleFunc("/partials/current", s.handleCurrentPartial)
	mux.HandleFunc("/partials/chart", s.handleChartPartial)
	mux.HandleFunc("/partials/forecast", s.handleForecastPartial)
	mux.HandleFunc("/partials/hourly", s.handleHourlyPartial)

	// API endpoints
	mux.HandleFunc("/api/current", s.handleAPICurrent)
	mux.HandleFunc("POST /api/ecowitt", s.handleEcowitt)
	mux.HandleFunc("/api/air-quality", s.handleAPIAirQuality)
	mux.HandleFunc("/api/history", s.handleAPIHistory)
	mux.HandleFunc("/api/stations", s.handleAPIStations)
	mux.HandleFunc("/api/forecast", s.handleAPIForecast)
	mux.HandleFunc("/api/hourly", s.handleAPIHourly)
	mux.HandleFunc("/api/widget", s.handleAPIWidget)
	mux.HandleFunc("/api/valley", s.handleAPIValley)
	mux.HandleFunc("/api/push/register", s.handleAPIPushRegister)
	mux.HandleFunc("/api/push/activity-token", s.handleAPIPushActivityToken)
	mux.HandleFunc("/api/push/dismiss", s.handleAPIPushDismiss)
	mux.HandleFunc("/api/push/status", s.handleAPIPushStatus)

	// Image endpoints
	mux.HandleFunc("/weather-image", s.handleWeatherImage)
	mux.HandleFunc("/weather-image/", s.handleWeatherImage)
	mux.HandleFunc("/og-image", s.handleOGImage)

	// Static icon assets
	mux.HandleFunc("/favicon.svg", serveEmbeddedAsset("static/favicon.svg", "image/svg+xml"))
	mux.HandleFunc("/favicon.ico", serveEmbeddedAsset("static/favicon.ico", "image/x-icon"))
	mux.HandleFunc("/favicon-32x32.png", serveEmbeddedAsset("static/favicon-32x32.png", "image/png"))
	mux.HandleFunc("/apple-touch-icon.png", serveEmbeddedAsset("static/apple-touch-icon.png", "image/png"))
	for _, shot := range []string{"valley", "forecast", "watches", "widgets"} {
		mux.HandleFunc("/app/"+shot+".jpg", serveEmbeddedAsset("static/app/"+shot+".jpg", "image/jpeg"))
	}

	return mux
}

// DebugHandler serves Prometheus metrics and pprof. It must never be mounted
// on the public listener: heap profiles can contain in-memory secrets such as
// API keys. RunDebug serves it on a private port.
func DebugHandler() http.Handler {
	mux := http.NewServeMux()
	mux.Handle("/metrics", promhttp.Handler())
	mux.HandleFunc("/debug/pprof/", pprof.Index)
	mux.HandleFunc("/debug/pprof/heap", pprof.Handler("heap").ServeHTTP)
	mux.HandleFunc("/debug/pprof/goroutine", pprof.Handler("goroutine").ServeHTTP)
	mux.HandleFunc("/debug/pprof/allocs", pprof.Handler("allocs").ServeHTTP)
	return mux
}

// RunDebug serves DebugHandler on addr until ctx is cancelled. On Fly the
// port is not in [http_service], so only the private network (the [metrics]
// scraper, or `fly proxy`) reaches it.
func RunDebug(ctx context.Context, addr string) error {
	server := &http.Server{Addr: addr, Handler: DebugHandler(), ReadTimeout: 10 * time.Second}
	go func() {
		<-ctx.Done()
		_ = server.Close()
	}()
	if err := server.ListenAndServe(); err != http.ErrServerClosed {
		return err
	}
	return nil
}

// Run starts the HTTP server and blocks until the context is cancelled.
func (s *Server) Run(ctx context.Context) error {
	server := &http.Server{
		Addr:         ":" + s.port,
		Handler:      s.Handler(),
		ReadTimeout:  10 * time.Second,
		WriteTimeout: 30 * time.Second,
		IdleTimeout:  120 * time.Second,
	}

	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := server.Shutdown(shutdownCtx); err != nil {
			log.Printf("server shutdown: %v", err)
		}
	}()

	if err := server.ListenAndServe(); err != http.ErrServerClosed {
		return err
	}
	return nil
}
