package forecast

import "testing"

// The label and the SF Symbol describe the same weather in the same
// precedence: station rain (by rate) over smoke over the sky, and a clear
// sky reads "Clear" while the sun is down.
func TestNowLabelAndSymbolAgree(t *testing.T) {
	t.Parallel()
	for _, tt := range []struct {
		name       string
		rate       float64
		tod        TimeOfDay
		smoke      SmokeLevel
		wantLabel  string
		wantSymbol string
	}{
		{"clear warm day", 0, TimeDay, SmokeClear, "Clear & Warm", "sun.max.fill"},
		{"clear dusk", 0, TimeDusk, SmokeClear, "Clear", "sun.max.fill"},
		{"clear night", 0, TimeNight, SmokeClear, "Clear", "moon.stars.fill"},
		{"light rain", 0.4, TimeNight, SmokeClear, "Light Rain", "cloud.rain.fill"},
		{"rain", 2.5, TimeDay, SmokeClear, "Raining", "cloud.rain.fill"},
		{"just under heavy", 7.5, TimeDay, SmokeClear, "Raining", "cloud.rain.fill"},
		{"heavy rain", 7.6, TimeDay, SmokeClear, "Heavy Rain", "cloud.heavyrain.fill"},
		{"visible smoke", 0, TimeDay, SmokeVisible, "Smoky", "smoke.fill"},
		{"dense smoke at night", 0, TimeNight, SmokeDense, "Smoky", "smoke.fill"},
		{"haze is not smoky", 0, TimeDay, SmokeHaze, "Clear & Warm", "sun.max.fill"},
		{"rain beats smoke", 0.4, TimeDay, SmokeDense, "Light Rain", "cloud.rain.fill"},
	} {
		n := NewNow(NowInput{RainRateMMH: tt.rate, Temp: 30, HasTemp: true}, tt.tod, tt.smoke)
		if got := n.Label(); got != tt.wantLabel {
			t.Errorf("%s: Label() = %q, want %q", tt.name, got, tt.wantLabel)
		}
		if got := n.SFSymbol(); got != tt.wantSymbol {
			t.Errorf("%s: SFSymbol() = %q, want %q", tt.name, got, tt.wantSymbol)
		}
	}
}
