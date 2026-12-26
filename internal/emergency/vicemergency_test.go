package emergency

import "testing"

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
		{"Watch active", "Severe Weather Warning", SeverityWarning},
		{"Warning", "VicEmergency Weather Warning", SeverityWarning},
		{"Severe Weather Warning for DAMAGING WINDS", "", SeverityWarning},
		{"Warning", "Watch and Act - Bushfire", SeverityWatchAct},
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
