// lightning.js — procedural branching lightning for a three.js (r185) night street.
// Stepped leader -> return stroke with re-strikes -> afterglow, plus scene flash lighting,
// cloud illumination, wet-road reflection, impact sparks and HDR bloom.

import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export function createLightning({ THREE, scene, camera, renderer, strikePoint }) {
  const rand = Math.random;
  const rr = (a, b) => a + (b - a) * rand();
  const groundY = strikePoint.y;
  const BOLT_HEIGHT = 120;

  const group = new THREE.Group();
  group.name = 'lightning';
  scene.add(group);

  // ---------------------------------------------------------------- bolt ribbon mesh
  const MAXP = 6000;
  const aPos = new Float32Array(MAXP * 2 * 3);
  const aPrev = new Float32Array(MAXP * 2 * 3);
  const aNext = new Float32Array(MAXP * 2 * 3);
  const aSide = new Float32Array(MAXP * 2);
  const aPar = new Float32Array(MAXP * 2 * 4); // along, halfWidth, intensity, isMain
  const aIdx = new Uint16Array(MAXP * 6);
  for (let i = 0; i < MAXP; i++) { aSide[i * 2] = -1; aSide[i * 2 + 1] = 1; }

  const boltGeo = new THREE.BufferGeometry();
  const attrPos = new THREE.BufferAttribute(aPos, 3);
  const attrPrev = new THREE.BufferAttribute(aPrev, 3);
  const attrNext = new THREE.BufferAttribute(aNext, 3);
  const attrPar = new THREE.BufferAttribute(aPar, 4);
  const attrIdx = new THREE.BufferAttribute(aIdx, 1);
  for (const a of [attrPos, attrPrev, attrNext, attrPar, attrIdx]) a.setUsage(THREE.DynamicDrawUsage);
  boltGeo.setAttribute('position', attrPos);
  boltGeo.setAttribute('aPrev', attrPrev);
  boltGeo.setAttribute('aNext', attrNext);
  boltGeo.setAttribute('aSide', new THREE.BufferAttribute(aSide, 1));
  boltGeo.setAttribute('aPar', attrPar);
  boltGeo.setIndex(attrIdx);
  boltGeo.setDrawRange(0, 0);

  const boltMat = new THREE.ShaderMaterial({
    uniforms: {
      uPxScale: { value: 2 / 1080 },
      uLeader: { value: 0 },
      uTip: { value: 0 },
      uMainI: { value: 0 },
      uBranchI: { value: 0 },
      uSeed: { value: 0 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aPrev;
      attribute vec3 aNext;
      attribute float aSide;
      attribute vec4 aPar;
      uniform float uPxScale;
      varying float vU;
      varying vec4 vPar;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec3 pv = (modelViewMatrix * vec4(aPrev, 1.0)).xyz;
        vec3 nv = (modelViewMatrix * vec4(aNext, 1.0)).xyz;
        vec3 tng = nv - pv;
        vec3 nrm = cross(tng, mv.xyz);
        float l = length(nrm);
        nrm = l > 1e-6 ? nrm / l : vec3(1.0, 0.0, 0.0);
        float px = max(-mv.z, 0.0) * uPxScale / projectionMatrix[1][1];
        float w = max(aPar.y, px * mix(2.5, 5.5, aPar.w));
        mv.xyz += nrm * aSide * w;
        vU = aSide;
        vPar = aPar;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform float uLeader;
      uniform float uTip;
      uniform float uMainI;
      uniform float uBranchI;
      uniform float uSeed;
      uniform float uTime;
      varying float vU;
      varying vec4 vPar;
      void main() {
        float along = vPar.x;
        float reveal = 1.0 - smoothstep(uLeader - 0.004, uLeader, along);
        if (reveal <= 0.0) discard;
        float I = mix(uBranchI, uMainI, vPar.w) * vPar.z;
        float tip = exp(-max(uLeader - along, 0.0) * 55.0) * uTip * mix(0.6, 1.0, vPar.w);
        float Ic = clamp(I + tip, 0.0, 1.0);
        // beading / flicker while the channel is dim
        float bead = 0.72 + 0.28 * sin(along * 430.0 + uSeed * 17.0 + uTime * 70.0)
                          * sin(along * 97.0 - uTime * 23.0 + uSeed);
        float k = (I + tip) * mix(bead, 1.0, Ic);
        k *= mix(0.35, 1.0, smoothstep(0.0, 0.08, along)); // melts into the cloud base
        float a = abs(vU);
        float cw = mix(0.07, 0.2, Ic);
        float core = 1.0 - smoothstep(cw * 0.35, cw, a);
        float glow = pow(1.0 - a, 3.0);
        vec3 haloCol = mix(vec3(0.55, 0.38, 1.0), vec3(0.4, 0.52, 1.0), Ic);
        vec3 col = vec3(1.0, 0.97, 1.0) * core * 7.0 + haloCol * glow * (0.5 + 1.6 * Ic);
        gl_FragColor = vec4(col * k * reveal, 1.0);
      }
    `,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    fog: false,
  });
  const boltMesh = new THREE.Mesh(boltGeo, boltMat);
  boltMesh.frustumCulled = false;
  boltMesh.visible = false;
  boltMesh.renderOrder = 10;
  group.add(boltMesh);

  // ---------------------------------------------------------------- bolt generation
  let pc = 0; // point count
  let ic = 0; // index count
  const _seg = new THREE.Vector3();
  const _r = new THREE.Vector3();
  const _t = new THREE.Vector3();
  const topPoint = new THREE.Vector3();

  function fractal(a, b, levels, rough, minY) {
    let pts = [a.clone(), b.clone()];
    for (let l = 0; l < levels; l++) {
      const out = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const p = pts[i], q = pts[i + 1];
        _seg.subVectors(q, p);
        const len = _seg.length();
        if (len > 1e-5) _seg.multiplyScalar(1 / len);
        _r.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1);
        _r.addScaledVector(_seg, -_r.dot(_seg));
        const mid = new THREE.Vector3().addVectors(p, q).multiplyScalar(0.5);
        mid.addScaledVector(_r, len * rough);
        if (mid.y < minY) mid.y = minY;
        out.push(mid, q);
      }
      pts = out;
    }
    return pts;
  }

  function alongsFor(pts, a0, refLen) {
    const al = new Array(pts.length);
    let d = 0;
    al[0] = a0;
    for (let i = 1; i < pts.length; i++) {
      d += pts[i].distanceTo(pts[i - 1]);
      al[i] = a0 + d / refLen;
    }
    return al;
  }

  function addStrip(pts, al, w0, w1, i0, i1, main) {
    const n = pts.length;
    if (n < 2 || pc + n > MAXP) return;
    const base = pc;
    for (let k = 0; k < n; k++) {
      const p = pts[k];
      const a = k > 0 ? pts[k - 1] : null;
      const b = k < n - 1 ? pts[k + 1] : null;
      const ax = a ? a.x : 2 * p.x - b.x, ay = a ? a.y : 2 * p.y - b.y, az = a ? a.z : 2 * p.z - b.z;
      const bx = b ? b.x : 2 * p.x - a.x, by = b ? b.y : 2 * p.y - a.y, bz = b ? b.z : 2 * p.z - a.z;
      const f = k / (n - 1);
      const w = w0 + (w1 - w0) * f;
      const inten = i0 + (i1 - i0) * f;
      for (let s = 0; s < 2; s++) {
        const v = pc * 2 + s;
        const v3 = v * 3, v4 = v * 4;
        aPos[v3] = p.x; aPos[v3 + 1] = p.y; aPos[v3 + 2] = p.z;
        aPrev[v3] = ax; aPrev[v3 + 1] = ay; aPrev[v3 + 2] = az;
        aNext[v3] = bx; aNext[v3 + 1] = by; aNext[v3 + 2] = bz;
        aPar[v4] = al[k]; aPar[v4 + 1] = w; aPar[v4 + 2] = inten; aPar[v4 + 3] = main;
      }
      pc++;
    }
    for (let k = 0; k < n - 1; k++) {
      const a = (base + k) * 2;
      aIdx[ic++] = a; aIdx[ic++] = a + 1; aIdx[ic++] = a + 2;
      aIdx[ic++] = a + 1; aIdx[ic++] = a + 3; aIdx[ic++] = a + 2;
    }
  }

  function branchesFrom(pts, al, depth, w, inten, count, refLen) {
    const n = pts.length;
    for (let c = 0; c < count; c++) {
      const i = Math.floor(n * (0.05 + 0.85 * rand()));
      const p = pts[i];
      _t.subVectors(pts[Math.min(i + 2, n - 1)], pts[Math.max(i - 2, 0)]);
      if (_t.lengthSq() < 1e-8) continue;
      _t.normalize();
      _r.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1);
      _r.addScaledVector(_t, -_r.dot(_t));
      if (_r.lengthSq() < 1e-6) continue;
      _r.normalize();
      const ang = rr(0.3, 1.0);
      const dir = new THREE.Vector3()
        .addScaledVector(_t, Math.cos(ang))
        .addScaledVector(_r, Math.sin(ang));
      if (dir.y > -0.15) { dir.y = -0.15; }
      dir.normalize();
      const h = p.y - groundY - 2.5;
      if (h < 4) continue;
      const maxL = h / -dir.y;
      const want = depth === 0 ? 12 + rand() * rand() * 60 : 5 + rand() * 18;
      const L = Math.min(maxL, want);
      const end = new THREE.Vector3().copy(p).addScaledVector(dir, L);
      const bp = fractal(p, end, depth === 0 ? 5 : 4, 0.25, groundY + 1.2);
      const ba = alongsFor(bp, al[i], refLen);
      addStrip(bp, ba, w, w * 0.3, inten, 0.02, 0);
      if (depth < 2) {
        const sub = depth === 0 ? Math.floor(rand() * 4) : Math.floor(rand() * 2);
        branchesFrom(bp, ba, depth + 1, w * 0.6, inten * 0.6, sub, refLen);
      }
    }
  }

  function buildBolt() {
    pc = 0; ic = 0;
    const ang = rand() * Math.PI * 2;
    const lat = rr(6, 30);
    topPoint.set(
      strikePoint.x + Math.cos(ang) * lat,
      groundY + BOLT_HEIGHT,
      strikePoint.z + Math.sin(ang) * lat
    );
    const main = fractal(topPoint, strikePoint, 8, 0.19, groundY + 0.4);
    main[main.length - 1].copy(strikePoint);
    let len = 0;
    for (let i = 1; i < main.length; i++) len += main[i].distanceTo(main[i - 1]);
    const al = alongsFor(main, 0, len);
    addStrip(main, al, 1.35, 1.35, 1, 1, 1);
    branchesFrom(main, al, 0, 0.8, 0.6, 9 + Math.floor(rand() * 7), len);
    attrPos.needsUpdate = true;
    attrPrev.needsUpdate = true;
    attrNext.needsUpdate = true;
    attrPar.needsUpdate = true;
    attrIdx.needsUpdate = true;
    boltGeo.setDrawRange(0, ic);
  }

  // ---------------------------------------------------------------- cloud illumination
  const NOISE_GLSL = /* glsl */ `
    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float vnoise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i), b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0)), d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    float fbm(vec2 p) {
      float s = 0.0, a = 0.5;
      for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 17.7; a *= 0.5; }
      return s;
    }
  `;
  const BILLBOARD_VS = /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;

  const cloudMat = new THREE.ShaderMaterial({
    uniforms: { uI: { value: 0 }, uSeed: { value: 0 } },
    vertexShader: BILLBOARD_VS,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform float uI;
      uniform float uSeed;
      varying vec2 vUv;
      ${NOISE_GLSL}
      void main() {
        vec2 q = (vUv - 0.5) * 2.0;
        float r = length(q);
        float n = fbm(vUv * vec2(6.0, 3.5) + uSeed);
        float n2 = fbm(vUv * vec2(14.0, 8.0) - uSeed * 1.7);
        float body = smoothstep(0.3, 0.85, n * 0.7 + n2 * 0.3 + (1.0 - r) * 0.3);
        float fall = exp(-r * r * 3.2) * smoothstep(1.0, 0.55, r);
        vec3 col = vec3(0.5, 0.58, 1.0) * fall * (0.22 + 1.25 * body);
        col += vec3(0.9, 0.9, 1.0) * exp(-r * r * 45.0) * 1.6;
        gl_FragColor = vec4(col * uI, 1.0);
      }
    `,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: false,
  });
  const cloud = new THREE.Mesh(new THREE.PlaneGeometry(460, 210), cloudMat);
  cloud.frustumCulled = false;
  cloud.visible = false;
  cloud.renderOrder = 8;
  group.add(cloud);

  // ---------------------------------------------------------------- impact flare
  const flareMat = new THREE.ShaderMaterial({
    uniforms: { uI: { value: 0 } },
    vertexShader: BILLBOARD_VS,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform float uI;
      varying vec2 vUv;
      void main() {
        vec2 q = (vUv - 0.5) * 2.0;
        float r = length(q);
        float g = exp(-r * r * 16.0) * 2.5 + exp(-r * r * 4.0) * 0.35;
        float streak = exp(-abs(q.y) * 38.0) * exp(-abs(q.x) * 3.0) * 1.2;
        float edge = smoothstep(1.0, 0.7, r);
        vec3 col = vec3(0.75, 0.82, 1.0) * (g + streak) * edge;
        gl_FragColor = vec4(col * uI, 1.0);
      }
    `,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: false,
  });
  const flare = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), flareMat);
  flare.position.copy(strikePoint).y += 1.4;
  flare.frustumCulled = false;
  flare.visible = false;
  flare.renderOrder = 11;
  group.add(flare);

  // ---------------------------------------------------------------- wet road glow / reflection
  const groundMat = new THREE.ShaderMaterial({
    uniforms: {
      uCenter: { value: strikePoint.clone() },
      uDir: { value: new THREE.Vector2(0, 1) },
      uCamDist: { value: 30 },
      uFlash: { value: 0 },
      uRing: { value: 0 },
      uRingI: { value: 0 },
      uHeat: { value: 0 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vW;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uCenter;
      uniform vec2 uDir;
      uniform float uCamDist;
      uniform float uFlash;
      uniform float uRing;
      uniform float uRingI;
      uniform float uHeat;
      uniform float uTime;
      varying vec3 vW;
      ${NOISE_GLSL}
      void main() {
        vec2 p = vW.xz - uCenter.xz;
        float d = length(p);
        float edge = smoothstep(60.0, 42.0, max(abs(p.x), abs(p.y)));
        float wet = 0.45 + 0.55 * smoothstep(0.3, 0.7, fbm(vW.xz * 0.35));
        float ripple = 0.85 + 0.15 * vnoise(vW.xz * 9.0 + uTime * 3.0);

        // pool of light around the impact
        float glow = exp(-d * 0.2) * 0.45 + exp(-d * 1.3) * 2.2;

        // mirror streak of the channel on the wet asphalt, stretching toward the viewer
        float al = dot(p, uDir);
        float ac = dot(p, vec2(-uDir.y, uDir.x));
        float sw = 0.28 + 0.035 * max(al, 0.0);
        float streak = exp(-(ac * ac) / (sw * sw));
        streak *= smoothstep(-0.5, 1.5, al) * smoothstep(uCamDist, uCamDist * 0.55, al);
        streak *= (0.35 + 0.9 / (1.0 + al * 0.08)) * wet * ripple;
        float wide = exp(-(ac * ac) / (sw * sw * 30.0)) * smoothstep(0.0, 4.0, al)
                   * exp(-al * 0.05) * 0.12 * wet;

        vec3 col = vec3(0.55, 0.65, 1.0) * (glow * 0.8 + streak * 1.3 + wide) * uFlash;

        // expanding splash / shock ring
        float rw = 0.25 + 0.08 * uRing;
        float ring = exp(-pow((d - uRing) / rw, 2.0)) * uRingI;
        col += vec3(0.6, 0.7, 1.0) * ring * (0.5 + 0.5 * vnoise(vW.xz * 5.0));

        // residual scorch glow
        float heat = exp(-d * 2.4) * uHeat * (0.6 + 0.4 * vnoise(vW.xz * 7.0 + uTime * 2.0));
        col += vec3(1.0, 0.45, 0.12) * heat * 2.5 + vec3(1.0, 0.85, 0.6) * exp(-d * 7.0) * uHeat * 3.0;

        gl_FragColor = vec4(col * edge, 1.0);
      }
    `,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    fog: false,
  });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.copy(strikePoint).y += 0.04;
  ground.frustumCulled = false;
  ground.visible = false;
  ground.renderOrder = 9;
  group.add(ground);

  // ---------------------------------------------------------------- sparks
  const NS = 220;
  const sPos = new Float32Array(NS * 3);
  const sCol = new Float32Array(NS * 3);
  const sVel = new Float32Array(NS * 3);
  const sLife = new Float32Array(NS);
  const sMax = new Float32Array(NS);
  for (let i = 0; i < NS; i++) {
    sPos[i * 3] = strikePoint.x; sPos[i * 3 + 1] = groundY - 50; sPos[i * 3 + 2] = strikePoint.z;
  }
  const sparkGeo = new THREE.BufferGeometry();
  const sPosAttr = new THREE.BufferAttribute(sPos, 3).setUsage(THREE.DynamicDrawUsage);
  const sColAttr = new THREE.BufferAttribute(sCol, 3).setUsage(THREE.DynamicDrawUsage);
  sparkGeo.setAttribute('position', sPosAttr);
  sparkGeo.setAttribute('color', sColAttr);
  const sparkMat = new THREE.PointsMaterial({
    size: 0.13,
    sizeAttenuation: true,
    vertexColors: true,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    fog: false,
  });
  const sparks = new THREE.Points(sparkGeo, sparkMat);
  sparks.frustumCulled = false;
  sparks.visible = false;
  sparks.renderOrder = 12;
  group.add(sparks);
  let sparksAlive = false;

  function spawnSparks() {
    for (let i = 0; i < NS; i++) {
      const a = rand() * Math.PI * 2;
      const up = Math.pow(rand(), 0.6);
      const sp = rr(3, 17) * (0.4 + 0.6 * rand());
      const hz = Math.sqrt(Math.max(0, 1 - up * up));
      sPos[i * 3] = strikePoint.x + Math.cos(a) * 0.15;
      sPos[i * 3 + 1] = groundY + 0.08;
      sPos[i * 3 + 2] = strikePoint.z + Math.sin(a) * 0.15;
      sVel[i * 3] = Math.cos(a) * hz * sp;
      sVel[i * 3 + 1] = up * sp * 0.9 + 1.5;
      sVel[i * 3 + 2] = Math.sin(a) * hz * sp;
      sMax[i] = sLife[i] = rr(0.35, 1.25);
    }
    sparksAlive = true;
    sparks.visible = true;
  }

  function updateSparks(dt) {
    if (!sparksAlive) return;
    let any = false;
    for (let i = 0; i < NS; i++) {
      const j = i * 3;
      if (sLife[i] <= 0) { sCol[j] = sCol[j + 1] = sCol[j + 2] = 0; continue; }
      sLife[i] -= dt;
      any = true;
      sVel[j + 1] -= 21 * dt;
      const drag = Math.exp(-0.9 * dt);
      sVel[j] *= drag; sVel[j + 2] *= drag;
      sPos[j] += sVel[j] * dt;
      sPos[j + 1] += sVel[j + 1] * dt;
      sPos[j + 2] += sVel[j + 2] * dt;
      if (sPos[j + 1] < groundY + 0.03) {
        sPos[j + 1] = groundY + 0.03;
        sVel[j + 1] *= -0.35;
        sVel[j] *= 0.55; sVel[j + 2] *= 0.55;
      }
      const f = Math.max(0, sLife[i] / sMax[i]);
      const k = Math.pow(f, 1.4) * 5.0;
      // white-hot -> orange as they cool
      sCol[j] = k;
      sCol[j + 1] = k * (0.35 + 0.6 * f);
      sCol[j + 2] = k * (0.08 + 0.85 * f * f);
    }
    sPosAttr.needsUpdate = true;
    sColAttr.needsUpdate = true;
    if (!any) { sparksAlive = false; sparks.visible = false; }
  }

  // ---------------------------------------------------------------- lights (always present, intensity 0 when idle)
  const dirLight = new THREE.DirectionalLight(0xbcd0ff, 0);
  dirLight.position.copy(strikePoint).add(new THREE.Vector3(20, BOLT_HEIGHT, 20));
  dirLight.target.position.copy(strikePoint);
  if (renderer.shadowMap && renderer.shadowMap.enabled) {
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(2048, 2048);
    const sc = dirLight.shadow.camera;
    sc.left = -70; sc.right = 70; sc.top = 70; sc.bottom = -70;
    sc.near = 1; sc.far = 400;
    sc.updateProjectionMatrix();
    dirLight.shadow.bias = -0.0004;
    dirLight.shadow.normalBias = 0.35;
    dirLight.shadow.autoUpdate = false;
    dirLight.shadow.needsUpdate = true;
  }
  const hemi = new THREE.HemisphereLight(0xa9bcff, 0x2a3048, 0);
  const lowLight = new THREE.PointLight(0xcfdcff, 0, 0, 2);
  lowLight.position.copy(strikePoint).y += 3.5;
  const midLight = new THREE.PointLight(0xb8c8ff, 0, 0, 2);
  midLight.position.copy(strikePoint).y += 32;
  group.add(dirLight, dirLight.target, hemi, lowLight, midLight);

  // ---------------------------------------------------------------- sky / fog flash
  const bg0 = scene.background && scene.background.isColor ? scene.background.clone() : null;
  const fog0 = scene.fog && scene.fog.color ? scene.fog.color.clone() : null;
  let envDirty = false;
  function applyEnv(F) {
    if (F < 0.002 && !envDirty) return;
    const f = Math.min(F, 1.1);
    if (bg0) {
      scene.background.setRGB(bg0.r + 0.085 * f, bg0.g + 0.11 * f, bg0.b + 0.2 * f);
    }
    if (fog0) {
      scene.fog.color.setRGB(fog0.r + 0.11 * f, fog0.g + 0.14 * f, fog0.b + 0.24 * f);
    }
    envDirty = F >= 0.002;
  }

  // ---------------------------------------------------------------- post-processing (HDR bloom)
  let composer = null;
  let bloom = null;
  const _size = new THREE.Vector2();
  let cw = -1, ch = -1, cpr = -1;
  try {
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    composer = new EffectComposer(renderer, rt);
    composer.addPass(new RenderPass(scene, camera));
    bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.55, 0.92);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
  } catch (e) {
    composer = null;
  }

  // ---------------------------------------------------------------- strike state machine
  let clock = 0;
  let active = false;
  let nextAt = 0.35;
  let strike = null;
  let flash = 0;
  let heat = 0;
  let ringR = 0, ringI = 0;
  let shake = 0;
  const _camPos = new THREE.Vector3();
  const _camQuat = new THREE.Quaternion();
  const _v = new THREE.Vector3();

  function startStrike(t) {
    buildBolt();
    const pulses = [{ t: 0, a: 1.0, tau: rr(0.04, 0.065) }];
    const n = 1 + Math.floor(rand() * 4);
    let pt = 0;
    for (let i = 0; i < n; i++) {
      pt += rr(0.05, 0.13);
      pulses.push({ t: pt, a: rr(0.35, 0.9), tau: rr(0.025, 0.055) });
    }
    strike = {
      t0: t,
      tL: rr(0.13, 0.2),
      pulses,
      dur: pt + 0.65,
      hit: false,
      steps: 22 + Math.floor(rand() * 12),
    };
    active = true;
    boltMat.uniforms.uSeed.value = rand() * 100;
    cloudMat.uniforms.uSeed.value = rand() * 50;

    // cloud sheet sits just behind the top of the channel, facing the camera
    camera.getWorldPosition(_camPos);
    _v.subVectors(topPoint, _camPos).setY(0);
    if (_v.lengthSq() > 1e-6) _v.normalize(); else _v.set(0, 0, -1);
    cloud.position.copy(topPoint).addScaledVector(_v, 6);
    cloud.position.y += 12;

    dirLight.position.set(
      strikePoint.x + (topPoint.x - strikePoint.x) * 2.5,
      groundY + BOLT_HEIGHT,
      strikePoint.z + (topPoint.z - strikePoint.z) * 2.5
    );
    if (dirLight.castShadow) dirLight.shadow.needsUpdate = true;
    midLight.position.set(
      strikePoint.x + (topPoint.x - strikePoint.x) * 0.25,
      groundY + 32,
      strikePoint.z + (topPoint.z - strikePoint.z) * 0.25
    );

    boltMesh.visible = true;
    cloud.visible = true;
    flare.visible = true;
    ground.visible = true;
  }

  function update(dt, t) {
    if (!(dt >= 0)) dt = 0.016;
    dt = Math.min(dt, 0.1);
    clock = typeof t === 'number' && isFinite(t) ? t : clock + dt;
    const now = clock;

    if (!active && now >= nextAt) startStrike(now);

    let mainI = 0, branchI = 0, tip = 0, leader = 0, F = 0, cloudI = 0;

    if (active) {
      const s = strike;
      const tau = now - s.t0;
      if (tau < s.tL) {
        // stepped leader crawling down, branches feeling their way
        const p = Math.pow(Math.max(tau / s.tL, 0), 1.15);
        leader = Math.min(1, (Math.floor(p * s.steps) + 1) / s.steps);
        const fl = 0.07 + 0.07 * rand();
        mainI = fl; branchI = fl * 1.3;
        tip = 0.9 + 0.5 * rand();
        F = 0.012 + 0.02 * rand();
        cloudI = 0.1 + 0.12 * rand();
      } else {
        const tr = tau - s.tL;
        leader = 10;
        let pulse = 0;
        for (let i = 0; i < s.pulses.length; i++) {
          const pu = s.pulses[i];
          if (tr >= pu.t) pulse += pu.a * Math.exp(-(tr - pu.t) / pu.tau);
        }
        const cont = 0.14 * Math.exp(-tr / 0.28);
        mainI = Math.min(pulse, 1.3) + cont;
        branchI = 0.9 * Math.exp(-tr / 0.045) + 0.1 * pulse + cont * 0.3;
        F = Math.min(pulse, 1.3) + cont * 0.5;
        cloudI = F * 1.1 + cont;
        if (!s.hit) {
          s.hit = true;
          spawnSparks();
          heat = 1;
          ringR = 0.2; ringI = 0.7;
          shake = 1;
        }
        if (tr > s.dur) {
          active = false;
          boltMesh.visible = false;
          cloud.visible = false;
          flare.visible = false;
          mainI = branchI = F = cloudI = 0;
          nextAt = now + rr(2.6, 5.2);
        }
      }
    }
    flash = F;

    // slow decays
    heat *= Math.exp(-dt * 1.6);
    if (heat < 0.003) heat = 0;
    if (ringI > 0) {
      ringR += dt * 26;
      ringI *= Math.exp(-dt * 5.5);
      if (ringI < 0.004) ringI = 0;
    }
    shake *= Math.exp(-dt * 4.5);
    if (shake < 0.003) shake = 0;

    // bolt uniforms
    renderer.getDrawingBufferSize(_size);
    const bu = boltMat.uniforms;
    bu.uPxScale.value = 2 / Math.max(1, _size.y);
    bu.uLeader.value = leader;
    bu.uTip.value = tip;
    bu.uMainI.value = mainI;
    bu.uBranchI.value = branchI;
    bu.uTime.value = now;

    // billboards
    camera.getWorldPosition(_camPos);
    camera.getWorldQuaternion(_camQuat);
    cloud.quaternion.copy(_camQuat);
    flare.quaternion.copy(_camQuat);
    cloudMat.uniforms.uI.value = cloudI;
    flareMat.uniforms.uI.value = F * 1.2 + tip * leader * leader * 0.05;

    // ground
    const gu = groundMat.uniforms;
    _v.subVectors(_camPos, strikePoint);
    const cd = Math.hypot(_v.x, _v.z);
    if (cd > 1e-4) gu.uDir.value.set(_v.x / cd, _v.z / cd);
    gu.uCamDist.value = Math.max(cd, 4);
    gu.uFlash.value = F;
    gu.uRing.value = ringR;
    gu.uRingI.value = ringI;
    gu.uHeat.value = heat;
    gu.uTime.value = now;
    if (!active && heat === 0 && ringI === 0) ground.visible = false;

    // lights
    dirLight.intensity = 6.0 * F;
    hemi.intensity = 1.5 * F;
    lowLight.intensity = 1300 * F + 60 * heat * heat;
    lowLight.color.setRGB(0.81 + 0.19 * (F > 0.02 ? 0 : 1), 0.86 - 0.3 * (F > 0.02 ? 0 : 1), 1.0 - 0.7 * (F > 0.02 ? 0 : 1));
    midLight.intensity = 14000 * F;

    applyEnv(F);
    updateSparks(dt);

    if (bloom) bloom.strength = 0.5 + 0.3 * Math.min(F, 1);
  }

  function render() {
    renderer.getSize(_size);
    const pr = renderer.getPixelRatio();
    if (_size.x > 0 && _size.y > 0 && (_size.x !== cw || _size.y !== ch || pr !== cpr)) {
      cw = _size.x; ch = _size.y; cpr = pr;
      composer.setPixelRatio(pr);
      composer.setSize(cw, ch);
    }
    // thunder rumble: nudge the camera only for the duration of this draw
    let ox = 0, oy = 0, oz = 0;
    if (shake > 0) {
      const a = 0.07 * shake;
      ox = Math.sin(clock * 71.0) * a;
      oy = Math.sin(clock * 89.0 + 1.3) * a;
      oz = Math.sin(clock * 53.0 + 2.1) * a * 0.5;
      camera.position.x += ox; camera.position.y += oy; camera.position.z += oz;
      camera.updateMatrixWorld(true);
    }
    composer.render();
    if (shake > 0) {
      camera.position.x -= ox; camera.position.y -= oy; camera.position.z -= oz;
      camera.updateMatrixWorld(true);
    }
  }

  const api = { update };
  if (composer) api.render = render;
  return api;
}
