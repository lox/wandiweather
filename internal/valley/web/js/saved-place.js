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

export function legacyPlace(storage) {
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
  return validPlace(place);
}

function validPlace(place) {
  const { view, mode } = place ?? {};
  if (!Array.isArray(view) || view.length !== 5 || !view.every(Number.isFinite)) return null;
  return mode === 'fly' || mode === 'walk' ? { view, mode } : null;
}

export function samePlace(a, b) {
  if (!a || !b) return a === b;
  return a.mode === b.mode && a.view.every((value, i) => value === b.view[i]);
}

// Import the preview's bookmark once. Remove the old copy only after the
// upgrade has committed, so a failed open can't lose the saved view.
export function openPlaces() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(KEY, 1);
    let imported = false;
    open.onupgradeneeded = () => {
      const store = open.result.createObjectStore('places');
      const old = legacyPlace(localStorage);
      if (old) {
        store.put(old, KEY);
        imported = true;
      }
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      if (imported) {
        try {
          localStorage.removeItem(KEY);
        } catch (error) {
          console.warn('Could not remove the previous valley bookmark', error);
        }
      }
      resolve(open.result);
    };
  });
}

// Read and compare inside the write transaction. Even a lock around two
// localStorage calls can leave the next tab looking at an old copy.
function transaction(db, edit) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('places', edit ? 'readwrite' : 'readonly');
    const store = tx.objectStore('places');
    const read = store.get(KEY);
    let result;
    read.onsuccess = () => {
      const place = validPlace(read.result);
      if (!edit) {
        result = place;
        return;
      }
      result = samePlace(place, edit.shown);
      if (!result) return;
      if (edit.place) store.put(edit.place, KEY);
      else store.delete(KEY);
    };
    tx.onabort = () => reject(tx.error ?? new Error('Bookmark transaction aborted'));
    tx.oncomplete = () => resolve(result);
  });
}

export const readPlace = db => transaction(db);
export const storePlace = (db, place, shown = null) => transaction(db, { place, shown });
