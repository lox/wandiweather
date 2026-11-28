package forecast

// Palette defines the color scheme for a weather condition + time of day.
type Palette struct {
	// Background is the main page background color
	Background string
	// Card is the background for cards/panels
	Card string
	// CardBorder is an optional border/highlight for cards
	CardBorder string
	// Text is the primary text color
	Text string
	// TextMuted is the secondary/muted text color
	TextMuted string
	// Accent is the primary accent color (links, highlights, rain, low temp)
	Accent string
	// AccentAlt is a secondary accent (temperature high, warm trend)
	AccentAlt string
}

// DefaultPalette is the fallback dark alpine theme.
var DefaultPalette = Palette{
	Background: "#0f1520",
	Card:       "#17202e",
	CardBorder: "#263447",
	Text:       "#edf2f7",
	TextMuted:  "#94a6bc",
	Accent:     "#60a5fa",
	AccentAlt:  "#fb923c",
}

// palettes maps condition+time keys to curated watercolor-paper (day) and
// deep alpine (dawn/dusk/night) color schemes with WCAG AA contrast.
var palettes = map[string]Palette{
	// === CLEAR WARM ===
	"clear_warm_dawn": {
		Background: "#221c18",
		Card:       "#2d2520",
		CardBorder: "#453931",
		Text:       "#faf4ec",
		TextMuted:  "#bfa996",
		Accent:     "#f59e56",
		AccentAlt:  "#fb7185",
	},
	"clear_warm_day": {
		Background: "#f3eee5", // warm watercolor paper
		Card:       "#fffdf9",
		CardBorder: "#e2d7c5",
		Text:       "#221c15",
		TextMuted:  "#6a5a48",
		Accent:     "#1d63b8",
		AccentAlt:  "#c2410c",
	},
	"clear_warm_dusk": {
		Background: "#281e1a",
		Card:       "#342722",
		CardBorder: "#4e3b33",
		Text:       "#fbf3ea",
		TextMuted:  "#c7a892",
		Accent:     "#f59e56",
		AccentAlt:  "#f97316",
	},
	"clear_warm_night": {
		Background: "#0e121a",
		Card:       "#161c28",
		CardBorder: "#273144",
		Text:       "#edf2f7",
		TextMuted:  "#94a3b8",
		Accent:     "#7aa7e0",
		AccentAlt:  "#f08c5b",
	},

	// === CLEAR COOL ===
	"clear_cool_dawn": {
		Background: "#161a24",
		Card:       "#1f2533",
		CardBorder: "#323c50",
		Text:       "#f0f4fa",
		TextMuted:  "#9aa8be",
		Accent:     "#7cb2e8",
		AccentAlt:  "#eb9368",
	},
	"clear_cool_day": {
		Background: "#edf2f7", // crisp alpine paper
		Card:       "#fcfdff",
		CardBorder: "#d2dce8",
		Text:       "#162030",
		TextMuted:  "#506278",
		Accent:     "#1d63b8",
		AccentAlt:  "#c2562d",
	},
	"clear_cool_dusk": {
		Background: "#1d1824",
		Card:       "#272130",
		CardBorder: "#3d344b",
		Text:       "#f4effa",
		TextMuted:  "#b0a2c0",
		Accent:     "#a5b4fc",
		AccentAlt:  "#f08d68",
	},
	"clear_cool_night": {
		Background: "#0c111b",
		Card:       "#131b29",
		CardBorder: "#233046",
		Text:       "#ebf1f8",
		TextMuted:  "#8ea2bc",
		Accent:     "#6ca5e8",
		AccentAlt:  "#e88a68",
	},

	// === PARTLY CLOUDY ===
	"partly_cloudy_dawn": {
		Background: "#1a1920",
		Card:       "#24232c",
		CardBorder: "#393746",
		Text:       "#f2f1f6",
		TextMuted:  "#a5a1b3",
		Accent:     "#82b3e0",
		AccentAlt:  "#e89268",
	},
	"partly_cloudy_day": {
		Background: "#eef1f5",
		Card:       "#fafbfc",
		CardBorder: "#d5dce6",
		Text:       "#18202a",
		TextMuted:  "#526072",
		Accent:     "#1d63b8",
		AccentAlt:  "#c25228",
	},
	"partly_cloudy_dusk": {
		Background: "#201a20",
		Card:       "#2b232b",
		CardBorder: "#433643",
		Text:       "#f5eff5",
		TextMuted:  "#b5a0b3",
		Accent:     "#a3b8e8",
		AccentAlt:  "#ea8666",
	},
	"partly_cloudy_night": {
		Background: "#0e1118",
		Card:       "#161b26",
		CardBorder: "#262f40",
		Text:       "#e9edf4",
		TextMuted:  "#929fb4",
		Accent:     "#7aa5dc",
		AccentAlt:  "#e08866",
	},

	// === MOSTLY CLOUDY ===
	"mostly_cloudy_dawn": {
		Background: "#17191d",
		Card:       "#21242a",
		CardBorder: "#353a44",
		Text:       "#eef0f3",
		TextMuted:  "#9ca3af",
		Accent:     "#7aaed8",
		AccentAlt:  "#df8c62",
	},
	"mostly_cloudy_day": {
		Background: "#eceff2",
		Card:       "#fafbfc",
		CardBorder: "#d4dbe3",
		Text:       "#191e26",
		TextMuted:  "#525e6e",
		Accent:     "#1d63b8",
		AccentAlt:  "#b45309",
	},
	"mostly_cloudy_dusk": {
		Background: "#1a181c",
		Card:       "#242228",
		CardBorder: "#393640",
		Text:       "#f0eef2",
		TextMuted:  "#a39da9",
		Accent:     "#8eaad8",
		AccentAlt:  "#dc8664",
	},
	"mostly_cloudy_night": {
		Background: "#0f1116",
		Card:       "#171a22",
		CardBorder: "#282e3b",
		Text:       "#e6e9ef",
		TextMuted:  "#9098a8",
		Accent:     "#78a2d4",
		AccentAlt:  "#d88464",
	},

	// === LIGHT RAIN ===
	"light_rain_dawn": {
		Background: "#13181e",
		Card:       "#1c232b",
		CardBorder: "#2e3946",
		Text:       "#ecf1f6",
		TextMuted:  "#94a6b8",
		Accent:     "#60a5fa",
		AccentAlt:  "#e09068",
	},
	"light_rain_day": {
		Background: "#eaeff4",
		Card:       "#fafcfe",
		CardBorder: "#d0dce8",
		Text:       "#161f2a",
		TextMuted:  "#4d5f72",
		Accent:     "#1d63b8",
		AccentAlt:  "#b45309",
	},
	"light_rain_dusk": {
		Background: "#161720",
		Card:       "#20222e",
		CardBorder: "#333648",
		Text:       "#eceef6",
		TextMuted:  "#989eb5",
		Accent:     "#7ca9f2",
		AccentAlt:  "#df8b68",
	},
	"light_rain_night": {
		Background: "#0c1017",
		Card:       "#141a24",
		CardBorder: "#243042",
		Text:       "#e5ecf4",
		TextMuted:  "#8ca0b8",
		Accent:     "#60a5fa",
		AccentAlt:  "#d98768",
	},

	// === HEAVY RAIN ===
	"heavy_rain_dawn": {
		Background: "#11161c",
		Card:       "#1a212a",
		CardBorder: "#2b3644",
		Text:       "#eaf0f6",
		TextMuted:  "#92a4b8",
		Accent:     "#60a5fa",
		AccentAlt:  "#de8a62",
	},
	"heavy_rain_day": {
		Background: "#e8edf3",
		Card:       "#f9fbfd",
		CardBorder: "#cdd8e4",
		Text:       "#151d28",
		TextMuted:  "#4c5c6e",
		Accent:     "#1d5fb0",
		AccentAlt:  "#b45309",
	},
	"heavy_rain_dusk": {
		Background: "#14151c",
		Card:       "#1e202a",
		CardBorder: "#313444",
		Text:       "#ebedf4",
		TextMuted:  "#969cb0",
		Accent:     "#72a4ec",
		AccentAlt:  "#d98664",
	},
	"heavy_rain_night": {
		Background: "#0b0f15",
		Card:       "#131922",
		CardBorder: "#232e3e",
		Text:       "#e4ebf2",
		TextMuted:  "#8b9db2",
		Accent:     "#60a5fa",
		AccentAlt:  "#d48262",
	},

	// === STORM ===
	"storm_dawn": {
		Background: "#14131c",
		Card:       "#1e1d2a",
		CardBorder: "#333146",
		Text:       "#efedf6",
		TextMuted:  "#a09cb8",
		Accent:     "#818cf8",
		AccentAlt:  "#f08764",
	},
	"storm_day": {
		Background: "#eceff3", // crisp slate watercolor paper
		Card:       "#fafbfc",
		CardBorder: "#d5dce5",
		Text:       "#171d26",
		TextMuted:  "#526072",
		Accent:     "#1d63b8",
		AccentAlt:  "#b45309",
	},
	"storm_dusk": {
		Background: "#18141d",
		Card:       "#231d2a",
		CardBorder: "#3a3046",
		Text:       "#f1edf5",
		TextMuted:  "#a89bb5",
		Accent:     "#93a5f8",
		AccentAlt:  "#f08460",
	},
	"storm_night": {
		Background: "#0d0d16",
		Card:       "#161624",
		CardBorder: "#292940",
		Text:       "#eae9f4",
		TextMuted:  "#9796b2",
		Accent:     "#818cf8",
		AccentAlt:  "#e88264",
	},

	// === FOG ===
	"fog_dawn": {
		Background: "#171a1e",
		Card:       "#21252b",
		CardBorder: "#343b44",
		Text:       "#eef1f4",
		TextMuted:  "#9aa4b0",
		Accent:     "#7aaee0",
		AccentAlt:  "#df9068",
	},
	"fog_day": {
		Background: "#eef0f2",
		Card:       "#fbfcfd",
		CardBorder: "#d6dbe0",
		Text:       "#1a1f24",
		TextMuted:  "#555f6b",
		Accent:     "#2363a8",
		AccentAlt:  "#b45b28",
	},
	"fog_dusk": {
		Background: "#18171b",
		Card:       "#232227",
		CardBorder: "#38363e",
		Text:       "#efeff2",
		TextMuted:  "#a09ea8",
		Accent:     "#8aaad4",
		AccentAlt:  "#db8d68",
	},
	"fog_night": {
		Background: "#0f1114",
		Card:       "#181b20",
		CardBorder: "#292e36",
		Text:       "#e7eaee",
		TextMuted:  "#9199a4",
		Accent:     "#7aa4d4",
		AccentAlt:  "#d48866",
	},

	// === HOT ===
	"hot_dawn": {
		Background: "#231a14",
		Card:       "#2f231b",
		CardBorder: "#49372b",
		Text:       "#fbf3ea",
		TextMuted:  "#c4a68e",
		Accent:     "#f59e42",
		AccentAlt:  "#f97316",
	},
	"hot_day": {
		Background: "#f4eee4", // warm dry summer paper
		Card:       "#fffdf9",
		CardBorder: "#e3d6c4",
		Text:       "#261a10",
		TextMuted:  "#745b44",
		Accent:     "#1d63b8",
		AccentAlt:  "#c2410c",
	},
	"hot_dusk": {
		Background: "#261912",
		Card:       "#332219",
		CardBorder: "#4f3527",
		Text:       "#fcf2e8",
		TextMuted:  "#c9a48a",
		Accent:     "#f59e42",
		AccentAlt:  "#fb7145",
	},
	"hot_night": {
		Background: "#14100d",
		Card:       "#1e1814",
		CardBorder: "#342a23",
		Text:       "#f2eae2",
		TextMuted:  "#b09e8e",
		Accent:     "#e89e5c",
		AccentAlt:  "#f07c56",
	},

	// === FROST ===
	"frost_dawn": {
		Background: "#101824",
		Card:       "#182334",
		CardBorder: "#293b54",
		Text:       "#edf4fc",
		TextMuted:  "#93adc8",
		Accent:     "#60a5fa",
		AccentAlt:  "#f09568",
	},
	"frost_day": {
		Background: "#edf1f7", // frosty alpine paper
		Card:       "#fcfdff",
		CardBorder: "#d2dce9",
		Text:       "#162030",
		TextMuted:  "#52657d",
		Accent:     "#2563eb",
		AccentAlt:  "#c25e32",
	},
	"frost_dusk": {
		Background: "#101622",
		Card:       "#182132",
		CardBorder: "#283852",
		Text:       "#ecf2fa",
		TextMuted:  "#91a8c4",
		Accent:     "#72b0f6",
		AccentAlt:  "#ec9068",
	},
	"frost_night": {
		Background: "#0a101a",
		Card:       "#121b2b",
		CardBorder: "#22324c",
		Text:       "#e8f0fa",
		TextMuted:  "#8ba3c0",
		Accent:     "#60a5fa",
		AccentAlt:  "#e08866",
	},
}

// GetPalette returns the color palette for a weather condition and time of day.
func GetPalette(condition WeatherCondition, tod TimeOfDay) Palette {
	key := string(ConditionWithTime(condition, tod))
	if p, ok := palettes[key]; ok {
		return p
	}
	return DefaultPalette
}
