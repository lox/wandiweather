package emergency

import (
	"context"
	"testing"
	"time"
)

func TestClient_Fetch(t *testing.T) {
	// Integration test - requires network
	if testing.Short() {
		t.Skip("skipping integration test")
	}

	client := NewClient(-36.794, 146.977, DefaultRadiusKM, DefaultFireDistrict, nil)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	feed, err := client.Fetch(ctx)
	if err != nil {
		t.Fatalf("Fetch failed: %v", err)
	}

	t.Logf("Fetched %d alerts within %.0fkm of Wandiligong", len(feed.Alerts), DefaultRadiusKM)
	for _, a := range feed.Alerts {
		t.Logf("  [%s] %s - %s (%.1fkm)", a.SeverityName(), a.Category, a.Location, a.Distance)
	}

	if len(feed.FireDanger) == 0 {
		t.Fatal("Expected at least one fire danger forecast day")
	}
	t.Logf("Fetched %d fire danger forecasts for %s district", len(feed.FireDanger), DefaultFireDistrict)
	for _, f := range feed.FireDanger {
		tfb := ""
		if f.TotalFireBan {
			tfb = " [TOTAL FIRE BAN]"
		}
		t.Logf("  %s: %s%s", f.Date.Format("Mon 02 Jan"), f.Rating, tfb)
	}
}

func TestHaversine(t *testing.T) {
	// Wandiligong to Melbourne (approx 210km)
	dist := haversine(-36.794, 146.977, -37.8136, 144.9631)
	if dist < 180 || dist > 250 {
		t.Errorf("Expected ~210km, got %.1fkm", dist)
	}

	// Same point
	dist = haversine(-36.794, 146.977, -36.794, 146.977)
	if dist > 0.001 {
		t.Errorf("Expected ~0km for same point, got %.3fkm", dist)
	}
}

func TestParseSeverity(t *testing.T) {
	tests := []struct {
		name     string
		title    string
		expected int
	}{
		{"Emergency Warning", "", SeverityEmergency},
		{"Watch & Act", "", SeverityWatchAct},
		{"Watch and Act", "", SeverityWatchAct},
		{"Advice", "", SeverityAdvice},
		{"Community Information", "", SeverityCommunity},
		{"Something", "Emergency Warning", SeverityEmergency},
		{"Random", "Random", SeverityUnknown},
	}

	for _, tt := range tests {
		got := parseSeverity(tt.name, tt.title)
		if got != tt.expected {
			t.Errorf("parseSeverity(%q, %q) = %d, want %d", tt.name, tt.title, got, tt.expected)
		}
	}
}


