const VILLAGE = { x: 0, north: 900, height: 160, bearing: 190, tilt: -14 };

// Places worth standing, by the metre: east and north of the map's origin,
// height of the eye above the ground, and which way to look (degrees).
export const PLACES = [
  { name: 'Wandi Pub', about: 'Morses Creek Road', x: 284, north: 168, height: 1.7, bearing: 306, tilt: 2 },
  { name: 'Chinese Swing Bridge', about: 'Over Morses Creek', x: -112, north: 630, height: 1.7, bearing: 242, tilt: 4 },
  { name: 'Orchards', about: 'Nightingale apples and nuts', x: -553, north: -850, height: 1.8, bearing: 75, tilt: -2 },
  { name: 'Alpine Park', about: 'The valley floor', x: -133, north: 1586, height: 1.7, bearing: 170, tilt: 2 },
  { name: 'Mystic launch', about: '785 m, where the paragliders run', x: -1351, north: 2458, height: 2.2, bearing: 50, tilt: -8 },
  { name: 'Clear Spot', about: '1002 m, on the western range', x: -3938, north: 2444, height: 2.2, bearing: 100, tilt: -6 },
  { name: 'Huggins Lookout', about: 'Above Bright', x: -1535, north: 4307, height: 2.2, bearing: 345, tilt: -6 },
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
  { x: 284, north: 168, height: 1.8, bearing: 306, tilt: 2, seconds: 9, stay: 6 },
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
