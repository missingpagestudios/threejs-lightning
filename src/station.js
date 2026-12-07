// Test station: a short night street in the rain, plus a grid floor.
// Every lightning version (each model's raw try, and ours) is loaded into
// this same scene so the comparison is fair. Capture mode (?capture=1)
// replaces the clock and Math.random so every frame is repeatable.
import * as THREE from 'three';

export const params = new URLSearchParams(location.search);
export const CAPTURE = params.has('capture');

// ---------- deterministic clock + random (capture mode) ----------
let virtualMs = 0;
if (CAPTURE) {
  let seed = Number(params.get('seed') ?? 7) >>> 0;
  Math.random = () => {
    seed = (seed + 0x6D2B79F5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  performance.now = () => virtualMs;
  const start = Date.now();
  Date.now = () => start + virtualMs;
}

export function createStation({ grid = params.get('grid') !== '0' } = {}) {
  const W = Number(params.get('w') ?? innerWidth);
  const H = Number(params.get('h') ?? innerHeight);
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: CAPTURE });
  renderer.setPixelRatio(CAPTURE ? 1 : Math.min(devicePixelRatio, 2));
  renderer.setSize(W, H, !CAPTURE);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  document.body.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const sky = new THREE.Color(0x05070d);
  scene.background = sky;
  scene.fog = new THREE.FogExp2(0x070a12, 0.012);

  const camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 600);
  // Camera presets: street (locked, wide), close (low, near the strike point),
  // hero (slow push-in down the street). ?cam=...
  const CAMS = {
    street: { from: [0, 4.5, 30], to: [0, 13, -40] },
    close: { from: [7, 5, 7], to: [2, 0.8, -6] },
    hero: { from: [-1.5, 2.2, 34], to: [0.5, 12, -40], push: [-0.5, 2.6, 18] },
  };
  const cam = CAMS[params.get('cam') ?? 'street'] ?? CAMS.street;
  camera.position.set(...cam.from);
  camera.lookAt(...cam.to);

  // Dim moonlight + city glow so the street reads before any flash.
  const hemi = new THREE.HemisphereLight(0x3a4a78, 0x0a0a10, 0.35);
  scene.add(hemi);
  const moon = new THREE.DirectionalLight(0x8090c0, 0.25);
  moon.position.set(-30, 60, 20);
  scene.add(moon);

  // ---------- ground: wet asphalt street + sidewalks ----------
  const road = new THREE.Mesh(
    new THREE.PlaneGeometry(18, 220),
    new THREE.MeshStandardMaterial({ color: 0x0c0d10, roughness: 0.18, metalness: 0.0 }),
  );
  road.rotation.x = -Math.PI / 2;
  road.position.z = -60;
  road.name = 'road';
  scene.add(road);

  const lineMat = new THREE.MeshStandardMaterial({ color: 0x8a7a40, roughness: 0.4, emissive: 0x1a1505 });
  for (let z = 20; z > -170; z -= 8) {
    const dash = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 3.5), lineMat);
    dash.rotation.x = -Math.PI / 2;
    dash.position.set(0, 0.01, z);
    scene.add(dash);
  }

  const walkMat = new THREE.MeshStandardMaterial({ color: 0x1a1b20, roughness: 0.35 });
  for (const s of [-1, 1]) {
    const walk = new THREE.Mesh(new THREE.BoxGeometry(5, 0.2, 220), walkMat);
    walk.position.set(s * 11.5, 0.1, -60);
    scene.add(walk);
  }

  // Grid floor out past the street (the "test station" look).
  if (grid) {
    const g = new THREE.GridHelper(400, 200, 0x24406a, 0x142236);
    g.position.y = -0.02;
    g.material.transparent = true;
    g.material.opacity = 0.55;
    scene.add(g);
  }

  // ---------- buildings with lit windows ----------
  const winTex = windowTexture();
  const buildings = new THREE.Group();
  buildings.name = 'buildings';
  let rnd = mulberry(11);
  for (const s of [-1, 1]) {
    let z = 18;
    while (z > -160) {
      const depth = 8 + rnd() * 10;
      const width = 8 + rnd() * 6;
      const height = 10 + rnd() * 38;
      const tex = winTex.clone();
      tex.needsUpdate = true;
      tex.repeat.set(Math.max(1, Math.round(depth / 6)), Math.max(1, Math.round(height / 7)));
      tex.offset.set(rnd(), rnd());
      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color().setHSL(0.6 + rnd() * 0.08, 0.12, 0.10 + rnd() * 0.06),
        roughness: 0.75,
        metalness: 0.1,
        emissive: 0xffffff,
        emissiveMap: tex,
        emissiveIntensity: 0.9,
      });
      const b = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), mat);
      b.position.set(s * (14.5 + width / 2 + rnd() * 2), height / 2, z - depth / 2);
      buildings.add(b);
      z -= depth + 1 + rnd() * 3;
    }
  }
  scene.add(buildings);

  // A few street lamps for warm pools on the wet road.
  const lampMat = new THREE.MeshStandardMaterial({ color: 0x222228, roughness: 0.6 });
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffc070 });
  for (let i = 0; i < 4; i++) {
    for (const s of [-1, 1]) {
      const z = 10 - i * 26 - (s > 0 ? 13 : 0);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 6, 6), lampMat);
      pole.position.set(s * 9.6, 3, z);
      scene.add(pole);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), bulbMat);
      bulb.position.set(s * 9.0, 6, z);
      scene.add(bulb);
      const l = new THREE.PointLight(0xffa850, 50, 20, 1.6);
      l.position.copy(bulb.position);
      scene.add(l);
    }
  }

  // ---------- cloud ceiling (dark, gets lit by flashes if a version wants) ----------
  const clouds = new THREE.Mesh(
    new THREE.PlaneGeometry(900, 900),
    new THREE.MeshStandardMaterial({ color: 0x0b0d14, roughness: 1, side: THREE.DoubleSide, fog: false }),
  );
  clouds.rotation.x = Math.PI / 2;
  clouds.position.y = 120;
  clouds.name = 'clouds';
  scene.add(clouds);

  // ---------- rain: line streaks around the camera ----------
  const rain = makeRain();
  scene.add(rain.mesh);

  // The point on the road where strikes land in our version.
  const strikePoint = new THREE.Vector3(2.5, 0, -6);

  return { cam, THREE, renderer, scene, camera, hemi, moon, road, buildings, clouds, rain, strikePoint, W, H };
}

/** Runs the frame loop. In capture mode the loop is driven by window.__step. */
export function run(station, update) {
  const { renderer, scene, camera } = station;
  const render = station.render ?? (() => renderer.render(scene, camera));
  let t = 0;
  const cam = station.cam;
  const pushSecs = Number(params.get('push') ?? 30);
  const frame = (dt) => {
    t += dt;
    if (cam.push) {
      // ease the camera along from -> push over pushSecs, keeping any shake offset
      const k = Math.min(1, t / pushSecs), e = k * k * (3 - 2 * k);
      const prev = Math.min(1, (t - dt) / pushSecs), pe = prev * prev * (3 - 2 * prev);
      for (let i = 0; i < 3; i++) camera.position.setComponent(i, camera.position.getComponent(i) + (cam.push[i] - cam.from[i]) * (e - pe));
      camera.lookAt(...cam.to);
    }
    station.rain.update(dt, camera);
    update?.(dt, t);
    render();
  };
  if (CAPTURE) {
    const DT = 1 / 60;
    window.__step = (n = 1) => {
      for (let i = 0; i < n; i++) { virtualMs += DT * 1000; frame(DT); }
      return t;
    };
    window.__ready = true;
  } else {
    let last = performance.now();
    renderer.setAnimationLoop(() => {
      const now = performance.now();
      frame(Math.min(0.05, (now - last) / 1000));
      last = now;
    });
  }
}

function makeRain() {
  const N = 6000;
  const pos = new Float32Array(N * 6);
  const seeds = [];
  const r = mulberry(5);
  for (let i = 0; i < N; i++) seeds.push([r() * 80 - 40, r() * 40, r() * 80 - 60, 18 + r() * 6]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.LineBasicMaterial({ color: 0x8ea4c8, transparent: true, opacity: 0.28 });
  const mesh = new THREE.LineSegments(geo, mat);
  mesh.frustumCulled = false;
  mesh.name = 'rain';
  let time = 0;
  return {
    mesh, material: mat,
    update(dt, camera) {
      time += dt;
      for (let i = 0; i < N; i++) {
        const [x, y0, z, v] = seeds[i];
        const y = ((y0 - time * v) % 40 + 40) % 40;
        const o = i * 6;
        pos[o] = x + camera.position.x; pos[o + 1] = y; pos[o + 2] = z + camera.position.z;
        pos[o + 3] = x + camera.position.x - 0.05; pos[o + 4] = y + 0.55; pos[o + 5] = z + camera.position.z;
      }
      geo.attributes.position.needsUpdate = true;
    },
  };
}

function windowTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, 128, 128);
  const r = mulberry(3);
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      if (r() < 0.38) {
        const warm = r() < 0.7;
        const k = 0.35 + r() * 0.65;
        g.fillStyle = warm ? `rgba(255,${170 + r() * 40 | 0},${90 + r() * 30 | 0},${k})` : `rgba(140,190,255,${k})`;
        g.fillRect(x * 32 + 7, y * 32 + 8, 18, 15);
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function mulberry(a) {
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
