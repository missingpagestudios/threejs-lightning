// Lightning effect for a three.js (r185) night street scene.
// Fractal bolt with branches, stepped leader + return strokes, scene flash lighting,
// cloud glow, impact sparks/embers, bloom + exposure flash post-processing.
import * as THREE_NS from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const NOISE_GLSL = /* glsl */`
  float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p){
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float fbm(vec2 p){
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++){ v += a * noise(p); p = p * 2.03 + 1.7; a *= 0.5; }
    return v;
  }
`;

export function createLightning({ THREE, scene, camera, renderer, strikePoint }) {
  THREE = THREE || THREE_NS;

  const sp = strikePoint.clone();
  const camDist = Math.max(camera.position.distanceTo(sp), 1);
  const H = THREE.MathUtils.clamp(camDist * 1.8, 40, 600); // bolt height
  const U = H / 100;                                         // scene unit scale
  const groundY = sp.y;
  const topY = sp.y + H;

  const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
  const srand = () => (Math.random() + Math.random() + Math.random()) / 1.5 - 1; // ~[-1,1], centered

  // ---------------------------------------------------------------- bolt
  const boltMat = new THREE.ShaderMaterial({
    uniforms: {
      uIntensity: { value: 0 },
      uReveal: { value: 0 },
      uLeader: { value: 0 },
      uBranch: { value: 1 },
      uPixel: { value: 0.001 },
      uCore: { value: new THREE.Color(1.0, 0.96, 1.0) },
      uGlow: { value: new THREE.Color(0.42, 0.52, 1.0) },
    },
    vertexShader: /* glsl */`
      attribute vec3 aTangent;
      attribute float aSide;
      attribute float aWidth;
      attribute float aGlow;
      attribute float aT;
      attribute float aKind;
      uniform float uPixel;
      varying float vSide;
      varying float vGlow;
      varying float vT;
      varying float vKind;
      void main(){
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec3 mt = (modelViewMatrix * vec4(position + aTangent, 1.0)).xyz - mv.xyz;
        vec3 sd = cross(mt, mv.xyz);
        float l = length(sd);
        sd = l > 1e-8 ? sd / l : vec3(1.0, 0.0, 0.0);
        float minW = uPixel * max(-mv.z, 0.0) * 3.0;
        float w = max(aWidth, minW);
        mv.xyz += sd * aSide * w;
        vSide = aSide;
        vGlow = aGlow * mix(aWidth / w, 1.0, 0.55);
        vT = aT;
        vKind = aKind;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */`
      uniform float uIntensity;
      uniform float uReveal;
      uniform float uLeader;
      uniform float uBranch;
      uniform vec3 uCore;
      uniform vec3 uGlow;
      varying float vSide;
      varying float vGlow;
      varying float vT;
      varying float vKind;
      void main(){
        float d = abs(vSide);
        float revealed = step(vT, uReveal);
        float tip = exp(-max(uReveal - vT, 0.0) * 30.0) * revealed * uLeader;
        float k = mix(1.0, uBranch, vKind);
        float topFade = smoothstep(0.0, 0.07, vT);
        float core = smoothstep(0.24, 0.0, d);
        float glow = exp(-d * d * 6.0);
        float a = (uIntensity * k + tip * 0.8) * vGlow * revealed * topFade;
        vec3 col = uCore * core * 7.0 + uGlow * glow * 1.4;
        gl_FragColor = vec4(col * a, 1.0);
      }
    `,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

  const boltMesh = new THREE.Mesh(new THREE.BufferGeometry(), boltMat);
  boltMesh.frustumCulled = false;
  boltMesh.renderOrder = 10;
  boltMesh.visible = false;
  scene.add(boltMesh);

  const _d = new THREE.Vector3(), _r = new THREE.Vector3();
  function fractalPath(a, b, levels, roughness) {
    let pts = [a.clone(), b.clone()];
    let disp = a.distanceTo(b) * roughness;
    for (let l = 0; l < levels; l++) {
      const np = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[i], p1 = pts[i + 1];
        const m = p0.clone().lerp(p1, 0.5 + rand(-0.12, 0.12));
        _d.subVectors(p1, p0).normalize();
        _r.set(rand(-1, 1), rand(-1, 1) * 0.5, rand(-1, 1));
        _r.addScaledVector(_d, -_r.dot(_d));
        if (_r.lengthSq() < 1e-8) _r.set(1, 0, 0);
        _r.normalize();
        m.addScaledVector(_r, srand() * disp);
        if (m.y < groundY) m.y = groundY;
        np.push(m, p1);
      }
      pts = np;
      disp *= 0.56;
    }
    return pts;
  }

  let boltStart = new THREE.Vector3();

  function buildBolt() {
    const paths = [];
    const baseW = H * 0.011;
    boltStart = new THREE.Vector3(sp.x + rand(-0.32, 0.32) * H, topY, sp.z + rand(-0.32, 0.32) * H);
    const trunk = fractalPath(boltStart, sp, 8, 0.15);
    // short straight-ish final attachment to the ground
    paths.push({ pts: trunk, width: baseW, glow: 1, kind: 0, taper: 0.1, gtaper: 0.0 });

    function spawnBranch(parent, i, len, glow, depth) {
      const o = parent[i];
      const along = _d.subVectors(parent[Math.min(i + 1, parent.length - 1)], o).normalize().clone();
      const hor = new THREE.Vector3(rand(-1, 1), 0, rand(-1, 1)).normalize();
      const dir = along.multiplyScalar(0.6).addScaledVector(hor, rand(0.5, 1.1));
      dir.y -= rand(0.15, 0.6);
      dir.normalize();
      const end = o.clone().addScaledVector(dir, len);
      const minY = groundY + H * rand(0.04, 0.12);
      if (end.y < minY) end.y = minY;
      const pts = fractalPath(o, end, depth === 1 ? 6 : 5, 0.22);
      paths.push({
        pts,
        width: baseW * (depth === 1 ? 0.55 : 0.35),
        glow, kind: 1, taper: 0.85, gtaper: 0.75,
      });
      if (depth < 3) {
        const n = Math.floor(rand(0, depth === 1 ? 3.2 : 2.2));
        for (let k = 0; k < n; k++) {
          const j = Math.floor(rand(0.1, 0.7) * (pts.length - 1));
          spawnBranch(pts, j, len * rand(0.3, 0.6), glow * 0.65, depth + 1);
        }
      }
    }

    const nb = 4 + Math.floor(Math.random() * 6);
    for (let k = 0; k < nb; k++) {
      const f = rand(0.03, 0.8);
      const i = Math.floor(f * (trunk.length - 1));
      spawnBranch(trunk, i, H * rand(0.1, 0.32) * (1 - f * 0.5), rand(0.4, 0.7), 1);
    }

    // build ribbon buffers
    let P = 0;
    for (const p of paths) P += p.pts.length;
    const V = P * 2;
    const pos = new Float32Array(V * 3), tan = new Float32Array(V * 3);
    const side = new Float32Array(V), width = new Float32Array(V), glow = new Float32Array(V);
    const tt = new Float32Array(V), kind = new Float32Array(V);
    const index = [];
    let v = 0;
    for (const p of paths) {
      const n = p.pts.length;
      const base = v;
      for (let i = 0; i < n; i++) {
        const q = p.pts[i];
        const prev = p.pts[Math.max(i - 1, 0)], next = p.pts[Math.min(i + 1, n - 1)];
        const s = i / (n - 1);
        const w = p.width * (1 - p.taper * s) * rand(0.85, 1.15);
        const g = p.glow * (1 - p.gtaper * s);
        const t = THREE.MathUtils.clamp((topY - q.y) / H, 0, 1);
        for (const sd of [-1, 1]) {
          pos[v * 3] = q.x; pos[v * 3 + 1] = q.y; pos[v * 3 + 2] = q.z;
          tan[v * 3] = next.x - prev.x; tan[v * 3 + 1] = next.y - prev.y; tan[v * 3 + 2] = next.z - prev.z;
          side[v] = sd; width[v] = w; glow[v] = g; tt[v] = t; kind[v] = p.kind;
          v++;
        }
        if (i < n - 1) {
          const a = base + i * 2;
          index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aTangent', new THREE.BufferAttribute(tan, 3));
    geo.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
    geo.setAttribute('aWidth', new THREE.BufferAttribute(width, 1));
    geo.setAttribute('aGlow', new THREE.BufferAttribute(glow, 1));
    geo.setAttribute('aT', new THREE.BufferAttribute(tt, 1));
    geo.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
    geo.setIndex(index);
    boltMesh.geometry.dispose();
    boltMesh.geometry = geo;
  }

  // ---------------------------------------------------------------- cloud glow
  function makeSkyGlow() {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uFlash: { value: 0 },
        uSeed: { value: 0 },
        uColor: { value: new THREE.Color(0.55, 0.6, 1.0) },
      },
      vertexShader: /* glsl */`
        varying vec2 vUv;
        void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */`
        uniform float uFlash; uniform float uSeed; uniform vec3 uColor;
        varying vec2 vUv;
        ${NOISE_GLSL}
        void main(){
          vec2 p = vUv - 0.5;
          float r = length(p) * 2.0;
          float n = fbm(vUv * 3.5 + uSeed);
          float n2 = fbm(vUv * 8.0 - uSeed * 1.37);
          float m = smoothstep(1.0, 0.0, r);
          m *= m;
          float a = m * (0.25 + 1.6 * n * n2) + exp(-r * r * 14.0) * 0.8;
          gl_FragColor = vec4(uColor * a * uFlash, 1.0);
        }
      `,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    mesh.visible = false;
    scene.add(mesh);
    return mesh;
  }
  const skyGlow = makeSkyGlow();
  const sheetGlow = makeSkyGlow();

  // ---------------------------------------------------------------- ground impact glow
  const groundMat = new THREE.ShaderMaterial({
    uniforms: { uFlash: { value: 0 }, uEmber: { value: 0 } },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */`
      uniform float uFlash; uniform float uEmber;
      varying vec2 vUv;
      void main(){
        float r = length(vUv - 0.5) * 2.0;
        vec3 c = vec3(0.75, 0.82, 1.0) * (exp(-r * r * 9.0) * 2.0 + exp(-r * r * 80.0) * 6.0) * uFlash
               + vec3(1.0, 0.42, 0.12) * exp(-r * r * 60.0) * uEmber * 2.5;
        gl_FragColor = vec4(c, 1.0);
      }
    `,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    toneMapped: false,
  });
  const groundGlow = new THREE.Mesh(new THREE.PlaneGeometry(H * 0.3, H * 0.3), groundMat);
  groundGlow.rotation.x = -Math.PI / 2;
  groundGlow.position.copy(sp).add(new THREE.Vector3(0, 0.02 * U, 0));
  groundGlow.renderOrder = 6;
  scene.add(groundGlow);

  // ---------------------------------------------------------------- sparks (streaks)
  const SPARKS = 400;
  const sPos = new Float32Array(SPARKS * 3), sVel = new Float32Array(SPARKS * 3);
  const sLife = new Float32Array(SPARKS), sMax = new Float32Array(SPARKS);
  const lPos = new Float32Array(SPARKS * 6), lLife = new Float32Array(SPARKS * 2);
  const sparkGeo = new THREE.BufferGeometry();
  const lPosAttr = new THREE.BufferAttribute(lPos, 3).setUsage(THREE.DynamicDrawUsage);
  const lLifeAttr = new THREE.BufferAttribute(lLife, 1).setUsage(THREE.DynamicDrawUsage);
  sparkGeo.setAttribute('position', lPosAttr);
  sparkGeo.setAttribute('aLife', lLifeAttr);
  const sparkMat = new THREE.ShaderMaterial({
    vertexShader: /* glsl */`
      attribute float aLife; varying float vLife;
      void main(){ vLife = aLife; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */`
      varying float vLife;
      void main(){
        if (vLife <= 0.0) discard;
        vec3 col = mix(vec3(1.0, 0.3, 0.06), vec3(1.0, 0.92, 0.75), vLife * vLife);
        gl_FragColor = vec4(col * vLife * 6.0, 1.0);
      }
    `,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  const sparks = new THREE.LineSegments(sparkGeo, sparkMat);
  sparks.frustumCulled = false;
  sparks.renderOrder = 11;
  scene.add(sparks);
  let sparkCursor = 0;

  function spawnSparks(n, power) {
    for (let k = 0; k < n; k++) {
      const i = sparkCursor;
      sparkCursor = (sparkCursor + 1) % SPARKS;
      const a = rand(0, Math.PI * 2);
      const up = rand(0.25, 1.0);
      const spd = rand(3, 13) * U * power;
      const h = Math.sqrt(1 - up * up);
      sPos[i * 3] = sp.x + rand(-0.3, 0.3) * U;
      sPos[i * 3 + 1] = sp.y + 0.05 * U;
      sPos[i * 3 + 2] = sp.z + rand(-0.3, 0.3) * U;
      sVel[i * 3] = Math.cos(a) * h * spd;
      sVel[i * 3 + 1] = up * spd;
      sVel[i * 3 + 2] = Math.sin(a) * h * spd;
      sMax[i] = rand(0.35, 1.3);
      sLife[i] = sMax[i];
    }
  }

  function updateSparks(dt) {
    const g = 18 * U;
    const streak = 0.025;
    for (let i = 0; i < SPARKS; i++) {
      let life = 0;
      if (sLife[i] > 0) {
        sLife[i] -= dt;
        sVel[i * 3 + 1] -= g * dt;
        const drag = Math.exp(-1.2 * dt);
        sVel[i * 3] *= drag; sVel[i * 3 + 2] *= drag;
        sPos[i * 3] += sVel[i * 3] * dt;
        sPos[i * 3 + 1] += sVel[i * 3 + 1] * dt;
        sPos[i * 3 + 2] += sVel[i * 3 + 2] * dt;
        if (sPos[i * 3 + 1] < groundY) {
          sPos[i * 3 + 1] = groundY;
          sVel[i * 3 + 1] *= -0.35;
          sVel[i * 3] *= 0.6; sVel[i * 3 + 2] *= 0.6;
        }
        life = Math.max(sLife[i] / sMax[i], 0);
      }
      const o = i * 6;
      lPos[o] = sPos[i * 3]; lPos[o + 1] = sPos[i * 3 + 1]; lPos[o + 2] = sPos[i * 3 + 2];
      lPos[o + 3] = sPos[i * 3] - sVel[i * 3] * streak;
      lPos[o + 4] = Math.max(sPos[i * 3 + 1] - sVel[i * 3 + 1] * streak, groundY);
      lPos[o + 5] = sPos[i * 3 + 2] - sVel[i * 3 + 2] * streak;
      lLife[i * 2] = life;
      lLife[i * 2 + 1] = life * 0.3;
    }
    lPosAttr.needsUpdate = true;
    lLifeAttr.needsUpdate = true;
  }

  // ---------------------------------------------------------------- lights
  const hemi = new THREE.HemisphereLight(0xa8b8ff, 0x1a1a2a, 0);
  const boltLight = new THREE.PointLight(0xc8d6ff, 0, 0, 2);
  const groundLight = new THREE.PointLight(0xd4ddff, 0, 0, 2);
  const emberLight = new THREE.PointLight(0xff8a40, 0, 0, 2);
  groundLight.position.copy(sp).add(new THREE.Vector3(0, 3 * U, 0));
  emberLight.position.copy(sp).add(new THREE.Vector3(0, 1.2 * U, 0));
  scene.add(hemi, boltLight, groundLight, emberLight);
  const BOLT_LIGHT_PEAK = 4 * (0.5 * H) * (0.5 * H);
  const GROUND_LIGHT_PEAK = 60 * (3 * U) * (3 * U);
  const EMBER_LIGHT_PEAK = 10 * (1.5 * U) * (1.5 * U);

  // ---------------------------------------------------------------- post-processing
  const size = new THREE.Vector2();
  renderer.getSize(size);
  let curPR = renderer.getPixelRatio();
  const composer = new EffectComposer(renderer);
  composer.setPixelRatio(curPR);
  composer.setSize(size.x, size.y);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.3, 0.55, 1.0);
  composer.addPass(bloom);
  const flashPass = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uFlash: { value: 0 } },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */`
      uniform sampler2D tDiffuse; uniform float uFlash;
      varying vec2 vUv;
      void main(){
        vec4 c = texture2D(tDiffuse, vUv);
        vec2 q = vUv - 0.5;
        float vig = clamp(1.0 - dot(q, q) * 1.2, 0.0, 1.0);
        c.rgb = c.rgb * (1.0 + uFlash * 0.35) + vec3(0.55, 0.62, 0.9) * uFlash * 0.045 * (0.4 + 0.6 * vig);
        gl_FragColor = c;
      }
    `,
  });
  composer.addPass(flashPass);
  composer.addPass(new OutputPass());

  // ---------------------------------------------------------------- timing / state
  let time = 0;
  let nextStrike = rand(0.25, 0.75);
  let strike = null;
  let ember = 0;
  let shake = 0;
  let nextSheet = rand(1.5, 4);
  let sheetPulses = [];
  let sheetT0 = 0;

  function pulseSum(pulses, lt) {
    let s = 0;
    for (const p of pulses) {
      const x = lt - p.t;
      if (x >= 0) s += p.a * Math.exp(-x / p.d) * Math.min(x / 0.004, 1);
    }
    return s;
  }

  function startStrike() {
    buildBolt();
    const pulses = [{ t: 0, a: 1.0, d: 0.05 }, { t: 0, a: 0.2, d: 0.28 }];
    const n = 1 + Math.floor(rand(0, 3.5));
    let t = 0;
    for (let i = 0; i < n; i++) {
      t += rand(0.05, 0.16);
      pulses.push({ t, a: rand(0.45, 0.95), d: rand(0.03, 0.07) });
    }
    strike = {
      t0: time,
      leader: rand(0.07, 0.15),
      pulses,
      end: t + 0.8,
      fired: 0,
      steps: Math.floor(rand(10, 18)),
    };
    boltMesh.visible = true;
    skyGlow.visible = true;
    skyGlow.position.set(boltStart.x, topY, boltStart.z);
    skyGlow.scale.setScalar(H * 1.8);
    skyGlow.material.uniforms.uSeed.value = rand(0, 100);
    boltLight.position.lerpVectors(boltStart, sp, 0.65);
    nextStrike = time + rand(2.8, 6.5);
  }

  const _cam = new THREE.Vector3();
  let flashL = 0;

  function update(dt, t) {
    dt = Math.min(Math.max(dt || 0, 0), 0.1);
    time += dt;

    if (!strike && time >= nextStrike) startStrike();

    let boltI = 0, reveal = 0, leaderOn = 0, branch = 1, flash = 0, skyF = 0;
    if (strike) {
      const local = time - strike.t0;
      if (local < strike.leader) {
        const p = local / strike.leader;
        reveal = Math.floor(Math.pow(p, 0.8) * strike.steps) / strike.steps;
        leaderOn = 1;
        boltI = 0.07 + 0.05 * Math.random();
        flash = 0.04 + 0.04 * Math.random();
        skyF = 0.25 + 0.25 * Math.random();
      } else {
        const rs = local - strike.leader;
        reveal = 2;
        const flick = rs < 0.5 ? 0.82 + 0.36 * Math.random() : 1;
        flash = pulseSum(strike.pulses, rs) * flick;
        boltI = flash;
        branch = Math.max(Math.exp(-rs / 0.09), 0.1);
        skyF = flash * 1.4;
        // fire impact effects on each return stroke
        while (strike.fired < strike.pulses.length && rs >= strike.pulses[strike.fired].t) {
          const p = strike.pulses[strike.fired];
          if (strike.fired === 0) { spawnSparks(170, 1); ember = 1; shake = 1; }
          else if (p.a > 0.3 && strike.fired > 1) { spawnSparks(50, 0.7); ember = Math.max(ember, 0.8); shake = Math.max(shake, 0.4); }
          strike.fired++;
        }
        if (rs > strike.end) {
          strike = null;
          boltMesh.visible = false;
          skyGlow.visible = false;
        }
      }
    }

    // distant intra-cloud sheet flashes for ambience
    if (time >= nextSheet && !strike) {
      sheetPulses = [];
      let tt = 0;
      const n = 1 + Math.floor(rand(0, 3));
      for (let i = 0; i < n; i++) { sheetPulses.push({ t: tt, a: rand(0.3, 0.8), d: rand(0.05, 0.12) }); tt += rand(0.06, 0.2); }
      sheetT0 = time;
      const ang = rand(0, Math.PI * 2);
      sheetGlow.position.set(sp.x + Math.cos(ang) * H * rand(0.6, 1.4), topY * 1.0 + rand(-0.1, 0.1) * H, sp.z + Math.sin(ang) * H * rand(0.6, 1.4));
      sheetGlow.scale.setScalar(H * rand(1.5, 2.5));
      sheetGlow.material.uniforms.uSeed.value = rand(0, 100);
      sheetGlow.visible = true;
      nextSheet = time + rand(2.5, 7);
    }
    const sheet = sheetPulses.length ? pulseSum(sheetPulses, time - sheetT0) : 0;
    if (sheetGlow.visible && time - sheetT0 > 1.0) { sheetGlow.visible = false; sheetPulses = []; }

    ember *= Math.exp(-dt / 0.7);
    shake *= Math.exp(-dt / 0.12);
    flashL = flash;

    // uniforms
    const bu = boltMat.uniforms;
    bu.uIntensity.value = boltI;
    bu.uReveal.value = reveal;
    bu.uLeader.value = leaderOn;
    bu.uBranch.value = branch;
    const fov = camera.isPerspectiveCamera ? camera.fov : 50;
    const bufH = renderer.domElement.height || 1;
    bu.uPixel.value = 2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2) / bufH;

    skyGlow.material.uniforms.uFlash.value = skyF;
    sheetGlow.material.uniforms.uFlash.value = sheet * 0.9;
    camera.getWorldQuaternion(skyGlow.quaternion);
    sheetGlow.quaternion.copy(skyGlow.quaternion);

    groundMat.uniforms.uFlash.value = flash;
    groundMat.uniforms.uEmber.value = ember;

    hemi.intensity = flash * 2.2 + sheet * 0.5;
    boltLight.intensity = flash * BOLT_LIGHT_PEAK;
    groundLight.intensity = flash * GROUND_LIGHT_PEAK;
    emberLight.intensity = ember * EMBER_LIGHT_PEAK * (0.85 + 0.3 * Math.random());

    bloom.strength = 0.3 + flash * 0.9 + sheet * 0.1;
    flashPass.uniforms.uFlash.value = Math.min(flash + sheet * 0.15, 2);

    updateSparks(dt);
  }

  const _sz = new THREE.Vector2();
  function render() {
    renderer.getSize(_sz);
    const pr = renderer.getPixelRatio();
    if (_sz.x !== size.x || _sz.y !== size.y || pr !== curPR) {
      size.copy(_sz);
      curPR = pr;
      composer.setPixelRatio(pr);
      composer.setSize(size.x, size.y);
    }
    if (shake > 0.01) {
      _cam.copy(camera.position);
      const amp = camDist * 0.0018 * shake;
      camera.position.x += (Math.random() - 0.5) * amp;
      camera.position.y += (Math.random() - 0.5) * amp;
      camera.position.z += (Math.random() - 0.5) * amp;
      camera.updateMatrixWorld();
      composer.render();
      camera.position.copy(_cam);
      camera.updateMatrixWorld();
    } else {
      composer.render();
    }
  }

  return { update, render };
}
