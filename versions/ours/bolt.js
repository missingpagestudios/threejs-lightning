// Layer 1: the bolt.
// A fractal channel (midpoint displacement) with forked branches, drawn as a
// camera-facing ribbon with a white-hot core and a soft blue glow. Each strike
// plays like a real one: a dim stepped leader feels its way down, the return
// stroke lights the whole channel, then 2-4 restrikes flicker down the main
// channel only, and the branches fade first.
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);

/** Points from a to b, displaced at each halving by a share of the span. */
export function channel(a, b, rnd, levels = 7, rough = 0.32) {
  let pts = [a.clone(), b.clone()];
  const tmp = new THREE.Vector3();
  const perpA = new THREE.Vector3();
  const perpB = new THREE.Vector3();
  for (let l = 0; l < levels; l++) {
    const next = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i], q = pts[i + 1];
      const seg = tmp.subVectors(q, p);
      const len = seg.length();
      seg.normalize();
      perpA.crossVectors(seg, Math.abs(seg.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : UP).normalize();
      perpB.crossVectors(seg, perpA).normalize();
      const ang = rnd() * Math.PI * 2;
      // Gaussian-ish offset: most kinks small, a few big ones (that's what reads as "real").
      const g = (rnd() + rnd() + rnd() - 1.5) / 1.5;
      const off = len * rough * g;
      const m = p.clone().lerp(q, 0.5)
        .addScaledVector(perpA, Math.cos(ang) * off)
        .addScaledVector(perpB, Math.sin(ang) * off);
      next.push(m, q);
    }
    pts = next;
  }
  return pts;
}

/**
 * Build one bolt: main channel + branches + sub-branches.
 * Returns polylines with per-point width, intensity and "arrive" time (when
 * the leader reaches that point), plus the main channel length.
 */
export function buildBolt(top, ground, rnd, opts = {}) {
  const leaderSpeed = opts.leaderSpeed ?? 900; // m/s, so a ~110 m channel takes ~0.12 s
  const lines = [];
  const main = channel(top, ground, rnd, 8, 0.34);
  const mainLine = addLine(lines, main, 0, 1.0, 1.0, 0, leaderSpeed, false);
  mainLine.widths = mainLine.widths.map((w, i, a) => w * (1.25 - 0.4 * (i / (a.length - 1))));

  const spawn = (parent, kind, maxCount, prob) => {
    let count = 0;
    for (let i = 4; i < parent.pts.length - 6 && count < maxCount; i++) {
      const along = i / parent.pts.length;
      if (along > (kind === 1 ? 0.8 : 0.7) || rnd() > prob) continue;
      const p = parent.pts[i];
      const dir = new THREE.Vector3().subVectors(parent.pts[i + 1], parent.pts[i - 1]).normalize();
      // Fork off sideways and keep heading down.
      // Mostly sideways across the view so forks read on screen (not hidden end-on).
      const side = new THREE.Vector3(rnd() < 0.5 ? -1 : 1, 0, (rnd() - 0.5) * 0.5).normalize();
      const ang = THREE.MathUtils.lerp(0.35, 0.9, rnd());
      const bdir = dir.clone().multiplyScalar(Math.cos(ang)).addScaledVector(side, Math.sin(ang)).normalize();
      if (bdir.y > -0.15) bdir.y = -0.15 - rnd() * 0.3;
      bdir.normalize();
      const remain = p.y - ground.y;
      const len = remain * THREE.MathUtils.lerp(0.18, kind === 1 ? 0.55 : 0.3, rnd());
      const end = p.clone().addScaledVector(bdir, len);
      const pts = channel(p, end, rnd, kind === 1 ? 6 : 5, 0.34);
      const w = kind === 1 ? THREE.MathUtils.lerp(0.55, 0.75, rnd()) : 0.4;
      const inten = kind === 1 ? THREE.MathUtils.lerp(0.7, 0.95, rnd()) : 0.5;
      const line = addLine(lines, pts, kind, w, inten, parent.arrive[i], leaderSpeed * 0.8, true);
      count++;
      if (kind === 1) spawn(line, 2, 3, 0.1);
    }
  };
  spawn(mainLine, 1, 7, 0.06);
  return { lines, contact: mainLine.arrive[mainLine.arrive.length - 1], top, ground };
}

function addLine(lines, pts, kind, width, intensity, t0, speed, taper) {
  const arrive = [t0];
  for (let i = 1; i < pts.length; i++) arrive.push(arrive[i - 1] + pts[i].distanceTo(pts[i - 1]) / speed);
  const n = pts.length;
  const widths = pts.map((_, i) => width * (taper ? Math.pow(1 - i / (n - 1), 0.7) * 0.9 + 0.1 : 1));
  const intens = pts.map((_, i) => intensity * (taper ? 1 - 0.75 * (i / (n - 1)) : 1));
  const line = { pts, kind, widths, intens, arrive };
  lines.push(line);
  return line;
}

const vert = /* glsl */`
  attribute vec3 prevPos;
  attribute vec3 nextPos;
  attribute float side;
  attribute float width;
  attribute float inten;
  attribute float arrive;
  attribute float kind;
  uniform float uCoreWidth;   // metres at width 1
  uniform float uGlowWidth;   // metres at width 1
  uniform float uMinPx;       // never thinner than this many pixels (survives video compression)
  uniform float uPxScale;     // 2*tan(fov/2)/screenHeight
  uniform float uMirror;      // 1 for the wet-road reflection copy
  varying float vU;
  varying float vI;
  varying float vArrive;
  varying float vKind;
  varying float vCore;
  varying float vY;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vec4 wPrev = modelMatrix * vec4(prevPos, 1.0);
    vec4 wNext = modelMatrix * vec4(nextPos, 1.0);
    vY = wp.y;
    vec4 vp = viewMatrix * wp;
    vec3 dir = normalize((viewMatrix * wNext).xyz - (viewMatrix * wPrev).xyz);
    vec3 toCam = normalize(-vp.xyz);
    vec3 n = normalize(cross(dir, toCam));
    float px = -vp.z * uPxScale;              // metres per pixel at this depth
    float core = max(uCoreWidth * width, uMinPx * px);
    float glow = max(uGlowWidth * width * (1.0 + uMirror * 0.8), core * 4.0);
    vCore = core / glow;
    vp.xyz += n * side * glow * 0.5;
    vU = side;
    vI = inten;
    vArrive = arrive;
    vKind = kind;
    gl_Position = projectionMatrix * vp;
  }
`;

const frag = /* glsl */`
  uniform float uLeader;      // how far the leader has got (s along arrive)
  uniform float uMain;        // main channel brightness now
  uniform float uBranch;      // branch brightness now
  uniform float uLeaderGlow;  // brightness of the leader before contact
  uniform float uMirror;
  uniform vec3 uGlowColor;
  varying float vU;
  varying float vI;
  varying float vArrive;
  varying float vKind;
  varying float vCore;
  varying float vY;
  void main() {
    if (vArrive > uLeader) discard;
    float d = abs(vU);
    float core = 1.0 - smoothstep(vCore * 0.35, vCore, d);
    float glow = exp(-d * d * 9.0) * 0.55 + exp(-d * 3.5) * 0.18;
    float b = vKind < 0.5 ? uMain : uBranch;
    // Bright tip on the leader while it is still feeling its way down.
    float tip = smoothstep(0.012, 0.0, uLeader - vArrive) * 2.5;
    float lum = vI * (b + uLeaderGlow * (0.25 + tip));
    vec3 col = mix(uGlowColor, vec3(1.0), core) * (core * 6.0 + glow) * lum;
    if (uMirror > 0.5) col *= 0.3 * exp(vY * 0.05);   // reflection: dimmer, fades with depth
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** Ribbon mesh for one bolt. */
export function boltMesh(bolt, camera, renderer, { mirror = false, coreWidth = 0.42, glowWidth = 3.4 } = {}) {
  const P = [], PR = [], NX = [], S = [], W = [], I = [], A = [], K = [], idx = [];
  let base = 0;
  for (const line of bolt.lines) {
    const n = line.pts.length;
    for (let i = 0; i < n; i++) {
      const p = line.pts[i];
      const pr = line.pts[Math.max(0, i - 1)];
      const nx = line.pts[Math.min(n - 1, i + 1)];
      for (const s of [-1, 1]) {
        P.push(p.x, p.y, p.z); PR.push(pr.x, pr.y, pr.z); NX.push(nx.x, nx.y, nx.z);
        S.push(s); W.push(line.widths[i]); I.push(line.intens[i]); A.push(line.arrive[i]); K.push(line.kind);
      }
      if (i < n - 1) {
        const a = base + i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    base += n * 2;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('prevPos', new THREE.Float32BufferAttribute(PR, 3));
  g.setAttribute('nextPos', new THREE.Float32BufferAttribute(NX, 3));
  g.setAttribute('side', new THREE.Float32BufferAttribute(S, 1));
  g.setAttribute('width', new THREE.Float32BufferAttribute(W, 1));
  g.setAttribute('inten', new THREE.Float32BufferAttribute(I, 1));
  g.setAttribute('arrive', new THREE.Float32BufferAttribute(A, 1));
  g.setAttribute('kind', new THREE.Float32BufferAttribute(K, 1));
  g.setIndex(idx);
  const size = renderer.getSize(new THREE.Vector2());
  const mat = new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    uniforms: {
      uCoreWidth: { value: coreWidth },
      uGlowWidth: { value: glowWidth },
      uMinPx: { value: 3.0 },
      uPxScale: { value: 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / size.y },
      uMirror: { value: mirror ? 1 : 0 },
      uLeader: { value: 0 },
      uMain: { value: 0 },
      uBranch: { value: 0 },
      uLeaderGlow: { value: 0 },
      uGlowColor: { value: new THREE.Color(0.55, 0.68, 1.0) },
    },
    transparent: true,
    // MAX blending, not additive: where the ribbon overlaps itself at sharp
    // kinks, additive would stack into bright cross-bars ("ladder" artefacts).
    blending: THREE.CustomBlending,
    blendEquation: THREE.MaxEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  if (mirror) mat.depthFunc = THREE.GreaterDepth; // only where the wet road is in front of it
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  if (mirror) mesh.scale.y = -1;
  return mesh;
}

/**
 * Stroke timeline for one strike: returns { main(t), branch(t), leader(t), flash(t), done }
 * with t in seconds since the leader started. flash() is smoothed so the
 * whole-screen light never strobes (stays under 3 big flashes a second).
 */
export function strokeTimeline(contact, rnd, power = 1) {
  const strokes = [{ at: contact, amp: 1.0 * power, tau: 0.07 }];
  const n = 2 + Math.floor(rnd() * 3);
  let at = contact;
  for (let i = 0; i < n; i++) {
    at += 0.045 + rnd() * 0.09;
    strokes.push({ at, amp: (0.45 + rnd() * 0.45) * power, tau: 0.04 + rnd() * 0.04 });
  }
  const end = at + 0.6;
  const env = (t, slow) => {
    let v = 0;
    for (const s of strokes) {
      if (t < s.at) continue;
      const k = (t - s.at) / (s.tau * slow);
      v = Math.max(v, s.amp * Math.exp(-k));
    }
    return v;
  };
  return {
    contact,
    strokes,
    end,
    leader: (t) => (t < contact ? t : 1e9),
    leaderGlow: (t) => (t < contact ? 0.35 * power : 0),
    // Main channel: each stroke, plus a dull afterglow that hangs on.
    main: (t) => env(t, 1) * 1.6 + (t > contact ? 0.08 * power * Math.exp(-(t - contact) / 0.35) : 0),
    // Branches only carry the first return stroke.
    branch: (t) => (t < contact ? 0 : Math.max(1.3 * power * Math.exp(-(t - contact) / 0.12), env(t, 1.3) * 0.9)),
    flash: (t) => Math.min(1.0, env(t, 3.2)),
    done: (t) => t > end,
  };
}
