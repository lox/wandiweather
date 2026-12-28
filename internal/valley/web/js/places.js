const VILLAGE = { x: 0, north: 900, height: 160, bearing: 190, tilt: -14 };

// Places worth standing, by the metre: east and north of the map's origin,
// height of the eye above the ground, and which way to look (degrees).
export const PLACES = [
  { name: 'Wandi Pub', about: 'The Mountain View Hotel', x: 268, north: 189, height: 1.7, bearing: 281, tilt: 3 },
  { name: 'Chinese Swing Bridge', about: 'Over Morses Creek', x: -112, north: 630, height: 1.7, bearing: 242, tilt: 4 },
  { name: 'The Diggings', about: 'The old goldfield', x: -90.5, north: 979.2, height: 1.7, bearing: 77, tilt: 3 },
  { name: 'Primary School', about: 'On its hill since 1877', x: 254, north: 1194, height: 1.7, bearing: 93, tilt: 11 },
  { name: 'Manchester Unity Hall', about: 'Built by the Oddfellows', x: 123.8, north: 1323.9, height: 1.7, bearing: 276, tilt: 6 },
  { name: 'Old library', about: 'On the corner of School Lane', x: 140, north: 1166, height: 1.7, bearing: 66, tilt: 3 },
  { name: '5 Acres', about: 'Where the hedge maze grew', x: -150, north: 1338, height: 1.7, bearing: 303, tilt: 3 },
  { name: 'Water wheel', about: 'On Grenvilles Road', x: -345, north: 1342.5, height: 1.7, bearing: 95, tilt: 2 },
  { name: 'Alpine Park', about: 'Bandstand and pavilion', x: -200, north: 1504, height: 1.7, bearing: 275, tilt: 5 },
  { name: 'Nightingale Bros', about: 'The farm shop', x: -272, north: -822, height: 1.7, bearing: 268, tilt: 4 },
  { name: 'Orchards', about: 'Apples and nuts', x: -553, north: -850, height: 1.8, bearing: 75, tilt: -2 },
  { name: 'State Battery', about: 'Where gold ore was crushed', x: -240.4, north: 4114, height: 1.7, bearing: 23, tilt: 5 },
  { name: 'Mystic Bike Park', about: 'Where the trails begin', x: -359, north: 4225, height: 1.7, bearing: 80, tilt: -2 },
  { name: 'Mystic launch', about: 'For paragliders, at 785 m', x: -1254, north: 2380.5, height: 1.7, bearing: 352, tilt: -7 },
  { name: 'Clear Spot', about: 'The western range, at 1002 m', x: -3926.4, north: 2487.8, height: 1.7, bearing: 336, tilt: -9 },
  { name: 'Huggins Lookout', about: 'Above Bright', x: -1508, north: 4478.2, height: 1.7, bearing: 345, tilt: -8 },
  { name: 'Kangaroo paddock', about: 'Watch for eastern greys at dawn or dusk', x: 75, north: 308, height: 1.7, bearing: 180, tilt: -4 },
  { name: 'Kookaburra gum', about: 'Look up into the branches by day', x: -172.82, north: 667.51, height: 1.7, bearing: 123, tilt: 34 },
  { name: 'Over the village', about: 'From the air', ...VILLAGE },
];

// Where a visit starts: above Mystic, looking up the valley.
export const START = { x: -1100, north: 2250, height: 120, bearing: 152, tilt: -8 };
// Where it starts when that is lost in cloud.
export const LOW_START = VILLAGE;

// A slow flight up the valley and back down to the creek.
export const TOUR = [
  { ...START, seconds: 9, stay: 5 },
  { x: -420, north: 760, height: 70, bearing: 176, tilt: -10, seconds: 12, stay: 3 },
  { x: -112, north: 630, height: 1.8, bearing: 242, tilt: 4, seconds: 8, stay: 8 },
  { x: 268, north: 189, height: 1.8, bearing: 281, tilt: 3, seconds: 9, stay: 6 },
  { x: -553, north: -850, height: 6, bearing: 75, tilt: -5, seconds: 11, stay: 6 },
  { x: 700, north: -3300, height: 420, bearing: 338, tilt: -13, seconds: 13, stay: 6 },
  { x: -3938, north: 2444, height: 8, bearing: 100, tilt: -6, seconds: 14, stay: 9 },
];

// Summits beyond the surveyed valley, for names on the skyline.
export const SUMMITS = [
  { n: 'Mt Bogong', x: 29115, y: 5215, z: 1986 },
  { n: 'Mt Feathertop', x: 13938, y: -12721, z: 1922 },
  { n: 'Mt Hotham', x: 13382, y: -21728, z: 1861 },
  { n: 'The Horn, Mt Buffalo', x: -19525, y: 462, z: 1723 },
];

// Days that show each season at its best: elms turn around Anzac Day.
export const SEASONS = [
  { name: 'Today' },
  { name: 'Summer', about: '20 January', day: [1, 20] },
  { name: 'Autumn', about: '25 April, when the elms turn', day: [4, 25] },
  { name: 'Winter', about: '10 July', day: [7, 10] },
  { name: 'Spring', about: '5 October', day: [10, 5] },
];

const RAD = Math.PI / 180;

export const view = ({ x, north, bearing, tilt, ...rest }) => ({ ...rest, x, z: -north, bearing: bearing * RAD, tilt: tilt * RAD });
