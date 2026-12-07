// Layer 7: thunder.
// Sound travels at ~343 m/s, so thunder lands distance/343 seconds after the
// flash: a close strike cracks almost at once, a strike a kilometre away
// rumbles three seconds later. Built from filtered noise, no audio files.

/** Schedule one thunder clap on an AudioContext (live or offline). */
export function thunder(ctx, when, distance, power = 1, sample = null) {
  const near = distance < 150;
  if (sample) return playSample(ctx, when, distance, power, sample);
  const dur = near ? 5.5 : 6.5;
  const sr = ctx.sampleRate;
  const len = Math.floor(dur * sr);
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let brown = 0;
    // Rumble: brown noise with slow random swells (the sound arriving from
    // different parts of the channel at different times).
    const swells = [];
    for (let k = 0; k < 9; k++) swells.push([Math.random() * dur * 0.7, 0.2 + Math.random() * 0.9, 0.3 + Math.random() * 0.7]);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      brown = (brown + (Math.random() * 2 - 1) * 0.02) / 1.02;
      let env = Math.exp(-t / (near ? 1.8 : 2.4)) * Math.min(1, t / (near ? 0.004 : 0.25));
      for (const [at, w, a] of swells) env += a * Math.exp(-((t - at) ** 2) / (w * w * 0.5)) * 0.5 * Math.exp(-t / 3);
      let v = brown * 3.2 * env;
      // Close strikes: a sharp tearing crack on top.
      if (near && t < 0.35) v += (Math.random() * 2 - 1) * Math.exp(-t / 0.06) * 0.9;
      d[i] = v * power;
    }
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  // Air eats the highs over distance.
  lp.frequency.value = near ? 5200 : Math.max(260, 1800 - distance * 0.9);
  const g = ctx.createGain();
  g.gain.value = near ? 0.9 : Math.max(0.25, 0.9 - distance / 2500);
  src.connect(lp).connect(g).connect(ctx.destination);
  src.start(when);
}

/** Render a list of strikes [{t, distance, power}] to a 16-bit stereo WAV (base64). */
export async function renderThunderWav(strikes, seconds, sr = 48000) {
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * sr), sr);
  // Light rain bed so the silence between claps isn't dead.
  const rain = ctx.createBuffer(2, ctx.length, sr);
  for (let ch = 0; ch < 2; ch++) { const d = rain.getChannelData(ch); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * 0.035; }
  const rs = ctx.createBufferSource(); rs.buffer = rain;
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1800;
  rs.connect(hp).connect(ctx.destination); rs.start(0);
  for (const s of strikes) thunder(ctx, s.t + s.distance / 343, s.distance, s.power ?? 1);
  const out = await ctx.startRendering();
  return wavBase64(out);
}

function wavBase64(abuf) {
  const n = abuf.length, ch = abuf.numberOfChannels;
  const bytes = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const wr = (o, s) => { for (let i = 0; i < s.length; i++) bytes.setUint8(o + i, s.charCodeAt(i)); };
  wr(0, 'RIFF'); bytes.setUint32(4, 36 + n * ch * 2, true); wr(8, 'WAVE'); wr(12, 'fmt ');
  bytes.setUint32(16, 16, true); bytes.setUint16(20, 1, true); bytes.setUint16(22, ch, true);
  bytes.setUint32(24, abuf.sampleRate, true); bytes.setUint32(28, abuf.sampleRate * ch * 2, true);
  bytes.setUint16(32, ch * 2, true); bytes.setUint16(34, 16, true); wr(36, 'data'); bytes.setUint32(40, n * ch * 2, true);
  const chans = [...Array(ch)].map((_, c) => abuf.getChannelData(c));
  let peak = 0;
  for (const c of chans) for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(c[i]));
  const norm = peak > 0.95 ? 0.95 / peak : 1;
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { bytes.setInt16(o, Math.max(-1, Math.min(1, chans[c][i] * norm)) * 32767, true); o += 2; }
  let bin = '';
  const u8 = new Uint8Array(bytes.buffer);
  for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Play your own thunder recording instead of the generated one (same distance filtering). */
function playSample(ctx, when, distance, power, buffer) {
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

/** Load a thunder file (wav/mp3/ogg) for use with thunder(..., sample). */
export async function loadThunder(ctx, url) {
  const res = await fetch(url);
  return ctx.decodeAudioData(await res.arrayBuffer());
}
