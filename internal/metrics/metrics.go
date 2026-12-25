package metrics

import (
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"
)

var (
	PollStarted = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "wandiweather_poll_started_timestamp_seconds",
		Help: "Start time of the latest live poll.",
	}, []string{"source"})
	PollFinished = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: "wandiweather_poll_finished_timestamp_seconds",
		Help: "End time of the latest completed live poll, including failures.",
	}, []string{"source"})

	PWSAPICallsTotal = promauto.NewCounterVec(
		prometheus.CounterOpts{
			Name: "wandiweather_pws_api_calls_total",
			Help: "Total Weather Underground PWS API calls",
		},
		[]string{"station", "endpoint", "status"},
	)

	PWSAPILatency = promauto.NewHistogramVec(
		prometheus.HistogramOpts{
			Name:    "wandiweather_pws_api_latency_seconds",
			Help:    "PWS API call latency in seconds",
			Buckets: prometheus.DefBuckets,
		},
		[]string{"station", "endpoint"},
	)
)
