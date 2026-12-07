// Layer 5: the road cracks.
// Every strike splits the asphalt: a branching crack drawn into a texture,
// glowing white-hot and cooling through orange to a dark scorch over a few
// seconds, chunks of road thrown up, and steam rising off the wet road.
import * as THREE from 'three';
import { softTexture } from './impact.js';

/** R = sharp crack lines, G = blurred heat halo, B = scorch blotch. */
function crackTexture(rnd, size = 512) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const lines = document.createElement('canvas');
  lines.width = lines.height = size;
  const lg = lines.getContext('2d');
  lg.strokeStyle = '#fff';
  lg.lineCap = 'round';
  const walk = (x, y, ang, width, len, depth) => {
    lg.beginPath();
    lg.moveTo(x, y);
    for (let s = 0; s < len; s++) {
      ang += (rnd() - 0.5) * 0.9;
      x += Math.cos(ang) * 6; y += Math.sin(ang) * 6;
      lg.lineWidth = Math.max(0.8, width * (1 - s / len));
      lg.lineTo(x, y);
      lg.stroke();
      lg.beginPath();
      lg.moveTo(x, y);
      if (depth < 3 && rnd() < 0.09) walk(x, y, ang + (rnd() < 0.5 ? -1 : 1) * (0.5 + rnd() * 0.7), width * 0.6, len * (0.35 + rnd() * 0.3), depth + 1);
    }
  };
  const arms = 6 + Math.floor(rnd() * 4);
  for (let i = 0; i < arms; i++) walk(size / 2, size / 2, (i / arms) * Math.PI * 2 + rnd() * 0.5, 7 + rnd() * 4, 22 + rnd() * 18, 0);

  // Compose channels.
  const out = g.createImageData(size, size);
  const sharp = lg.getImageData(0, 0, size, size).data;
  const blurC = document.createElement('canvas');
  blurC.width = blurC.height = size;
  const bg = blurC.getContext('2d');
  bg.filter = 'blur(10px)';
  bg.drawImage(lines, 0, 0);
  bg.filter = 'blur(3px)';
  bg.drawImage(lines, 0, 0);
  const blur = bg.getImageData(0, 0, size, size).data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const dx = x / size - 0.5, dy = y / size - 0.5;
      const r = Math.sqrt(dx * dx + dy * dy) * 2;
      const n = Math.sin(x * 0.07 + rnd() * 0.2) * Math.cos(y * 0.06) * 0.15;
      out.data[i] = sharp[i + 3];
      out.data[i + 1] = Math.min(255, blur[i + 3] * 2.2);
      out.data[i + 2] = Math.max(0, Math.min(255, (1 - r * 1.25 + n) * 255));
      out.data[i + 3] = 255;
    }
  }
  g.putImageData(out, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

const crackFrag = /* glsl */`
  uniform sampler2D uMap;
  uniform float uHeat;    // 1 at the strike, cools to 0
  uniform float uFade;    // 1 while the scar shows, fades the whole thing out
  uniform float uPass;    // 0 = scorch (darken), 1 = glow (additive)
  varying vec2 vUv;
  vec3 ramp(float h) {
    vec3 a = vec3(0.35, 0.02, 0.0), b = vec3(1.0, 0.35, 0.05), c = vec3(1.0, 0.85, 0.5), d = vec3(1.0);
    return h < 0.33 ? mix(a, b, h / 0.33) : h < 0.66 ? mix(b, c, (h - 0.33) / 0.33) : mix(c, d, (h - 0.66) / 0.34);
  }
  void main() {
    vec4 m = texture2D(uMap, vUv);
    if (uPass < 0.5) {
      float dark = max(m.b * 0.75, m.r) * uFade;
      gl_FragColor = vec4(0.0, 0.0, 0.0, dark);
    } else {
      float h = uHeat;
      float lines = m.r * (h * 9.0 + 0.0);
      float halo = m.g * h * h * 2.5;
      vec3 col = ramp(clamp(h * 1.05, 0.0, 1.0)) * (lines + halo) * uFade;
      gl_FragColor = vec4(col, 1.0);
    }
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createCrack({ scene }) {
  const scars = [];
  const debrisN = 60;
  const chunk = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(0.07, 0),
    new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.9, emissive: 0xff5a10, emissiveIntensity: 0 }),
    debrisN,
  );
  chunk.frustumCulled = false;
  chunk.count = 0;
  scene.add(chunk);
  const D = [];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3();

  // Steam: soft sprites drifting up off the hot crack.
  const steamTex = softTexture(64);
  const steam = [];
  const steamMat = new THREE.SpriteMaterial({ map: steamTex, color: 0x9aa4b8, transparent: true, depthWrite: false, opacity: 0 });

  return {
    strike(at, rnd) {
      const map = crackTexture(rnd);
      const mk = (pass) => new THREE.ShaderMaterial({
        vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
        fragmentShader: crackFrag,
        uniforms: { uMap: { value: map }, uHeat: { value: 1 }, uFade: { value: 1 }, uPass: { value: pass } },
        transparent: true, depthWrite: false,
        blending: pass ? THREE.AdditiveBlending : THREE.NormalBlending,
        polygonOffset: true, polygonOffsetFactor: -2 - pass, polygonOffsetUnits: -2 - pass,
      });
      const size = 8 + rnd() * 2;
      const geo = new THREE.PlaneGeometry(size, size);
      const scorch = new THREE.Mesh(geo, mk(0));
      const glowM = new THREE.Mesh(geo, mk(1));
      for (const m of [scorch, glowM]) {
        m.rotation.set(-Math.PI / 2, 0, rnd() * Math.PI * 2);
        m.position.set(at.x, 0.015, at.z);
        m.renderOrder = 3;
        scene.add(m);
      }
      scars.push({ scorch, glow: glowM, age: 0, map, geo });

      // Chunks of road.
      D.length = 0;
      for (let i = 0; i < debrisN; i++) {
        const a = rnd() * Math.PI * 2, sp = 2 + rnd() * 6, up = 3 + rnd() * 7;
        D.push({ p: new THREE.Vector3(at.x + Math.cos(a) * 0.5, 0.1, at.z + Math.sin(a) * 0.5), v: new THREE.Vector3(Math.cos(a) * sp, up, Math.sin(a) * sp), r: new THREE.Vector3(rnd() * 6, rnd() * 6, rnd() * 6), sc: 0.6 + rnd() * 1.6, rest: false });
      }
      chunk.count = debrisN;
      chunk.userData.age = 0;

      // Steam puffs.
      for (let i = 0; i < 40; i++) {
        const sp = new THREE.Sprite(steamMat.clone());
        sp.position.set(at.x + (rnd() - 0.5) * 5, 0.2, at.z + (rnd() - 0.5) * 5);
        sp.userData = { age: -rnd() * 0.8, life: 2.5 + rnd() * 2, vy: 0.6 + rnd() * 0.8, vx: (rnd() - 0.5) * 0.4 + 0.3, s0: 0.8 + rnd() };
        sp.renderOrder = 4;
        scene.add(sp);
        steam.push(sp);
      }
    },
    update(dt, flash) {
      for (let i = scars.length - 1; i >= 0; i--) {
        const sc = scars[i];
        sc.age += dt;
        const heat = Math.exp(-sc.age / 1.6);
        const fade = sc.age < 7 ? 1 : Math.max(0, 1 - (sc.age - 7) / 2);
        for (const m of [sc.scorch, sc.glow]) { m.material.uniforms.uHeat.value = heat; m.material.uniforms.uFade.value = fade; }
        if (fade <= 0) {
          scene.remove(sc.scorch, sc.glow);
          sc.scorch.material.dispose(); sc.glow.material.dispose(); sc.map.dispose(); sc.geo.dispose();
          scars.splice(i, 1);
        }
      }
      if (chunk.count) {
        chunk.userData.age += dt;
        const age = chunk.userData.age;
        chunk.material.emissiveIntensity = 3 * Math.exp(-age / 0.2);
        D.forEach((d, i) => {
          if (!d.rest) {
            d.v.y -= 9.8 * dt;
            d.p.addScaledVector(d.v, dt);
            if (d.p.y < 0.05) { d.p.y = 0.05; d.v.y *= -0.25; d.v.x *= 0.5; d.v.z *= 0.5; if (Math.abs(d.v.y) < 0.5) d.rest = true; }
            d.r.multiplyScalar(d.rest ? 0 : 1);
          }
          e.set(d.r.x * age, d.r.y * age, d.r.z * age);
          q.setFromEuler(e);
          s.setScalar(d.sc);
          m4.compose(d.p, q, s);
          chunk.setMatrixAt(i, m4);
        });
        chunk.instanceMatrix.needsUpdate = true;
        if (age > 9) chunk.count = 0;
      }
      for (let i = steam.length - 1; i >= 0; i--) {
        const sp = steam[i], u = sp.userData;
        u.age += dt;
        if (u.age < 0) continue;
        const k = u.age / u.life;
        sp.position.y += u.vy * dt;
        sp.position.x += u.vx * dt;
        const sz = u.s0 + k * 3.5;
        sp.scale.set(sz, sz, 1);
        sp.material.opacity = Math.sin(Math.min(1, k) * Math.PI) * 0.045;
        sp.material.color.setRGB(0.5 + flash, 0.53 + flash, 0.6 + flash);
        if (k >= 1) { scene.remove(sp); sp.material.dispose(); steam.splice(i, 1); }
      }
    },
  };
}
