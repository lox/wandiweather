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

export function address({ view, mode }) {
  const [x, z, height, bearing, tilt] = view;
  const fields = [x, -z, height, bearing, tilt].map((v, i) => Number(v.toFixed(i === 2 ? 1 : 0)));
  // Only a low hovering view needs to override the old walking default.
  if (mode === 'fly' && fields[2] <= 4) fields.push('fly');
  return '#' + fields.join(',');
}

export function parseAddress(hash) {
  const fields = hash.slice(1).split(',');
  const [x, north, height, bearing, tilt] = fields.slice(0, 5).map(Number);
  if (![x, north, height, bearing, tilt].every(Number.isFinite)) return null;
  const mode = height > 4 || fields[5] === 'fly' ? 'fly' : 'walk';
  return { view: [x, -north, height, bearing, tilt], mode };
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

function samePlace(a, b) {
  if (!a || !b) return a === b;
  return a.mode === b.mode && a.view.every((value, i) => value === b.view[i]);
}

// Import the preview's bookmark once. Remove the old copy only after the
// upgrade has committed, so a failed open can't lose the saved view.
function openPlaces() {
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

// Opening Places (no button) always starts a fresh session. A delayed read
// from an earlier opening must never move the camera or change this dialog.
export function placeActions({ dialog, save, remove, go, status }, current, visit, connect = openPlaces) {
  let saved, session = 0;
  const show = (place, changed = false) => {
    saved = place;
    go.hidden = remove.hidden = !saved;
    save.textContent = saved ? 'Replace' : 'Save this view';
    status.textContent = changed ? 'Place changed in another tab' : saved ? 'Saved in this browser' : 'Only in this browser';
  };
  return async (button) => {
    if (button?.disabled) return;
    if (!button) session++;
    const opening = session;
    const active = () => opening === session && dialog.open;
    // A tour keeps moving while IndexedDB opens and the user confirms.
    const next = button === save ? current() : null;
    save.disabled = remove.disabled = go.disabled = true;
    let db;
    try {
      db = await connect();
      if (!active()) return;
      const place = await readPlace(db);
      if (!active()) return;
      if (!button) return show(place);
      if (!samePlace(place, saved)) return show(place, true);
      if (button === go) {
        dialog.close();
        visit(place);
        return;
      }
      if (saved && !confirm(button === save ? 'Replace your secret place with this view?' : 'Remove your secret place from this browser?')) return;
      const written = await storePlace(db, next, saved);
      const latest = written ? next : await readPlace(db);
      if (active()) show(latest, !written);
    } catch (error) {
      console.warn('Secret place storage unavailable', error);
      if (!active()) return;
      if (!button) show(null);
      status.textContent = 'Browser storage unavailable';
    } finally {
      db?.close();
      if (active()) {
        save.disabled = remove.disabled = go.disabled = false;
        if (button) (saved ? go : save).focus();
      }
    }
  };
}
