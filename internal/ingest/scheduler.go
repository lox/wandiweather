package ingest

import (
	"context"
	"database/sql"
	"fmt"
	"log"
	"sync"
	"time"

	"github.com/lox/wandiweather/internal/ecowitt"
	"github.com/lox/wandiweather/internal/emergency"
	"github.com/lox/wandiweather/internal/firedanger"
	"github.com/lox/wandiweather/internal/forecast"
	"github.com/lox/wandiweather/internal/imagegen"
	"github.com/lox/wandiweather/internal/models"
	"github.com/lox/wandiweather/internal/store"
	"github.com/robfig/cron/v3"
)

type Scheduler struct {
	store            *store.Store
	pws              *PWS
	forecast         *ForecastClient
	bom              *BOMClient
	bomDailyAPI      *BOMDailyAPIClient
	bomHourlyAPI     *BOMHourlyAPIClient
	openMeteo        []*OpenMeteoClient
	daily            *DailyJobs
	stationIDs       []string
	loc              *time.Location
	obsInterval      time.Duration
	imageGen         *imagegen.Generator
	imageCache       *imagegen.Cache
	imageGenMu       *sync.Mutex // Shared with server to prevent duplicate API calls
	airQualityClient *ecowitt.Client
	emergencyClient  *emergency.Client
	fireDangerClient *firedanger.Client
	cron             *cron.Cron
}

type bomIngestTarget struct {
	client     bomForecastSource
	run        *store.IngestRun
	locationID string
}

type bomFetchOutcome struct {
	forecasts   []models.Forecast
	rawBody     string
	fetchResult *FetchResult
	err         error
}

func NewScheduler(store *store.Store, pws *PWS, forecast *ForecastClient, stationIDs []string, loc *time.Location) *Scheduler {
	return &Scheduler{
		store:        store,
		pws:          pws,
		forecast:     forecast,
		bom:          NewBOMClient(""),
		bomDailyAPI:  NewBOMDailyAPIClient(""),
		bomHourlyAPI: NewBOMHourlyAPIClient(""),
		openMeteo: []*OpenMeteoClient{
			NewOpenMeteoClient("ecmwf_ifs", "ecmwf_ifs"),
			NewOpenMeteoClient("ukmo_seamless", "ukmo_global_deterministic_10km"),
		},
		daily:           NewDailyJobs(store),
		stationIDs:      stationIDs,
		loc:             loc,
		obsInterval:     5 * time.Minute,
		emergencyClient: nil, // Set via SetEmergencyClient
	}
}

// SetEmergencyClient configures the scheduler to poll for emergency alerts.
func (s *Scheduler) SetEmergencyClient(client *emergency.Client) {
	s.emergencyClient = client
}

// SetFireDangerClient configures the scheduler to poll for fire danger ratings.
func (s *Scheduler) SetFireDangerClient(client *firedanger.Client) {
	s.fireDangerClient = client
}

// SetImageGenerator configures the scheduler to pre-generate weather images after forecast ingestion.
// The mutex should be shared with the HTTP server to coordinate generation and prevent duplicate API calls.
func (s *Scheduler) SetImageGenerator(gen *imagegen.Generator, cache *imagegen.Cache, mu *sync.Mutex) {
	s.imageGen = gen
	s.imageCache = cache
	s.imageGenMu = mu
}

// SetAirQualityClient configures the scheduler to persist Ecowitt WH41 readings.
func (s *Scheduler) SetAirQualityClient(client *ecowitt.Client) {
	s.airQualityClient = client
}

func (s *Scheduler) Run(ctx context.Context) {
	// Initial ingestion on startup
	s.ingestObservations()
	s.ingestAirQuality()
	s.ingestForecasts()
	s.ingestBOMHourlyForecasts()
	s.ingestOpenMeteoForecasts()
	s.ingestAlerts()
	s.ingestFireDanger()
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
	s.addCronJob("5 * * * *", "hourly BOM forecast fetch", func() {
		log.Println("scheduler: hourly BOM forecast fetch")
		s.ingestBOMHourlyForecasts()
	})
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

	s.cron.Start()
	log.Println("scheduler: cron started (daily forecasts at 5am, 11am, 5pm, 11pm; BOM hourly at :05; Open-Meteo new runs checked at :20 Melbourne time)")

	// Interval-based tickers for frequent polling
	obsTicker := time.NewTicker(s.obsInterval)
	alertTicker := time.NewTicker(5 * time.Minute)
	fdrTicker := time.NewTicker(30 * time.Minute)
	imageTicker := time.NewTicker(1 * time.Hour)
	defer obsTicker.Stop()
	defer alertTicker.Stop()
	defer fdrTicker.Stop()
	defer imageTicker.Stop()

	for {
		select {
		case <-ctx.Done():
			log.Println("scheduler: shutting down")
			s.cron.Stop()
			return
		case <-obsTicker.C:
			s.ingestObservations()
			s.ingestAirQuality()
		case <-alertTicker.C:
			s.ingestAlerts()
		case <-fdrTicker.C:
			s.ingestFireDanger()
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
	run, _ := s.store.StartIngestRun("wu", "forecast/daily/5day", nil, &geocode)
	forecasts, rawBody, fetchResult, err := s.forecast.Fetch5Day()
	s.recordForecastIngest(run, "WU", "wu", "forecast/daily/5day", geocode, forecasts, rawBody, fetchResult, err)

	s.ingestBOMForecastSources()

	s.ensureWeatherImage(forecasts)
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
// model run as shadow hourly periods. Nothing displays these sources yet.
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

func (s *Scheduler) ingestBOMForecastSources() {
	var targets []bomIngestTarget
	if s.bom != nil {
		locationID := s.bom.LocationID()
		run, _ := s.store.StartIngestRun(s.bom.Source(), s.bom.Endpoint(), nil, &locationID)
		targets = append(targets, bomIngestTarget{client: s.bom, run: run, locationID: locationID})
	}
	if s.bomDailyAPI != nil {
		locationID := s.bomDailyAPI.LocationID()
		run, _ := s.store.StartIngestRun(s.bomDailyAPI.Source(), s.bomDailyAPI.Endpoint(), nil, &locationID)
		targets = append(targets, bomIngestTarget{client: s.bomDailyAPI, run: run, locationID: locationID})
	}
	if len(targets) == 0 {
		return
	}

	log.Println("scheduler: ingesting BOM forecast sources")

	outcomes := make([]bomFetchOutcome, len(targets))
	var wg sync.WaitGroup
	for i := range targets {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			forecasts, rawBody, fetchResult, err := targets[i].client.FetchForecasts()
			outcomes[i] = bomFetchOutcome{
				forecasts:   forecasts,
				rawBody:     rawBody,
				fetchResult: fetchResult,
				err:         err,
			}
		}(i)
	}
	wg.Wait()

	for i, target := range targets {
		outcome := outcomes[i]
		s.recordForecastIngest(target.run, target.client.Source(), target.client.Source(), target.client.Endpoint(), target.locationID, outcome.forecasts, outcome.rawBody, outcome.fetchResult, outcome.err)
	}
}

// checkWeatherImage checks if the current time-of-day image is cached and generates if needed.
// Called hourly to handle dawn/day/dusk/night transitions.
func (s *Scheduler) checkWeatherImage() {
	if s.imageGen == nil || s.imageCache == nil {
		return
	}

	// Fetch latest WU forecasts from database
	allForecasts, err := s.store.GetLatestForecasts()
	if err != nil {
		log.Printf("scheduler: failed to get forecasts for image check: %v", err)
		return
	}

	wuForecasts, ok := allForecasts["wu"]
	if !ok || len(wuForecasts) == 0 {
		return
	}

	s.ensureWeatherImage(wuForecasts)
}

// ensureWeatherImage pre-generates weather images for the current time of day.
func (s *Scheduler) ensureWeatherImage(forecasts []models.Forecast) {
	if s.imageGen == nil || s.imageCache == nil {
		return
	}

	now := time.Now().In(s.loc)
	todayDate := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	tod := forecast.GetTimeOfDay(now)
	smoke := s.currentSmokeLevel(now)

	// Find today's forecast
	var todayForecast *models.Forecast
	for i := range forecasts {
		if forecasts[i].ValidDate.Format("2006-01-02") == todayDate.Format("2006-01-02") {
			todayForecast = &forecasts[i]
			break
		}
	}

	if todayForecast == nil {
		return
	}

	// Extract condition
	narrative := ""
	if todayForecast.Narrative.Valid {
		narrative = todayForecast.Narrative.String
	}
	tempMax := 20.0
	tempMin := 10.0
	if todayForecast.TempMax.Valid {
		tempMax = todayForecast.TempMax.Float64
	}
	if todayForecast.TempMin.Valid {
		tempMin = todayForecast.TempMin.Float64
	}

	baseCondition := forecast.ExtractCondition(narrative, tempMax, tempMin)
	condition := forecast.ConditionWithTimeAndSmoke(baseCondition, tod, smoke)

	// Check cache (quick check before spawning goroutine)
	if _, ok := s.imageCache.Get(condition); ok {
		log.Printf("scheduler: weather image already cached for %s", condition)
		return
	}

	// Generate in background with shared mutex
	go func() {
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
		data, err := s.imageGen.Generate(ctx, baseCondition, tod, smoke, now)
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

func (s *Scheduler) currentSmokeLevel(now time.Time) forecast.SmokeLevel {
	reading, err := s.store.GetLatestAirQualityReading()
	if err != nil || reading == nil {
		return forecast.SmokeClear
	}
	if now.Sub(reading.ObservedAt) > time.Hour {
		return forecast.SmokeClear
	}
	return forecast.SmokeLevelFromAirQuality(reading.RealTimeAQI, reading.HasRealTimeAQI, reading.PM25)
}

func (s *Scheduler) ingestFireDanger() {
	if s.fireDangerClient == nil {
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	forecasts, err := s.fireDangerClient.Fetch(ctx)
	if err != nil {
		log.Printf("scheduler: fetch fire danger: %v", err)
		return
	}

	now := time.Now()
	for _, f := range forecasts {
		if err := s.store.UpsertFireDanger(f, now); err != nil {
			log.Printf("scheduler: upsert fire danger %s: %v", f.Date.Format("2006-01-02"), err)
		}
	}

	if len(forecasts) > 0 {
		// Log today's rating
		today := forecasts[0]
		tfb := ""
		if today.TotalFireBan {
			tfb = " [TOTAL FIRE BAN]"
		}
		log.Printf("scheduler: fire danger %s: %s%s", today.Date.Format("Mon"), today.Rating, tfb)
	}
}

func (s *Scheduler) ingestAlerts() {
	if s.emergencyClient == nil {
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	alerts, err := s.emergencyClient.Fetch(ctx)
	if err != nil {
		log.Printf("scheduler: fetch alerts: %v", err)
		return
	}

	now := time.Now()
	inserted := 0
	for _, alert := range alerts {
		if err := s.store.UpsertAlert(alert, now); err != nil {
			log.Printf("scheduler: upsert alert %s: %v", alert.ID, err)
			continue
		}
		inserted++
	}

	if len(alerts) > 0 {
		log.Printf("scheduler: stored %d emergency alerts", inserted)
	}
}

func (s *Scheduler) ingestObservations() {
	log.Println("scheduler: ingesting observations")
	for _, stationID := range s.stationIDs {
		run, _ := s.store.StartIngestRun("wu", "pws/observations/current", &stationID, nil)

		obs, rawJSON, fetchResult, err := s.pws.FetchCurrent(stationID)
		applyFetchOutcome(run, fetchResult, err, false, "PWS "+stationID)
		s.storeRawPayload(run, "wu", "pws/observations/current", &stationID, nil, rawJSON, "PWS "+stationID)

		if err != nil {
			log.Printf("scheduler: fetch %s: %v", stationID, err)
			s.completeIngestRun(run, "PWS "+stationID)
			continue
		}

		obs.RawJSON = rawJSON
		if err := s.store.InsertObservation(*obs); err != nil {
			log.Printf("scheduler: insert %s: %v", stationID, err)
			if run != nil {
				run.Success = false
				run.ErrorMessage = sql.NullString{String: fmt.Sprintf("insert: %v", err), Valid: true}
			}
			s.completeIngestRun(run, "PWS "+stationID)
			continue
		}

		if run != nil {
			run.RecordsStored = sql.NullInt64{Int64: 1, Valid: true}
		}
		s.completeIngestRun(run, "PWS "+stationID)

		if obs.Temp.Valid {
			log.Printf("scheduler: %s: %.1f°C", stationID, obs.Temp.Float64)
		}
	}
}

func (s *Scheduler) ingestAirQuality() {
	if s.airQualityClient == nil {
		return
	}

	run, _ := s.store.StartIngestRun("ecowitt", "device/real_time", nil, nil)

	reading, rawBody, fetchResult, err := s.airQualityClient.FetchCurrentAirQuality()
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
	s.ingestObservations()
	s.ingestAirQuality()
	s.ingestForecasts()
	s.ingestBOMHourlyForecasts()
	s.ingestOpenMeteoForecasts()
	s.ingestAlerts()
	s.ingestFireDanger()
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
	yesterday := time.Now().AddDate(0, 0, -1)
	return s.daily.RunAll(yesterday)
}

func (s *Scheduler) BackfillDailySummaries() error {
	return s.daily.BackfillSummaries()
}

func (s *Scheduler) BackfillVerification() error {
	return s.daily.BackfillVerification()
}
