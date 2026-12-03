package firedanger

import (
	"context"
	"testing"
	"time"
)

func TestClient_Fetch(t *testing.T) {
	if testing.Short() {
		t.Skip("skipping integration test")
	}

	client := NewNorthEastClient()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	forecasts, err := client.Fetch(ctx)
	if err != nil {
		t.Fatalf("Fetch failed: %v", err)
	}

	if len(forecasts) == 0 {
		t.Fatal("Expected at least one forecast day")
	}

	t.Logf("Fetched %d fire danger forecasts for North East district", len(forecasts))
	for _, f := range forecasts {
		tfb := ""
		if f.TotalFireBan {
			tfb = " [TOTAL FIRE BAN]"
		}
		t.Logf("  %s: %s%s", f.Date.Format("Mon 02 Jan"), f.Rating, tfb)
	}
}

func TestParseItemDate(t *testing.T) {
	tests := []struct {
		title string
		want  string
		ok    bool
	}{
		{"Sunday, 25 January 2026", "2026-01-25", true},
		{"Monday, 5 February 2026", "2026-02-05", true},
		{"Fire restrictions by municipality", "", false},
	}

	for _, tt := range tests {
		date, ok := parseItemDate(tt.title)
		if ok != tt.ok {
			t.Errorf("parseItemDate(%q) ok = %v, want %v", tt.title, ok, tt.ok)
			continue
		}
		if ok && date.Format("2006-01-02") != tt.want {
			t.Errorf("parseItemDate(%q) = %s, want %s", tt.title, date.Format("2006-01-02"), tt.want)
		}
	}
}

func TestRating_Severity(t *testing.T) {
	if RatingCatastrophic.Severity() <= RatingExtreme.Severity() {
		t.Error("Catastrophic should be more severe than Extreme")
	}
	if RatingExtreme.Severity() <= RatingHigh.Severity() {
		t.Error("Extreme should be more severe than High")
	}
	if RatingHigh.Severity() <= RatingModerate.Severity() {
		t.Error("High should be more severe than Moderate")
	}
	if RatingModerate.Severity() <= RatingNone.Severity() {
		t.Error("Moderate should be more severe than None")
	}
}

func TestParseItems_VictoriaFeed(t *testing.T) {
	// Real CFA tfbfdrforecast_rss.xml markup when Mallee has a TFB and North East does not.
	malleeTFBDesc := `<p>Today, Thu, 3 Dec 2026 has been declared a day of Total Fire Ban in the Mallee district(s) of Victoria.  No fires can be lit or be allowed to remain alight in the open air from 12:01 AM on Thu, 3 Dec 2026 until 11:59 PM Thu, 3 Dec 2026.</p>` +
		`<p>Central: NO - RESTRICTIONS MAY APPLY<br>East Gippsland: NO - RESTRICTIONS MAY APPLY<br>Mallee: YES - TOTAL FIRE BAN IN FORCE<br>North Central: YES - TOTAL FIRE BAN IN FORCE<br>North East: NO - RESTRICTIONS MAY APPLY<br>Northern Country: NO - RESTRICTIONS MAY APPLY<br>South West: NO - RESTRICTIONS MAY APPLY<br>West and South Gippsland: NO - RESTRICTIONS MAY APPLY<br>Wimmera: NO - RESTRICTIONS MAY APPLY<br></p>` +
		`<p>Fire Danger Ratings<br/>Bureau of Meteorology forecast issued at: Thursday, 03 December 2026 05:30 AM</p>` +
		`<p>Central: NO RATING<br>East Gippsland: HIGH<br>Mallee: EXTREME<br>North Central: HIGH<br>North East: HIGH<br>Northern Country: HIGH<br>South West: MODERATE<br>West and South Gippsland: MODERATE<br>Wimmera: HIGH<br></p>`

	northEastTFBDesc := `<p>Today, Tue, 10 Feb 2026 has been declared a day of Total Fire Ban in the North East district(s) of Victoria.</p>` +
		`<p>Central: NO - RESTRICTIONS MAY APPLY<br>North East: YES - TOTAL FIRE BAN IN FORCE<br></p>` +
		`<p>Fire Danger Ratings<br/>Bureau of Meteorology forecast issued at: Tuesday, 10 February 2026 05:30 AM</p>` +
		`<p>Central: MODERATE<br>North East: EXTREME<br></p>`

	noRatingNoTFBDesc := `<p>Tomorrow, Fri, 4 Dec 2026 is not currently a day of Total Fire Ban.</p>` +
		`<p>North East: NO - CAN I OR CAN'T I?<br></p>` +
		`<p>Fire Danger Ratings<br/></p>` +
		`<p>North East: NO RATING<br></p>`

	tests := []struct {
		name       string
		district   string
		desc       string
		wantRating Rating
		wantTFB    bool
	}{
		{
			name:       "North East false when only Mallee and North Central have TFB",
			district:   "North East",
			desc:       malleeTFBDesc,
			wantRating: RatingHigh,
			wantTFB:    false,
		},
		{
			name:       "Mallee true when Mallee has TFB",
			district:   "Mallee",
			desc:       malleeTFBDesc,
			wantRating: RatingExtreme,
			wantTFB:    true,
		},
		{
			name:       "Central does not match North Central TFB or rating",
			district:   "Central",
			desc:       malleeTFBDesc,
			wantRating: RatingNone,
			wantTFB:    false,
		},
		{
			name:       "North East true when North East has TFB",
			district:   "North East",
			desc:       northEastTFBDesc,
			wantRating: RatingExtreme,
			wantTFB:    true,
		},
		{
			name:       "NO RATING does not interfere with TFB parsing",
			district:   "North East",
			desc:       noRatingNoTFBDesc,
			wantRating: RatingNone,
			wantTFB:    false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			client := NewClient(VictoriaFeedURL, tt.district)
			got := client.parseItems([]rssItem{{
				Title:       "Thursday, 03 December 2026",
				Description: tt.desc,
			}})
			if len(got) != 1 {
				t.Fatalf("len(forecasts) = %d, want 1", len(got))
			}
			if got[0].Rating != tt.wantRating {
				t.Errorf("Rating = %q, want %q", got[0].Rating, tt.wantRating)
			}
			if got[0].TotalFireBan != tt.wantTFB {
				t.Errorf("TotalFireBan = %v, want %v", got[0].TotalFireBan, tt.wantTFB)
			}
		})
	}
}

func TestParseItems_DistrictFeedFallback(t *testing.T) {
	// Real CFA northeast-firedistrict_rss.xml markup when TFB is only in Mallee.
	malleeOnlyBanner := `<p>Today, Thu, 3 Dec 2026 has been declared a day of Total Fire Ban in the Mallee district(s) of Victoria.  No fires can be lit or be allowed to remain alight in the open air from 12:01 AM on Thu, 3 Dec 2026 until 11:59 PM Thu, 3 Dec 2026.</p>` +
		`<p>Fire Danger Ratings<br/>Bureau of Meteorology forecast issued at: Thursday, 03 December 2026 05:30 AM</p>` +
		`<p>North East: HIGH</p>` +
		`<p><img src="https://www.cfa.vic.gov.au/cfa/images/fdr/northeast/high.gif" alt="" border="0" /></p>` +
		`<p><img src="https://www.cfa.vic.gov.au/cfa/images/tfb_icon_big.png" alt="" width="22" height="22" /> Displays when Total Fire Ban in force</p>`

	multiDistrictBanner := `<p>Today, Wed, 11 Feb 2026 has been declared a day of Total Fire Ban in the Mallee, Wimmera, Northern Country, North Central, Central (includes Melbourne and Geelong), North East and West and South Gippsland district(s) of Victoria.</p>` +
		`<p>North East: EXTREME</p>`

	northCentralAndNorthEastBanner := `<p>Today, Wed, 11 Mar 2026 has been declared a day of Total Fire Ban in the North Central and North East district(s) of Victoria.</p>` +
		`<p>Central: NO RATING</p><p>North East: HIGH</p>`

	wholeStateBanner := `<p>Today, Tue, 27 Jan 2026 has been declared a day of Total Fire Ban in the whole State of Victoria.</p>` +
		`<p>North East: CATASTROPHIC</p>`

	noTFBBanner := `<p>Tomorrow, Fri, 4 Dec 2026 is not currently a day of Total Fire Ban.</p>` +
		`<p>North East: NO RATING</p>`

	tests := []struct {
		name       string
		district   string
		desc       string
		wantRating Rating
		wantTFB    bool
	}{
		{
			name:       "North East false when district feed banner names only Mallee",
			district:   "North East",
			desc:       malleeOnlyBanner,
			wantRating: RatingHigh,
			wantTFB:    false,
		},
		{
			name:       "North East true in multi-district declaration",
			district:   "North East",
			desc:       multiDistrictBanner,
			wantRating: RatingExtreme,
			wantTFB:    true,
		},
		{
			name:       "Central true with parenthetical in multi-district declaration",
			district:   "Central",
			desc:       multiDistrictBanner,
			wantRating: "",
			wantTFB:    true,
		},
		{
			name:       "West and South Gippsland true in multi-district declaration",
			district:   "West and South Gippsland",
			desc:       multiDistrictBanner,
			wantRating: "",
			wantTFB:    true,
		},
		{
			name:       "East Gippsland false when not listed in multi-district declaration",
			district:   "East Gippsland",
			desc:       multiDistrictBanner,
			wantRating: "",
			wantTFB:    false,
		},
		{
			name:       "Central false when only North Central and North East declared",
			district:   "Central",
			desc:       northCentralAndNorthEastBanner,
			wantRating: RatingNone,
			wantTFB:    false,
		},
		{
			name:       "North East true when whole State of Victoria declared",
			district:   "North East",
			desc:       wholeStateBanner,
			wantRating: RatingCatastrophic,
			wantTFB:    true,
		},
		{
			name:       "NO RATING in district feed does not short-circuit as NO TFB",
			district:   "North East",
			desc:       noTFBBanner,
			wantRating: RatingNone,
			wantTFB:    false,
		},
		{
			name:       "Whole state TFB with NO RATING still detects TFB",
			district:   "North East",
			desc:       `<p>Today, Tue, 27 Jan 2026 has been declared a day of Total Fire Ban in the whole State of Victoria.</p><p>North East: NO RATING</p>`,
			wantRating: RatingNone,
			wantTFB:    true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			client := NewClient(NorthEastFeedURL, tt.district)
			got := client.parseItems([]rssItem{{
				Title:       "Thursday, 03 December 2026",
				Description: tt.desc,
			}})
			if len(got) != 1 {
				t.Fatalf("len(forecasts) = %d, want 1", len(got))
			}
			if got[0].Rating != tt.wantRating {
				t.Errorf("Rating = %q, want %q", got[0].Rating, tt.wantRating)
			}
			if got[0].TotalFireBan != tt.wantTFB {
				t.Errorf("TotalFireBan = %v, want %v", got[0].TotalFireBan, tt.wantTFB)
			}
		})
	}
}
