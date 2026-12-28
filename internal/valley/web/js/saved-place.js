// One bookmark per browser and origin. Use the same camera format as
// Explorer.jump, keeping more precision than the shareable address.
const KEY = 'valley-secret-place';
const DEG = 180 / Math.PI;

export function cameraPlace(viewer, mode, arrival) {
  const { x, z } = viewer.camera.position;
  // On foot the camera settles on the painted ground after a jump. Keep
  // the linked height until we move to avoid drift on save and reload.
  const settled = mode === 'walk' && arrival?.mode === mode && arrival.view[0] === x && arrival.view[1] === z;
  const height = settled ? arrival.view[2] : viewer.clearance;
  const bearing = (((viewer.yaw * DEG) % 360) + 360) % 360;
  return { view: [x, z, height, bearing, viewer.pitch * DEG], mode };
}

export function address({ view }) {
  const [x, z, height, bearing, tilt] = view;
  return '#' + [x, -z, height, bearing, tilt].map((v, i) => Number(v.toFixed(i === 2 ? 1 : 0))).join(',');
}

export function loadPlace(storage) {
  const raw = storage.getItem(KEY);
  if (raw === null) return null;
  let place;
  try {
    place = JSON.parse(raw);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    console.warn('The saved valley place is unreadable.');
    return null;
  }
  const { view, mode } = place ?? {};
  if (!Array.isArray(view) || view.length !== 5 || !view.every(Number.isFinite)) return null;
  return mode === 'fly' || mode === 'walk' ? { view, mode } : null;
}

export function samePlace(a, b) {
  if (!a || !b) return a === b;
  return a.mode === b.mode && a.view.every((value, i) => value === b.view[i]);
}

export function storePlace(storage, place, shown = null) {
  // Another tab can change the bookmark even while a confirmation is open.
  if (!samePlace(loadPlace(storage), shown)) return false;
  if (place) storage.setItem(KEY, JSON.stringify(place));
  else storage.removeItem(KEY);
  return true;
}
