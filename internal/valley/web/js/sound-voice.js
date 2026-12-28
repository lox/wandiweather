export function settle(param, value, time, decay = 0.075) {
  param.setTargetAtTime(value, time, decay);
}

export function gain(context, destination, value) {
  const node = context.createGain();
  node.gain.value = value;
  node.connect(destination);
  return node;
}

// A loop may be a broad stereo recording or a point source such as a wing.
// Only point sources need binaural filtering. The mix sets their attenuation.
export function voice(ctx, destination, clip, rate, spatial = !clip.loop) {
  const source = ctx.createBufferSource();
  source.buffer = clip.buffer;
  source.playbackRate.value = rate;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = -3;
  const level = gain(ctx, destination, 0);
  const pan = spatial ? ctx.createPanner() : ctx.createStereoPanner();
  if (spatial) {
    pan.panningModel = 'HRTF';
    pan.rolloffFactor = 0;
  }
  source.connect(filter).connect(pan).connect(level);
  if (clip.loop) {
    const { start, end } = clip.loop;
    source.loop = true;
    source.loopStart = start;
    source.loopEnd = end;
    source.start(0, start + Math.random() * (end - start));
  } else {
    source.start();
  }
  return { source, filter, level, pan };
}

export function locate(pan, { right, up, front }, time) {
  settle(pan.positionX, right, time, 0.035);
  settle(pan.positionY, up, time, 0.035);
  settle(pan.positionZ, -front, time, 0.035);
}
