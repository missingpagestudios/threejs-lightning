// Layer 4: sparks and the contact glow.
// Hundreds of sparks thrown up and out, pulled down by gravity, bouncing on
// the road, cooling from white to orange to red. Drawn as short streaks along
// their velocity so they read as fast. A hot glow sits on the contact point.
import * as THREE from 'three';

const MAX = 900;

export function createImpact({ scene }) {
  const pos = new Float32Array(MAX * 6);
  const col = new Float32Array(MAX * 6);
  const P = new Float32Array(MAX * 3), V = new Float32Array(MAX * 3), L = new Float32Array(MAX), L0 = new Float32Array(MAX);
  let alive = 0;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const sparks = new THREE.LineSegments(geo, mat);
  sparks.frustumCulled = false;
  sparks.renderOrder = 12;
  scene.add(sparks);

  // Contact glow: a camera-facing soft sprite.
  const glowTex = softTexture();
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xc8d6ff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }));
  glow.scale.set(5, 5, 1);
  glow.material.opacity = 0;
  glow.renderOrder = 11;
  scene.add(glow);

  // A warm light from the sparks themselves.
  const sparkLight = new THREE.PointLight(0xff9a40, 0, 18, 2);
  scene.add(sparkLight);

  const ramp = (h, out, i) => {
    // white -> yellow -> orange -> dull red
    const r = Math.min(1, h * 3 + 0.4), g = Math.min(1, h * 1.6), b = Math.max(0, h * 2 - 1);
    const k = 0.4 + h * 5;
    out[i] = r * k; out[i + 1] = g * k; out[i + 2] = b * k;
  };

  return {
    burst(at, rnd, count = 650) {
      glow.position.copy(at).setY(0.6);
      sparkLight.position.copy(at).setY(1.2);
      for (let n = 0; n < count && alive < MAX; n++) {
        const i = alive++;
        const a = rnd() * Math.PI * 2;
        const up = 0.15 + rnd() * 0.85;
        const sp = 3 + Math.pow(rnd(), 1.6) * 16;
        P[i * 3] = at.x + (rnd() - 0.5) * 0.6; P[i * 3 + 1] = 0.1 + rnd() * 0.4; P[i * 3 + 2] = at.z + (rnd() - 0.5) * 0.6;
        V[i * 3] = Math.cos(a) * sp * (1 - up * 0.6); V[i * 3 + 1] = up * sp; V[i * 3 + 2] = Math.sin(a) * sp * (1 - up * 0.6);
        L0[i] = L[i] = 0.35 + rnd() * 1.3;
      }
    },
    update(dt, contactGlow) {
      glow.material.opacity = Math.min(0.5, contactGlow * 0.35);
      glow.material.color.setRGB(0.75 + contactGlow, 0.82 + contactGlow, 1 + contactGlow);
      let heat = 0;
      for (let i = 0; i < alive; i++) {
        L[i] -= dt;
        if (L[i] <= 0) {
          // swap-remove
          alive--;
          for (let k = 0; k < 3; k++) { P[i * 3 + k] = P[alive * 3 + k]; V[i * 3 + k] = V[alive * 3 + k]; }
          L[i] = L[alive]; L0[i] = L0[alive];
          i--;
          continue;
        }
        V[i * 3 + 1] -= 9.8 * dt;
        V[i * 3] *= 1 - 0.6 * dt; V[i * 3 + 2] *= 1 - 0.6 * dt;
        P[i * 3] += V[i * 3] * dt; P[i * 3 + 1] += V[i * 3 + 1] * dt; P[i * 3 + 2] += V[i * 3 + 2] * dt;
        if (P[i * 3 + 1] < 0.02 && V[i * 3 + 1] < 0) { P[i * 3 + 1] = 0.02; V[i * 3 + 1] *= -0.32; V[i * 3] *= 0.6; V[i * 3 + 2] *= 0.6; }
        const h = L[i] / L0[i];
        heat += h;
        const o = i * 6;
        const s = 0.035; // streak length = distance travelled in 35 ms
        pos[o] = P[i * 3]; pos[o + 1] = P[i * 3 + 1]; pos[o + 2] = P[i * 3 + 2];
        pos[o + 3] = P[i * 3] - V[i * 3] * s; pos[o + 4] = P[i * 3 + 1] - V[i * 3 + 1] * s; pos[o + 5] = P[i * 3 + 2] - V[i * 3 + 2] * s;
        ramp(h, col, o); ramp(h * 0.6, col, o + 3);
      }
      geo.setDrawRange(0, alive * 2);
      geo.attributes.position.needsUpdate = true;
      geo.attributes.color.needsUpdate = true;
      sparkLight.intensity = Math.min(1, heat / 300) * 45 + contactGlow * 20;
    },
  };
}

export function softTexture(size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.15, 'rgba(255,255,255,0.6)');
  gr.addColorStop(0.45, 'rgba(255,255,255,0.12)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(c);
}
