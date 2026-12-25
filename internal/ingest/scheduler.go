package ingest

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"log"
	"slices"
	"sync"
	"time"

	"github.com/lox/wandiweather/internal/ecowitt"
	"github.com/lox/wandiweather/internal/emergency"
	"github.com/lox/wandiweather/internal/forecast"
	"github.com/lox/wandiweather/internal/imagegen"
	"github.com/lox/wandiweather/internal/metrics"
	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"
	"github.com/robfig/cron/v3"
)

type Scheduler struct {
	store                *store.Store
	pws                  *PWS
	forecast             *ForecastClient
	bomDailyAPI          *BOMDailyAPIClient
	bomHourlyAPI         *BOMHourlyAPIClient
	openMeteo            []*OpenMeteoClient
	daily                *DailyJobs
	stationIDs           []string
	loc                  *time.Location
	imageGen             *imagegen.Generator
	imageCache           *imagegen.Cache
	imageGenMu           *sync.Mutex // Shared with server to prevent duplicate API calls
	currentNow           func() forecast.Now
	airQualityClient     *ecowitt.Client
	emergencyClient      *emergency.Client
	lastLoggedFireDanger string
	onDataUpdated        func(context.Context)
	cron                 *cron.Cron
}

func NewScheduler(store *store.Store, pws *PWS, forecast *ForecastClient, stationIDs []string, loc *time.Location) *Scheduler {
	return &Scheduler{
		store:    store,
		pws:      pws,
		forecast: forecast,
		// BOM's app API (api.weather.bom.gov.au/v1) has blocked automated clients with
		// HTTP 403 since Dec 9 2026; keep these nil so startup/cron stops logging 403s.
		bomDailyAPI:  nil,
		bomHourlyAPI: nil,
		openMeteo: []*OpenMeteoClient{
			NewOpenMeteoClient("ecmwf_ifs", "ecmwf_ifs"),
			NewOpenMeteoClient("ukmo_seamless", "ukmo_global_deterministic_10km"),
			NewOpenMeteoUVClient(),
		},
		daily:           NewDailyJobs(store),
		stationIDs:      stationIDs,
		loc:             loc,
		emergencyClient: nil, // Set via SetEmergencyClient
	}
}

// SetEmergencyClient configures the scheduler to poll VicEmergency for alerts and fire danger ratings.
func (s *Scheduler) SetEmergencyClient(client *emergency.Client) {
	s.emergencyClient = client
}

// SetImageGenerator configures the scheduler to pre-generate weather images after forecast ingestion.
// The mutex should be shared with the HTTP server to coordinate generation and prevent duplicate API calls,
// and currentNow should be the server's, so the pre-generated image matches what pages request.
func (s *Scheduler) SetImageGenerator(gen *imagegen.Generator, cache *imagegen.Cache, mu *sync.Mutex, currentNow func() forecast.Now) {
	s.imageGen = gen
	s.imageCache = cache
	s.imageGenMu = mu
	s.currentNow = currentNow
}

// SetAirQualityClient configures the scheduler to persist Ecowitt WH41 readings.
func (s *Scheduler) SetAirQualityClient(client *ecowitt.Client) {
	s.airQualityClient = client
}

// SetOnDataUpdated registers a callback for the latest live data. Updates
// arriving during evaluation trigger one more evaluation of the newest snapshot.
func (s *Scheduler) SetOnDataUpdated(fn func(context.Context)) {
	s.onDataUpdated = fn
}

const pollBudget = 4 * time.Minute

// Each source owns one worker, including its initial poll. Never start a
// replacement for a stuck call: a deadline cannot preempt arbitrary Go code.
func poll(ctx context.Context, name string, fetch func(context.Context), updates chan<- struct{}) {
	ticker := time.NewTicker(5 * time.Minute)
	defer ticker.Stop()
	started := metrics.PollStarted.WithLabelValues(name)
	finished := metrics.PollFinished.WithLabelValues(name)
	for ctx.Err() == nil {
		started.SetToCurrentTime()
		cycle, cancel := context.WithTimeout(ctx, pollBudget)
		fetch(cycle)
		cancel()
		finished.SetToCurrentTime()
		if ctx.Err() != nil {
			return
		}
		select {
		case updates <- struct{}{}:
		default:
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (s *Scheduler) Run(ctx context.Context) {
	// Refresh rolling bias stats on startup so location/source changes take effect immediately
	if err := forecast.NewBiasCorrector(s.store).ComputeStats(30); err != nil {
		log.Printf("scheduler: startup bias stats refresh failed: %v", err)
	}

	updates := make(chan struct{}, 1)
	var workers sync.WaitGroup
	workers.Go(func() { poll(ctx, "observations", s.ingestObservations, updates) })
	if s.airQualityClient != nil {
		workers.Go(func() { poll(ctx, "air_quality", s.ingestAirQuality, updates) })
	}
	if s.emergencyClient != nil {
		workers.Go(func() { poll(ctx, "emergency", s.ingestEmergency, updates) })
	}
	defer workers.Wait()

	s.ingestForecasts()
	s.ingestBOMHourlyForecasts()
	s.ingestOpenMeteoForecasts()
	s.checkWeatherImage()

	// Set up cron scheduler for fixed-time forecast fetching
	// Times are in Melbourne timezone (AEDT/AEST)
	// 5am: Critical - captures full day-0 forecast with temp_min before sunrise
	// 11am, 5pm, 11pm: Regular updates throughout the day
	s.cron = cron.New(cron.WithLocation(s.loc))

	s.addCronJob("0 5 * * *", "5am forecast fetch", func() {
		log.Println("scheduler: 5am forecast fetch (pre-dawn)")
		s.ingestForecasts()
	})
	s.addCronJob("0 11 * * *", "11am forecast fetch", func() {
		log.Println("scheduler: 11am forecast fetch")
		s.ingestForecasts()
	})
	s.addCronJob("0 17 * * *", "5pm forecast fetch", func() {
		log.Println("scheduler: 5pm forecast fetch")
		s.ingestForecasts()
	})
	s.addCronJob("0 23 * * *", "11pm forecast fetch", func() {
		log.Println("scheduler: 11pm forecast fetch")
		s.ingestForecasts()
	})
	if s.bomHourlyAPI != nil {
		s.addCronJob("5 * * * *", "hourly BOM forecast fetch", func() {
			log.Println("scheduler: hourly BOM forecast fetch")
			s.ingestBOMHourlyForecasts()
		})
	}
	s.addCronJob("20 * * * *", "Open-Meteo shadow forecast check", func() {
		s.ingestOpenMeteoForecasts()
	})

	// Daily jobs at 6am
	s.addCronJob("0 6 * * *", "6am daily jobs", func() {
		log.Println("scheduler: 6am daily jobs")
		yesterday := time.Now().In(s.loc).AddDate(0, 0, -1)
		if err := s.daily.RunAll(yesterday); err != nil {
			log.Printf("scheduler: 6am daily jobs failed: %v", err)
		}
	})

	verifyRain := func() {
		if err := s.daily.VerifyPendingRain(time.Now()); err != nil {
			log.Printf("scheduler: WU rain verification failed: %v", err)
		}
	}
	s.addCronJob("10 7 * * *", "verify WU rain", verifyRain)
	s.cron.Start()
	verifyRain()
	if s.bomHourlyAPI != nil {
		log.Println("scheduler: cron started (daily forecasts at 5am, 11am, 5pm, 11pm; BOM hourly at :05; Open-Meteo new runs checked at :20 Melbourne time)")
	} else {
		log.Println("scheduler: cron started (daily forecasts at 5am, 11am, 5pm, 11pm; Open-Meteo new runs checked at :20 Melbourne time)")
	}

	imageTicker := time.NewTicker(time.Hour)
	defer imageTicker.Stop()

	for {
		select {
		case <-ctx.Done():
			log.Println("scheduler: shutting down")
			s.cron.Stop()
			return
		case <-updates:
			if s.onDataUpdated != nil {
				evalCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
				s.onDataUpdated(evalCtx)
				cancel()
			}
		case <-imageTicker.C:
			s.checkWeatherImage()
		}
	}
}

func (s *Scheduler) addCronJob(spec, label string, fn func()) {
	if _, err := s.cron.AddFunc(spec, fn); err != nil {
		log.Printf("scheduler: register cron job %q (%s): %v", label, spec, err)
	}
}

func ecowittFetchResult(r *ecowitt.FetchResult) *FetchResult {
	if r == nil {
		return nil
	}
	return &FetchResult{
		HTTPStatus:   r.HTTPStatus,
		ResponseSize: r.ResponseSize,
		RecordCount:  r.RecordCount,
	}
}

func applyFetchOutcome(run *store.IngestRun, fetchResult *FetchResult, err error, logParseErrors bool, label string) {
	if run == nil {
		return
	}
	run.Success = err == nil
	if fetchResult != nil {
		run.HTTPStatus = sql.NullInt64{Int64: int64(fetchResult.HTTPStatus), Valid: fetchResult.HTTPStatus > 0}
		run.ResponseSizeBytes = sql.NullInt64{Int64: int64(fetchResult.ResponseSize), Valid: fetchResult.ResponseSize > 0}
		run.RecordsParsed = sql.NullInt64{Int64: int64(fetchResult.RecordCount), Valid: true}
		if fetchResult.ParseErrors > 0 {
			run.ParseErrors = sql.NullInt64{Int64: int64(fetchResult.ParseErrors), Valid: true}
			run.ErrorMessage = sql.NullString{String: fetchResult.ParseError, Valid: true}
			if logParseErrors {
				log.Printf("scheduler: %s parse errors: %s", label, fetchResult.ParseError)
			}
		}
	}
	if err != nil {
		run.ErrorMessage = sql.NullString{String: err.Error(), Valid: true}
	}
}

func (s *Scheduler) storeRawPayload(run *store.IngestRun, source, endpoint string, stationID, locationID *string, rawBody, label string) {
	if run == nil || rawBody == "" {
		return
	}
	if _, err := s.store.StoreRawPayload(&run.ID, source, endpoint, stationID, locationID, []byte(rawBody)); err != nil {
		log.Printf("scheduler: store %s raw payload: %v", label, err)
	}
}

func (s *Scheduler) completeIngestRun(run *store.IngestRun, label string) {
	if run == nil {
		return
	}
	if err := s.store.CompleteIngestRun(run); err != nil {
		log.Printf("scheduler: complete %s ingest run: %v", label, err)
	}
}

func (s *Scheduler) recordForecastIngest(run *store.IngestRun, label, source, endpoint, locationID string, forecasts []models.Forecast, rawBody string, fetchResult *FetchResult, err error) {
	applyFetchOutcome(run, fetchResult, err, true, label+" forecast")
	s.storeRawPayload(run, source, endpoint, nil, &locationID, rawBody, label)

	if err != nil {
		log.Printf("scheduler: fetch %s forecast: %v", label, err)
	} else {
		inserted := 0
		for _, fc := range forecasts {
			if insertErr := s.store.InsertForecast(fc); insertErr != nil {
				log.Printf("scheduler: insert %s forecast: %v", label, insertErr)
				continue
			}
			inserted++
		}
		log.Printf("scheduler: inserted %d %s forecast days", inserted, label)
		if run != nil {
			run.RecordsStored = sql.NullInt64{Int64: int64(inserted), Valid: true}
		}
	}

	s.completeIngestRun(run, label)
}

func (s *Scheduler) ingestForecasts() {
	if s.forecast == nil {
		return
	}

	geocode := fmt.Sprintf("%.4f,%.4f", s.forecast.lat, s.forecast.lon)

	log.Println("scheduler: ingesting WU forecasts")
	run, _ := s.store.StartIngestRun(models.SourceWU, "forecast/daily/5day", nil, &geocode)
	forecasts, rawBody, fetchResult, err := s.forecast.Fetch5Day()
	s.recordForecastIngest(run, "WU", models.SourceWU, "forecast/daily/5day", geocode, forecasts, rawBody, fetchResult, err)

	s.ingestBOMDailyForecasts()

	s.checkWeatherImage()
}

func (s *Scheduler) ingestBOMHourlyForecasts() {
	if s.bomHourlyAPI == nil {
		return
	}

	locationID := s.bomHourlyAPI.LocationID()
	run, _ := s.store.StartIngestRun(s.bomHourlyAPI.Source(), s.bomHourlyAPI.Endpoint(), nil, &locationID)
	periods, rawBody, fetchResult, err := s.bomHourlyAPI.FetchForecastPeriods()
	s.storeForecastPeriods(run, "BOM hourly", s.bomHourlyAPI.Source(), s.bomHourlyAPI.Endpoint(), locationID, periods, rawBody, fetchResult, err)
}

// ingestOpenMeteoForecasts stores each pinned Open-Meteo model once per new
// model run as hourly periods: ECMWF (live hourly), UKMO (shadow) and GFS (UV).
func (s *Scheduler) ingestOpenMeteoForecasts() {
	for _, client := range s.openMeteo {
		s.ingestOpenMeteoForecast(client)
	}
}

func (s *Scheduler) ingestOpenMeteoForecast(client *OpenMeteoClient) {
	label := "Open-Meteo " + client.model
	latestRun, metaBody, metaErr := client.LatestRun()
	if metaErr == nil && !latestRun.After(client.lastRun) {
		return
	}

	locationID := client.LocationID()
	run, _ := s.store.StartIngestRun(client.Source(), client.Endpoint(), nil, &locationID)
	if metaErr != nil {
		log.Printf("scheduler: %s: %v", label, metaErr)
		if run != nil {
			run.ErrorMessage = sql.NullString{String: metaErr.Error(), Valid: true}
			s.completeIngestRun(run, label)
		}
		return
	}
	// The forecast response does not identify its model run; keep the run
	// metadata with the same ingest run so lead times can be recovered.
	s.storeRawPayload(run, client.Source(), client.MetaEndpoint(), nil, &locationID, metaBody, label+" run metadata")

	periods, rawBody, fetchResult, err := client.FetchForecastPeriods()
	if s.storeForecastPeriods(run, label, client.Source(), client.Endpoint(), locationID, periods, rawBody, fetchResult, err) {
		client.lastRun = latestRun
	}
}

// storeForecastPeriods records a forecast-period fetch: it completes the
// ingest run, keeps the raw payload, and inserts the periods. It reports
// whether the fetch succeeded and every period was stored.
func (s *Scheduler) storeForecastPeriods(run *store.IngestRun, label, source, endpoint, locationID string, periods []models.ForecastPeriod, rawBody string, fetchResult *FetchResult, err error) bool {
	applyFetchOutcome(run, fetchResult, err, false, label)
	s.storeRawPayload(run, source, endpoint, nil, &locationID, rawBody, label)

	inserted := 0
	var storageErr error
	if err != nil {
		log.Printf("scheduler: fetch %s forecast: %v", label, err)
	} else {
		for _, period := range periods {
			if insertErr := s.store.InsertForecastPeriod(period); insertErr != nil {
				log.Printf("scheduler: insert %s forecast period: %v", label, insertErr)
				if storageErr == nil {
					storageErr = fmt.Errorf("store period %s: %w", period.RawPeriodKey, insertErr)
				}
				continue
			}
			inserted++
		}
		log.Printf("scheduler: inserted %d %s forecast periods", inserted, label)
	}
	if run != nil {
		run.RecordsStored = sql.NullInt64{Int64: int64(inserted), Valid: true}
		if storageErr != nil {
			run.Success = false
			run.ErrorMessage = sql.NullString{String: storageErr.Error(), Valid: true}
		}
		s.completeIngestRun(run, label)
	}
	return err == nil && storageErr == nil
}

func (s *Scheduler) ingestBOMDailyForecasts() {
	if s.bomDailyAPI == nil {
		return
	}

	locationID := s.bomDailyAPI.LocationID()
	run, _ := s.store.StartIngestRun(s.bomDailyAPI.Source(), s.bomDailyAPI.Endpoint(), nil, &locationID)
	log.Println("scheduler: ingesting BOM daily forecasts")
	forecasts, rawBody, fetchResult, err := s.bomDailyAPI.FetchForecasts()
	s.recordForecastIngest(run, s.bomDailyAPI.Source(), s.bomDailyAPI.Source(), s.bomDailyAPI.Endpoint(), locationID, forecasts, rawBody, fetchResult, err)
}

// checkWeatherImage pre-generates the banner for the current condition and
// time of day if it isn't cached. Called after forecast ingestion and hourly to
// handle dawn/day/dusk/night transitions.
func (s *Scheduler) checkWeatherImage() {
	if s.imageGen == nil || s.imageCache == nil || s.currentNow == nil {
		return
	}

	go func() {
		now := time.Now().In(s.loc)
		cur := s.currentNow()
		tod, smoke, baseCondition := cur.TimeOfDay, cur.Smoke, cur.Base
		condition := cur.Key()
		if _, ok := s.imageCache.Get(condition); ok {
			log.Printf("scheduler: weather image already cached for %s", condition)
			return
		}

		if s.imageGenMu != nil {
			s.imageGenMu.Lock()
			defer s.imageGenMu.Unlock()
		}

		// Double-check cache after acquiring lock
		if _, ok := s.imageCache.Get(condition); ok {
			return
		}

		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		defer cancel()

		log.Printf("scheduler: pre-generating weather image for %s", condition)
		data, err := s.imageGen.Generate(ctx, baseCondition, tod, smoke, now, imagegen.Landscape)
		if err != nil {
			log.Printf("scheduler: image generation failed: %v", err)
			return
		}

		if err := s.imageCache.Set(condition, data); err != nil {
			log.Printf("scheduler: failed to cache image: %v", err)
			return
		}
		log.Printf("scheduler: cached weather image for %s", condition)
	}()
}

func (s *Scheduler) ingestEmergency(ctx context.Context) {
	if s.emergencyClient == nil {
		return
	}

	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	feed, err := s.emergencyClient.Fetch(ctx)
	if err != nil {
		log.Printf("scheduler: fetch emergency feed: %v", err)
		return
	}

	now := time.Now()
	inserted := 0
	for _, alert := range feed.Alerts {
		if err := s.store.UpsertAlert(alert, now); err != nil {
			log.Printf("scheduler: upsert alert %s: %v", alert.ID, err)
			continue
		}
		inserted++
	}
	if len(feed.Alerts) > 0 {
		log.Printf("scheduler: stored %d emergency alerts", inserted)
	}

	for _, f := range feed.FireDanger {
		if err := s.store.UpsertFireDanger(f, now); err != nil {
			log.Printf("scheduler: upsert fire danger %s: %v", f.Date.Format("2006-01-02"), err)
		}
	}

	if len(feed.FireDanger) > 0 {
		today := feed.FireDanger[0]
		tfb := ""
		if today.TotalFireBan {
			tfb = " [TOTAL FIRE BAN]"
		}
		summary := fmt.Sprintf("%s: %s%s", today.Date.Format("2006-01-02"), today.Rating, tfb)
		if summary != s.lastLoggedFireDanger {
			s.lastLoggedFireDanger = summary
			log.Printf("scheduler: fire danger %s: %s%s", today.Date.Format("Mon"), today.Rating, tfb)
		}
	}
	for _, decision := range feed.Shadow {
		line, err := json.Marshal(decision)
		if err != nil {
			log.Printf("scheduler: encode warning shadow: %v", err)
			continue
		}
		log.Printf("warning_shadow %s", line)
	}
}

func (s *Scheduler) ingestObservations(ctx context.Context) {
	log.Println("scheduler: ingesting observations")
	var pendingRain *models.Observation
	for i, stationID := range s.stationIDs {
		if ctx.Err() != nil {
			return
		}
		studyPending := stationID == "IWANDI25" && slices.Contains(s.stationIDs[i+1:], "IWANDI23")
		// Reserve time for later stations even when the primary is retrying.
		stationCtx, cancel := context.WithTimeout(ctx, pollBudget/time.Duration(len(s.stationIDs)))
		obs := s.ingestObservation(stationCtx, stationID, studyPending)
		cancel()
		if studyPending && obs != nil && obs.RainSource == bucketUnavailable {
			pendingRain = obs
		}
		// An HA upload may arrive during the study poll, even if WU fails.
		if stationID == "IWANDI23" && pendingRain != nil {
			s.applyBucketRain(pendingRain, true)
			if pendingRain.PrecipTotal.Valid {
				if err := s.store.InsertObservation(*pendingRain); err != nil {
					log.Printf("scheduler: fill missing rain: %v", err)
				}
			}
		}
	}
}

func (s *Scheduler) ingestObservation(ctx context.Context, stationID string, studyPending bool) *models.Observation {
	run, _ := s.store.StartIngestRun(models.SourceWU, "pws/observations/current", &stationID, nil)

	obs, rawJSON, fetchResult, err := s.pws.FetchCurrent(ctx, stationID)
	applyFetchOutcome(run, fetchResult, err, false, "PWS "+stationID)
	s.storeRawPayload(run, models.SourceWU, "pws/observations/current", &stationID, nil, rawJSON, "PWS "+stationID)

	if err != nil {
		log.Printf("scheduler: fetch %s: %v", stationID, err)
		s.completeIngestRun(run, "PWS "+stationID)
		return nil
	}

	obs.RawJSON = rawJSON
	if stationID == "IWANDI25" {
		s.applyBucketRain(obs, !studyPending)
	}
	if err := s.store.InsertObservation(*obs); err != nil {
		log.Printf("scheduler: insert %s: %v", stationID, err)
		if run != nil {
			run.Success = false
			run.ErrorMessage = sql.NullString{String: fmt.Sprintf("insert: %v", err), Valid: true}
		}
		s.completeIngestRun(run, "PWS "+stationID)
		return nil
	}

	if run != nil {
		run.RecordsStored = sql.NullInt64{Int64: 1, Valid: true}
	}
	s.completeIngestRun(run, "PWS "+stationID)

	if obs.Temp.Valid {
		log.Printf("scheduler: %s: %.1f°C", stationID, obs.Temp.Float64)
	}
	return obs
}

func (s *Scheduler) ingestAirQuality(ctx context.Context) {
	if s.airQualityClient == nil {
		return
	}

	run, _ := s.store.StartIngestRun("ecowitt", "device/real_time", nil, nil)

	reading, rawBody, fetchResult, err := s.airQualityClient.FetchCurrentAirQuality(ctx)
	applyFetchOutcome(run, ecowittFetchResult(fetchResult), err, false, "Ecowitt")
	s.storeRawPayload(run, "ecowitt", "device/real_time", nil, nil, rawBody, "Ecowitt")

	if err != nil {
		log.Printf("scheduler: fetch Ecowitt air quality: %v", err)
		s.completeIngestRun(run, "Ecowitt")
		return
	}

	stored, err := s.store.UpsertAirQualityReadings([]ecowitt.AirQualityReading{*reading})
	if err != nil {
		log.Printf("scheduler: store Ecowitt air quality: %v", err)
		if run != nil {
			run.Success = false
			run.ErrorMessage = sql.NullString{String: fmt.Sprintf("store: %v", err), Valid: true}
		}
		s.completeIngestRun(run, "Ecowitt")
		return
	}

	if run != nil {
		run.RecordsStored = sql.NullInt64{Int64: int64(stored), Valid: true}
	}
	s.completeIngestRun(run, "Ecowitt")
}

func (s *Scheduler) IngestOnce() error {
	ctx := context.Background()
	s.ingestObservations(ctx)
	s.ingestAirQuality(ctx)
	s.ingestForecasts()
	s.ingestBOMHourlyForecasts()
	s.ingestOpenMeteoForecasts()
	s.ingestEmergency(ctx)
	return nil
}

func (s *Scheduler) BackfillHistory7Day() error {
	log.Println("scheduler: backfilling 7-day history (hourly)")
	for _, stationID := range s.stationIDs {
		observations, err := s.pws.FetchHistory7Day(stationID)
		if err != nil {
			log.Printf("scheduler: backfill7d %s: %v", stationID, err)
			continue
		}
		inserted := 0
		for _, obs := range observations {
			// Kitchen WU hourly aggregates cannot supply a WH40 counter.
			if stationID == "IWANDI25" {
				obs.PrecipRate, obs.PrecipTotal = sql.NullFloat64{}, sql.NullFloat64{}
			}
			if err := s.store.InsertObservation(obs); err != nil {
				log.Printf("scheduler: insert %s: %v", stationID, err)
				continue
			}
			inserted++
		}
		log.Printf("scheduler: backfilled %s: %d hourly observations", stationID, inserted)
	}
	return nil
}

func (s *Scheduler) BackfillAirQualityHistory(days int) error {
	if s.airQualityClient == nil {
		return fmt.Errorf("ecowitt air quality client not configured")
	}
	if days <= 0 {
		return fmt.Errorf("air quality backfill days must be positive")
	}
	if days > 90 {
		return fmt.Errorf("ecowitt WH41 backfill currently supports up to 90 days of 5-minute history")
	}

	end := time.Now().UTC().Truncate(5 * time.Minute)
	start := end.Add(-time.Duration(days) * 24 * time.Hour)
	totalStored := 0

	for chunkStart := start; chunkStart.Before(end); {
		chunkEnd := chunkStart.Add(24 * time.Hour)
		if chunkEnd.After(end) {
			chunkEnd = end
		}

		run, _ := s.store.StartIngestRun("ecowitt", "device/history", nil, nil)
		readings, rawBody, fetchResult, err := s.airQualityClient.FetchAirQualityHistory(chunkStart, chunkEnd, ecowitt.HistoryCycle5Min)
		applyFetchOutcome(run, ecowittFetchResult(fetchResult), err, false, "Ecowitt history")
		s.storeRawPayload(run, "ecowitt", "device/history", nil, nil, rawBody, "Ecowitt history")

		if err != nil {
			s.completeIngestRun(run, "Ecowitt history")
			return fmt.Errorf("fetch Ecowitt air quality history %s to %s: %w", chunkStart.Format(time.RFC3339), chunkEnd.Format(time.RFC3339), err)
		}

		stored, err := s.store.UpsertAirQualityReadings(readings)
		if err != nil {
			if run != nil {
				run.Success = false
				run.ErrorMessage = sql.NullString{String: fmt.Sprintf("store: %v", err), Valid: true}
			}
			s.completeIngestRun(run, "Ecowitt history")
			return fmt.Errorf("store Ecowitt air quality history %s to %s: %w", chunkStart.Format(time.RFC3339), chunkEnd.Format(time.RFC3339), err)
		}

		totalStored += stored
		if run != nil {
			run.RecordsStored = sql.NullInt64{Int64: int64(stored), Valid: true}
			if err := s.store.CompleteIngestRun(run); err != nil {
				return fmt.Errorf("complete Ecowitt air quality ingest run: %w", err)
			}
		}

		chunkStart = chunkEnd
	}

	log.Printf("scheduler: backfilled %d Ecowitt air quality readings", totalStored)
	return nil
}

func (s *Scheduler) RunDailyJobs() error {
	yesterday := time.Now().In(s.loc).AddDate(0, 0, -1)
	return s.daily.RunAll(yesterday)
}

func (s *Scheduler) BackfillDailySummaries() error {
	return s.daily.BackfillSummaries()
}

func (s *Scheduler) BackfillVerification() error {
	return s.daily.BackfillVerification()
}
