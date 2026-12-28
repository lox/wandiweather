const LEVELS = 'valley-sound-levels';
const PREFERENCE = 'valley-sound';
const LOADING = 'Loading sounds…';

export function soundPanel(sound, page = document) {
  const $ = id => page.getElementById(id);
  const open = $('open-sound'), dialog = $('sound-dialog'), toggle = $('sound-toggle'), status = $('sound-status');
  const invite = $('sound-invite');
  const dismiss = () => { invite.hidden = true; };
  open.addEventListener('click', () => {
    dismiss();
    dialog.showModal();
  });
  dialog.addEventListener('click', e => e.target === dialog && dialog.close());
  const browser = page.defaultView;
  if (!browser.AudioContext) {
    toggle.disabled = true;
    $('sound-levels').hidden = true;
    status.textContent = 'This browser doesn’t support Web Audio.';
    return;
  }

  const levels = { volume: 72, water: 85, weather: 80, wildlife: 70, flight: 80 };
  let preference = null;
  try {
    preference = browser.localStorage.getItem(PREFERENCE);
    const saved = JSON.parse(browser.localStorage.getItem(LEVELS));
    for (const key of Object.keys(levels)) {
      if (Number.isInteger(saved?.[key]) && saved[key] >= 0 && saved[key] <= 100) levels[key] = saved[key];
    }
  } catch (error) {
    console.warn('Could not read valley sound settings', error);
  }
  const save = (key, value) => {
    try {
      browser.localStorage.setItem(key, value);
    } catch (error) {
      console.warn('Valley sound settings only apply to this visit', error);
    }
  };
  for (const key of Object.keys(levels)) {
    const slider = $('sound-' + key);
    const update = () => {
      const percent = slider.value + '%';
      slider.style.setProperty('--level', percent);
      slider.nextElementSibling.textContent = percent;
      slider.setAttribute('aria-valuetext', percent);
      levels[key] = Number(slider.value);
      sound.setLevel(key, levels[key] / 100);
    };
    slider.value = levels[key];
    update();
    slider.addEventListener('input', update);
    slider.addEventListener('change', () => save(LEVELS, JSON.stringify(levels)));
  }

  // Only an explicit opt-in can start audio on a later visit. Leaving the
  // invitation alone keeps the default and avoids offering it repeatedly.
  if (preference === null) {
    const offer = () => {
      invite.hidden = false;
      save(PREFERENCE, 'off');
      browser.setTimeout(() => {
        if (page.activeElement === invite) invite.addEventListener('blur', dismiss, { once: true });
        else dismiss();
      }, 10000);
    };
    if (page.hidden) page.addEventListener('visibilitychange', offer, { once: true });
    else offer();
  }
  let resume = preference === 'on';
  if (resume) open.title = 'Sound starts on your first interaction';
  // The switch tracks the listener's choice. A failed or interrupted audio
  // session must still let the listener turn that choice off without retrying.
  let on = false;
  let session = 0;
  const show = message => {
    open.toggleAttribute('data-on', on);
    open.setAttribute('aria-label', on ? 'Valley sounds, on' : 'Valley sounds, off');
    toggle.setAttribute('aria-checked', on);
    $('sound-state').textContent = on ? 'On' : 'Off';
    status.textContent = message;
    open.title = message || 'Valley sounds';
  };
  sound.onStatus = message => { if (sound.enabled) show(message); };
  sound.onError = message => {
    session++;
    show(message);
  };
  const change = async () => {
    const restoring = resume;
    resume = false;
    on = !on;
    dismiss();
    const request = ++session;
    if (!on) {
      sound.disable();
      save(PREFERENCE, 'off');
      show('');
      return;
    }
    // Remember the gesture even if a download stalls or the visitor leaves.
    // Restoring a previous choice must not overwrite a mute in another tab.
    if (!restoring) save(PREFERENCE, 'on');
    try {
      // Start in the click or key gesture. A second press can cancel a slow
      // download, and any warning from this session must outlive its promise.
      show(LOADING);
      await sound.enable();
      if (session !== request || !sound.enabled) return;
      if (status.textContent === LOADING) show('');
    } catch (error) {
      if (session !== request) return;
      console.warn('Could not start valley sounds', error);
      sound.disable();
      show('Couldn’t start sounds. Switch off and on to retry.');
    }
  };
  invite.addEventListener('click', change);
  toggle.addEventListener('click', change);
  page.addEventListener('keydown', e => {
    if (!e.isTrusted || page.hidden || e.repeat || e.isComposing || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.target.isContentEditable || e.target.closest?.('dialog[open], input, select, textarea')) return;
    if (e.code === 'KeyM') {
      if (e.target === $('view')) change();
    } else if (resume && e.key !== 'Escape') change();
  });
  if (resume) {
    // A drag needn't generate a click. Mouse presses and touch/pen releases
    // are the respective gestures in which the browser can unlock audio.
    const start = e => {
      if (!resume || page.hidden || !e.isTrusted || !e.isPrimary || e.button !== 0) return;
      if (e.target.closest?.('a, #sound-dialog')) return;
      if (e.type === (e.pointerType === 'mouse' ? 'pointerdown' : 'pointerup')) change();
    };
    page.addEventListener('pointerdown', start);
    page.addEventListener('pointerup', start);
  }
}
