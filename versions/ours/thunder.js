// Layer 7: thunder timing.
// Sound travels at ~343 m/s, so thunder lands distance/343 seconds after the
// flash: a close strike cracks almost at once, a strike a kilometre away
// rumbles three seconds later. This repo ships no sound: bring a thunder
// recording you have the rights to (?thunder=sounds/your-thunder.wav).

export const SPEED_OF_SOUND = 343;

/** Seconds between the flash and the thunder for a strike `distance` metres away. */
export const thunderDelay = (distance) => distance / SPEED_OF_SOUND;

/** Play your thunder recording, duller and quieter with distance (air eats the highs). */
export function thunder(ctx, when, distance, power, buffer) {
  if (!ctx || !buffer) return;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = distance < 150 ? 12000 : Math.max(300, 2400 - distance * 1.2);
  const g = ctx.createGain();
  g.gain.value = power * (distance < 150 ? 1 : Math.max(0.3, 1 - distance / 2500));
  src.connect(lp).connect(g).connect(ctx.destination);
  src.start(when);
}

/** Load a thunder file (wav/mp3/ogg). */
export async function loadThunder(ctx, url) {
  const res = await fetch(url);
  return ctx.decodeAudioData(await res.arrayBuffer());
}
