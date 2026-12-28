// A variometer reports the pilot's vertical speed in m/s. Each pulse ends
// on the audio clock, even if the next animation frame arrives late.
export class Vario {
  // Only called from a user gesture. Reuse the context across flights.
  async enable(Audio = globalThis.AudioContext) {
    if (!Audio) throw new Error('Web Audio is unavailable in this browser.');
    this.audio ??= new Audio();
    if (this.audio.state !== 'running') await this.audio.resume();
  }

  silence() {
    this.tone?.stop();
    this.tone = null;
  }

  update(climb) {
    const { audio } = this;
    if (audio?.state !== 'running' || !Number.isFinite(climb)) return;
    const sink = climb <= -2.5;
    if (!sink && climb < 0.1) return;

    // Re-evaluate the interval at the current climb rate. Never catch up
    // missed pulses after a slow frame or a backgrounded tab.
    const now = audio.currentTime;
    if (sink !== this.sink) this.silence();
    const interval = sink ? 0.85 : Math.max(0.15, 0.65 / (1 + climb));
    if (this.tone && now - this.last < interval) return;

    const tone = audio.createOscillator();
    const level = audio.createGain();
    const duration = sink ? 0.2 : 0.1;
    tone.frequency.value = sink ? 175 : 480 + 140 * Math.min(climb, 4);
    level.gain.setValueAtTime(0, now);
    level.gain.linearRampToValueAtTime(sink ? 0.024 : 0.04, now + 0.012);
    level.gain.linearRampToValueAtTime(0, now + duration);
    tone.connect(level).connect(audio.destination);
    tone.start(now);
    tone.stop(now + duration);
    this.tone = tone;
    this.last = now;
    this.sink = sink;
  }
}
