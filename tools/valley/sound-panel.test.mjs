import assert from 'node:assert/strict';
import test from 'node:test';
import { soundPanel } from '../../internal/valley/web/js/sound-panel.js';

function panel(saved = {}, audio = true, preference = null, hidden = false) {
  const nodes = {};
  const get = id => nodes[id] ??= {
    hidden: id === 'sound-invite',
    nextElementSibling: {}, style: { setProperty() {} },
    setAttribute(name, value) { this[name] = String(value); },
    toggleAttribute(name, value) { this[name] = value; },
    addEventListener(name, fn) { this[name] = fn; },
    showModal() { this.open = true; },
  };
  const storage = {
    getItem(key) { return key === 'valley-sound' ? preference : JSON.stringify(saved); },
    setItem(key, data) {
      if (key === 'valley-sound') preference = data;
      else saved = JSON.parse(data);
    },
  };
  let timeout;
  const page = Object.assign(get('page'), {
    getElementById: get, hidden,
    defaultView: { AudioContext: audio ? class {} : undefined, localStorage: storage, setTimeout(fn) { timeout = fn; } },
  });
  const sound = {
    levels: {}, enabled: false, starts: 0,
    setLevel(key, value) { this.levels[key] = value; },
    enable() { this.starts++; this.enabled = true; return this.ready; },
    disable() { this.enabled = false; },
  };
  soundPanel(sound, page);
  const key = (opts = {}) => page.keydown?.({ code: 'KeyM', target: get('view'), isTrusted: true, ...opts });
  const pointer = (type, pointerType, opts = {}) => page[type]?.({
    type, pointerType, isTrusted: true, isPrimary: true, button: 0, target: get('view'), ...opts,
  });
  return { get, sound, key, pointer, page, toggle: get('sound-toggle'), status: get('sound-status'),
    saved: () => saved, preference: () => preference, invite: get('sound-invite'), expire: () => timeout() };
}

test('the mixer remembers only valid levels and cannot opt a visitor in', () => {
  const { sound, get, saved } = panel({ water: 0, weather: -1, volume: 101, enabled: true });
  get('open-sound').click();
  assert.ok(get('sound-dialog').open);
  assert.equal(sound.enabled, false);
  assert.deepEqual(sound.levels, { volume: 0.72, water: 0, weather: 0.8, wildlife: 0.7, flight: 0.8 });
  const rain = get('sound-weather');
  rain.value = '41';
  rain.input();
  assert.equal(sound.levels.weather, 0.41);
  assert.equal(rain.nextElementSibling.textContent, '41%');
  rain.change();
  assert.deepEqual(saved(), { volume: 72, water: 0, weather: 41, wildlife: 70, flight: 80 });
  assert.equal(sound.enabled, false);
});

test('flight can be muted independently and remains muted after a reload', () => {
  const p = panel();
  const slider = p.get('sound-flight');
  slider.value = '0';
  slider.input();
  slider.change();
  const next = panel(p.saved());
  assert.equal(next.sound.levels.flight, 0);
  assert.equal(next.sound.levels.weather, 0.8);
  assert.equal(next.sound.starts, 0);
});

test('the first visit offers sound once, stays silent during exploration and lets the invitation expire', () => {
  const p = panel();
  assert.equal(p.invite.hidden, false);
  p.pointer('pointerdown', 'mouse');
  p.key({ code: 'KeyW' });
  assert.equal(p.sound.starts, 0);
  p.expire();
  assert.equal(p.invite.hidden, true);
  const next = panel({}, true, p.preference());
  assert.equal(next.invite.hidden, true);
  next.key({ code: 'KeyW' });
  assert.equal(next.sound.starts, 0);
});

test('a hidden tab waits to offer sound and opening the mixer dismisses the invitation', () => {
  const p = panel({}, true, null, true);
  assert.equal(p.invite.hidden, true);
  assert.equal(p.preference(), null);
  p.page.hidden = false;
  p.page.visibilitychange();
  assert.equal(p.invite.hidden, false);
  p.get('open-sound').click();
  assert.equal(p.invite.hidden, true);
  assert.equal(p.sound.starts, 0);
});

test('one tap opts in, the next visit waits for a real gesture and mute persists', async () => {
  const first = panel();
  await first.invite.click();
  assert.equal(first.invite.hidden, true);
  assert.equal(first.sound.enabled, true);
  assert.equal(first.preference(), 'on');
  const next = panel({}, true, first.preference());
  assert.equal(next.invite.hidden, true);
  next.pointer('pointerdown', 'mouse', { isTrusted: false });
  next.pointer('pointerdown', 'mouse', { button: 2 });
  next.key({ code: 'KeyW', metaKey: true });
  next.key({ code: 'KeyW', repeat: true });
  next.page.hidden = true;
  next.pointer('pointerdown', 'mouse');
  next.page.hidden = false;
  assert.equal(next.sound.starts, 0);
  next.pointer('pointerdown', 'mouse');
  assert.equal(next.sound.enabled, true);
  next.pointer('pointerup', 'mouse');
  next.key({ code: 'KeyW' });
  assert.equal(next.sound.starts, 1);
  await next.toggle.click();
  assert.equal(next.preference(), 'off');
  next.pointer('pointerdown', 'mouse');
  assert.equal(next.sound.enabled, false);
  const muted = panel({}, true, next.preference());
  muted.key({ code: 'KeyW' });
  assert.equal(muted.invite.hidden, true);
  assert.equal(muted.sound.starts, 0);
});

test('saved sound starts on touch release or a key and M only toggles once', () => {
  const touch = panel({}, true, 'on');
  touch.pointer('pointerdown', 'touch');
  assert.equal(touch.sound.starts, 0);
  touch.pointer('pointerup', 'touch');
  assert.equal(touch.sound.enabled, true);
  for (const code of ['KeyW', 'KeyM']) {
    const p = panel({}, true, 'on');
    p.key({ code });
    assert.equal(p.sound.enabled, true);
    p.key();
    assert.equal(p.sound.enabled, false);
    assert.equal(p.preference(), 'off');
  }
});

test('only M with the valley focused can toggle sound, even before a saved choice resumes', () => {
  for (const saved of ['on', 'off']) {
    const p = panel({}, true, saved);
    for (const target of [p.page, p.get('tour'), p.get('open-sound')]) p.key({ target });
    assert.equal(p.sound.starts, 0);
    assert.equal(p.preference(), saved);
    p.key();
    assert.equal(p.sound.enabled, true);
    p.key({ target: p.get('names') });
    assert.equal(p.sound.enabled, true);
  }
});

test('leaving while recordings are still loading preserves the explicit opt-in', async () => {
  const p = panel();
  const { promise, resolve } = Promise.withResolvers();
  p.sound.ready = promise;
  const start = p.invite.click();
  assert.equal(p.preference(), 'on');
  p.sound.disable(); // pagehide cancels downloads
  resolve();
  await start;
  const next = panel({}, true, p.preference());
  next.pointer('pointerdown', 'mouse');
  assert.equal(next.sound.enabled, true);
});

test('a slow start cannot overwrite a later mute', async () => {
  const p = panel();
  const { promise, resolve } = Promise.withResolvers();
  p.sound.ready = promise;
  const start = p.toggle.click();
  assert.equal(p.preference(), 'on');
  p.key();
  resolve();
  await start;
  assert.equal(p.preference(), 'off');
  assert.equal(p.invite.hidden, true);
});

test('automatic playback does not overwrite a mute from another tab', async () => {
  const p = panel({}, true, 'on');
  p.key({ code: 'KeyW' });
  p.page.defaultView.localStorage.setItem('valley-sound', 'off');
  await Promise.resolve();
  assert.equal(p.preference(), 'off');
});

test('audio still works when the browser refuses to save settings', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const p = panel();
  p.page.defaultView.localStorage.setItem = () => { throw new Error('Storage blocked'); };
  await p.invite.click();
  assert.equal(p.sound.enabled, true);
  await p.toggle.click();
  assert.equal(p.sound.enabled, false);
  assert.equal(warn.mock.callCount(), 2);
});

test('M respects editing, dialogs and shortcuts, and can cancel a pending start', async () => {
  const { sound, key, status, toggle } = panel();
  for (const ignore of [{ ctrlKey: true }, { repeat: true }, { target: { isContentEditable: true } },
    { target: { closest: s => s.includes('dialog') } }, { target: { closest: s => s.includes('input') } }]) {
    key(ignore);
    assert.equal(sound.enabled, false);
  }
  const { promise, reject } = Promise.withResolvers();
  sound.ready = promise;
  const opening = toggle.click();
  assert.equal(toggle['aria-checked'], 'true');
  assert.match(status.textContent, /Loading/);
  key();
  assert.equal(sound.enabled, false);
  sound.ready = null;
  await toggle.click();
  sound.onStatus('Some calls are unavailable');
  reject(new Error('Superseded'));
  await opening;
  assert.equal(sound.enabled, true);
  assert.equal(status.textContent, 'Some calls are unavailable');
});

test('a failed opt-in can be revoked without retrying playback', async t => {
  t.mock.method(console, 'warn', () => {});
  for (const saved of ['off', 'on']) {
    const p = panel({}, true, saved);
    p.sound.ready = Promise.reject(new Error('No clips available'));
    if (saved === 'on') {
      p.pointer('pointerdown', 'mouse');
      await Promise.resolve();
    } else await p.toggle.click();
    assert.equal(p.sound.enabled, false);
    assert.equal(p.toggle['aria-checked'], 'true');
    assert.equal(p.preference(), 'on');
    assert.match(p.status.textContent, /off and on/i);
    await p.toggle.click();
    assert.equal(p.sound.starts, 1);
    assert.equal(p.preference(), 'off');
    assert.equal(p.toggle['aria-checked'], 'false');
    assert.equal(p.status.textContent, '');
    const next = panel({}, true, p.preference());
    next.key({ code: 'KeyW' });
    assert.equal(next.sound.starts, 0);
  }
});

test('a failed start or interruption leaves the switch available to turn off and back on', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const { sound, status, toggle, preference } = panel();
  sound.ready = Promise.reject(new Error('Audio unavailable'));
  await toggle.click();
  assert.equal(warn.mock.callCount(), 1);
  assert.equal(toggle['aria-checked'], 'true');
  assert.equal(preference(), 'on');
  assert.ok(status.textContent);
  sound.ready = null;
  await toggle.click();
  assert.equal(preference(), 'off');
  await toggle.click();
  assert.equal(sound.enabled, true);
  assert.equal(status.textContent, '');
  sound.enabled = false;
  sound.onError('Interrupted');
  assert.equal(toggle['aria-checked'], 'true');
  assert.equal(status.textContent, 'Interrupted');
  assert.equal(preference(), 'on');
  await toggle.click();
  assert.equal(preference(), 'off');
  assert.equal(sound.starts, 2);
});

test('browsers without Web Audio can still open the sound panel to see why it is off', () => {
  const { get, key, sound, status, toggle, invite, preference } = panel({}, false);
  assert.equal(invite.hidden, true);
  assert.equal(preference(), null);
  get('open-sound').click();
  assert.ok(get('sound-dialog').open && toggle.disabled && status.textContent);
  key();
  assert.equal(sound.enabled, false);
});
