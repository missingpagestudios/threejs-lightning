import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/**
 * Photorealistic multi-stroke lightning strike VFX for a Three.js (r185) night city street.
 *
 * Includes:
 * - Hierarchical dielectric-breakdown fractal bolt (main trunk + 3 levels of branches)
 * - Upward ground streamers meeting the descending stepped leader
 * - Multi-stroke return flash + dart-leader restrikes + bead-lightning plasma cooling
 * - Camera-facing volumetric core, corona halo, and rainy-air scatter sheaths
 * - Wet-asphalt Lichtenberg surface crawlers, specular flash pool, and cooling scorch glow
 * - Expanding ionized thunderclap rain-spray shockwave ring
 * - Overhead storm-cloud FBM sheet-lightning underbelly (plus subtle inter-strike flickers)
 * - 120 velocity-stretched ballistic electric sparks & bouncing molten embers
 * - 28 rising backlit superheated steam/vapor puffs
 * - 4 physically-tuned dynamic scene lights illuminating buildings, wet road, and rain
 * - HDR UnrealBloomPass + OutputPass post-processing & drift-free impact camera shake
 */
export function createLightning({ THREE, scene, camera, renderer, strikePoint }) {
  const root = new THREE.Group();
  root.name = 'LightningVFX';
  scene.add(root);

  const target = strikePoint.clone();

  // ---------------------------------------------------------------------------
  // 1. Post-Processing Setup (HDR Bloom + ToneMapping OutputPass)
  // ---------------------------------------------------------------------------
  const _size = new THREE.Vector2();
  renderer.getSize(_size);
  let lastW = Math.max(1, _size.x);
  let lastH = Math.max(1, _size.y);
  let lastPR = renderer.getPixelRatio();

  const isWebGL2 = Boolean(renderer.capabilities && renderer.capabilities.isWebGL2);
  const hasFloatBuffer = isWebGL2 && Boolean(renderer.extensions && renderer.extensions.get('EXT_color_buffer_float'));
  const maxSamples = isWebGL2 && renderer.capabilities.maxSamples ? Math.min(4, renderer.capabilities.maxSamples) : 0;

  const renderTarget = new THREE.WebGLRenderTarget(
    Math.max(1, Math.floor(lastW * lastPR)),
    Math.max(1, Math.floor(lastH * lastPR)),
    {
      type: hasFloatBuffer ? THREE.HalfFloatType : THREE.UnsignedByteType,
      samples: hasFloatBuffer ? maxSamples : 0,
    }
  );

  const composer = new EffectComposer(renderer, renderTarget);
  composer.setPixelRatio(lastPR);
  composer.setSize(lastW, lastH);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(Math.max(1, Math.floor(lastW * lastPR)), Math.max(1, Math.floor(lastH * lastPR))),
    0.18, // subtle idle strength (only triggers above threshold 1.05)
    0.55,
    1.05
  );
  composer.addPass(bloomPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  // ---------------------------------------------------------------------------
  // 2. Dynamic Scene Lights (Kept visible=true, intensity=0 at idle to avoid shader recompile)
  // ---------------------------------------------------------------------------
  const skyDirLight = new THREE.DirectionalLight(0xcde2ff, 0);
  skyDirLight.position.set(target.x + 8, target.y + 52, target.z - 6);
  skyDirLight.target.position.copy(target);
  root.add(skyDirLight);
  root.add(skyDirLight.target);

  const impactPointLight = new THREE.PointLight(0x88ccff, 0, 48, 1.5);
  impactPointLight.position.set(target.x, target.y + 1.5, target.z);
  root.add(impactPointLight);

  const midBoltLight = new THREE.PointLight(0x96b8ff, 0, 72, 1.5);
  midBoltLight.position.set(target.x, target.y + 15, target.z);
  root.add(midBoltLight);

  const ambientHemiLight = new THREE.HemisphereLight(0x7aa6ff, 0x243b66, 0);
  root.add(ambientHemiLight);

  // ---------------------------------------------------------------------------
  // 3. Shared GLSL Helpers
  // ---------------------------------------------------------------------------
  const GLSL_NOISE = /* glsl */ `
    float hash11(float p) {
      p = fract(p * 0.1031);
      p *= p + 33.33;
      p *= p + p;
      return fract(p);
    }

    float hash21(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    float noise1D(float x) {
      float i = floor(x);
      float f = fract(x);
      float u = f * f * (3.0 - 2.0 * f);
      return mix(hash11(i), hash11(i + 1.0), u);
    }

    float noise2D(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
    }

    float fbm(vec2 p) {
      float v = 0.0;
      float amp = 0.5;
      mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
      for (int i = 0; i < 4; i++) {
        v += amp * noise2D(p);
        p = rot * p * 2.04 + vec2(13.7, 7.3);
        amp *= 0.5;
      }
      return v;
    }
  `;

  // ---------------------------------------------------------------------------
  // 4. Lightning Bolt Ribbon Shader & Pre-Allocated Dynamic Buffer Pool
  // ---------------------------------------------------------------------------
  const boltVertexShader = /* glsl */ `
    attribute vec3 aTangent;
    attribute float aSide;
    attribute float aWidth;
    attribute float aProgress;
    attribute float aBranch;
    attribute float aSeed;
    attribute float aAlong;
    attribute float aTipFade;

    uniform float uTime;
    uniform float uWidthScale;
    uniform float uMinAngularWidth;
    uniform float uJitterAmt;

    varying float vSide;
    varying float vProgress;
    varying float vBranch;
    varying float vSeed;
    varying float vAlong;
    varying float vTipFade;

    ${GLSL_NOISE}

    void main() {
      vSide = aSide;
      vProgress = aProgress;
      vBranch = aBranch;
      vSeed = aSeed;
      vAlong = aAlong;
      vTipFade = aTipFade;

      vec3 worldPos = (modelMatrix * vec4(position, 1.0)).xyz;
      vec3 worldTan = (modelMatrix * vec4(aTangent, 0.0)).xyz;
      float tanLen = length(worldTan);
      worldTan = tanLen > 1e-5 ? worldTan / tanLen : vec3(0.0, -1.0, 0.0);

      vec3 toCam = cameraPosition - worldPos;
      float camDist = max(length(toCam), 0.1);
      vec3 viewDir = toCam / camDist;

      vec3 sideVec = cross(worldTan, viewDir);
      float sideLen = length(sideVec);
      sideVec = sideLen > 1e-4 ? sideVec / sideLen : vec3(1.0, 0.0, 0.0);

      // Micro plasma buzz during active channel discharge
      float buzz = (noise1D(aAlong * 2.8 + uTime * 55.0 + aSeed * 31.0) - 0.5) * uJitterAmt;
      float width = max(aWidth * uWidthScale, camDist * uMinAngularWidth);

      // Branches slightly narrower in halo layers so the main trunk dominates
      if (uWidthScale > 2.5) {
        width *= pow(0.68, aBranch);
      }

      vec3 displaced = worldPos + sideVec * (aSide * width + buzz * (1.0 - step(0.995, aProgress)));
      gl_Position = projectionMatrix * viewMatrix * vec4(displaced, 1.0);
    }
  `;

  const boltFragmentShader = /* glsl */ `
    uniform float uTime;
    uniform float uLeaderProgress;
    uniform float uIntensity;
    uniform float uBranchBoost;
    uniform float uCoolProgress;
    uniform float uDartWave;
    uniform float uLayerMode; // 0 = core, 1 = halo, 2 = air scatter
    uniform vec3 uCoreColor;
    uniform vec3 uEdgeColor;
    uniform vec3 uCoolColor;

    varying float vSide;
    varying float vProgress;
    varying float vBranch;
    varying float vSeed;
    varying float vAlong;
    varying float vTipFade;

    ${GLSL_NOISE}

    void main() {
      if (uIntensity <= 0.001) discard;

      // Stepped-leader growth reveal
      float reveal = smoothstep(uLeaderProgress + 0.018, uLeaderProgress - 0.025, vProgress);
      if (reveal <= 0.001) discard;

      // Bright ionizing head right at the leading edge of the stepped leader
      float leaderHead = 0.0;
      if (uLeaderProgress < 1.08) {
        float distToHead = abs(vProgress - uLeaderProgress);
        leaderHead = exp(-distToHead * 42.0) * 1.4;
      }

      // Fast dart-leader pulse traveling down main trunk on restrikes
      float dartBoost = 0.0;
      if (uDartWave > -0.1 && uDartWave < 1.2 && vBranch < 0.5) {
        float dDart = abs(vProgress - uDartWave);
        dartBoost = exp(-dDart * 22.0) * 1.25;
      }

      // Branch hierarchy attenuation (restrikes favor main trunk)
      float branchAtten = vBranch < 0.5
        ? 1.0
        : pow(0.60, vBranch) * mix(0.28, 1.0, uBranchBoost);

      // Suppress outer air-scatter layer on fine twigs
      if (uLayerMode > 1.5 && vBranch > 0.5) discard;
      if (uLayerMode > 0.5 && vBranch > 1.5) branchAtten *= 0.28;

      // Organic plasma density modulation along arc length
      float n1 = noise1D(vAlong * 1.9 + vSeed * 19.3 + uTime * 22.0);
      float n2 = noise1D(vAlong * 5.7 - uTime * 38.0 + vSeed * 7.1);
      float plasmaVar = 0.78 + 0.36 * n1 + 0.16 * n2;

      // Bead-lightning breakup as the channel cools after final stroke
      float beadMask = 1.0;
      if (uCoolProgress > 0.001) {
        float beadNoise = noise1D(vAlong * 1.55 + vSeed * 43.0) * 0.65 + noise1D(vAlong * 4.2 + vSeed * 11.0) * 0.35;
        float branchExtraCool = vBranch * 0.18;
        float thresh = clamp(uCoolProgress * 0.92 + branchExtraCool, 0.0, 1.15);
        beadMask = smoothstep(thresh - 0.18, thresh + 0.14, beadNoise);
      }

      float d = abs(vSide);
      float edgeSoft = clamp(1.0 - d, 0.0, 1.0);
      vec3 col = vec3(0.0);

      if (uLayerMode < 0.5) {
        // Searing HDR core + electric inner sheath
        float core = exp(-d * d * 13.5);
        float sheath = exp(-d * 3.6) * edgeSoft;
        vec3 hotCol = mix(uEdgeColor, uCoreColor, clamp(core * 1.35, 0.0, 1.0));
        vec3 shiftedCol = mix(hotCol, uCoolColor, clamp(uCoolProgress * 0.85, 0.0, 1.0));
        float energy = (core * 13.5 + sheath * 3.2) * (1.0 + leaderHead + dartBoost);
        col = shiftedCol * energy;
      } else if (uLayerMode < 1.5) {
        // Volumetric ionized corona around bolt
        float halo = exp(-d * 4.4) * pow(max(edgeSoft, 0.0001), 1.6);
        vec3 haloCol = mix(uEdgeColor, uCoolColor, clamp(uCoolProgress * 0.65, 0.0, 1.0));
        col = haloCol * halo * (0.58 + 0.32 * leaderHead + 0.25 * dartBoost);
      } else {
        // Wide atmospheric rainy-air light scatter
        float scatter = exp(-d * 3.1) * pow(max(edgeSoft, 0.0001), 2.2);
        col = mix(vec3(0.24, 0.46, 1.0), uCoolColor, uCoolProgress * 0.5) * scatter * 0.14;
      }

      float totalMask = reveal * branchAtten * plasmaVar * beadMask * vTipFade * uIntensity;
      vec3 finalCol = clamp(col * totalMask, 0.0, 28.0);
      if (max(finalCol.r, max(finalCol.g, finalCol.b)) < 0.002) discard;

      gl_FragColor = vec4(finalCol, 1.0);
    }
  `;

  function createBoltBufferPool(maxVerts, maxIndices) {
    const positions = new Float32Array(maxVerts * 3);
    const tangents = new Float32Array(maxVerts * 3);
    const sides = new Float32Array(maxVerts);
    const widths = new Float32Array(maxVerts);
    const progresses = new Float32Array(maxVerts);
    const branches = new Float32Array(maxVerts);
    const seeds = new Float32Array(maxVerts);
    const alongs = new Float32Array(maxVerts);
    const tipFades = new Float32Array(maxVerts);
    const indices = new Uint32Array(maxIndices);

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('aTangent', new THREE.BufferAttribute(tangents, 3));
    geom.setAttribute('aSide', new THREE.BufferAttribute(sides, 1));
    geom.setAttribute('aWidth', new THREE.BufferAttribute(widths, 1));
    geom.setAttribute('aProgress', new THREE.BufferAttribute(progresses, 1));
    geom.setAttribute('aBranch', new THREE.BufferAttribute(branches, 1));
    geom.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    geom.setAttribute('aAlong', new THREE.BufferAttribute(alongs, 1));
    geom.setAttribute('aTipFade', new THREE.BufferAttribute(tipFades, 1));
    geom.setIndex(new THREE.BufferAttribute(indices, 1));
    geom.setDrawRange(0, 0);

    let vCursor = 0;
    let iCursor = 0;

    const _tPrev = new THREE.Vector3();
    const _tNext = new THREE.Vector3();
    const _tan = new THREE.Vector3();

    function reset() {
      vCursor = 0;
      iCursor = 0;
    }

    function addPolyline(points, {
      startWidth,
      endWidth,
      startProgress,
      endProgress,
      branchLevel,
      seed,
      fadeTip,
    }) {
      const n = points.length;
      if (n < 2) return;
      if (vCursor + n * 2 > maxVerts || iCursor + (n - 1) * 6 > maxIndices) return;

      const baseVert = vCursor;
      let accumLen = 0;

      for (let i = 0; i < n; i++) {
        const p = points[i];
        const frac = i / (n - 1);

        if (i > 0) {
          accumLen += p.distanceTo(points[i - 1]);
        }

        if (i === 0) {
          _tan.subVectors(points[1], p);
        } else if (i === n - 1) {
          _tan.subVectors(p, points[n - 2]);
        } else {
          _tPrev.subVectors(p, points[i - 1]);
          _tNext.subVectors(points[i + 1], p);
          if (_tPrev.lengthSq() > 1e-8) _tPrev.normalize();
          if (_tNext.lengthSq() > 1e-8) _tNext.normalize();
          _tan.addVectors(_tPrev, _tNext);
          if (_tan.lengthSq() < 1e-6) _tan.copy(_tNext);
        }
        if (_tan.lengthSq() > 1e-8) _tan.normalize();
        else _tan.set(0, -1, 0);

        const w = startWidth + (endWidth - startWidth) * frac;
        const prog = startProgress + (endProgress - startProgress) * frac;
        const tipFade = fadeTip
          ? (frac > 0.85 ? Math.max(0, 1.0 - (frac - 0.85) / 0.15) : 1.0)
          : 1.0;

        for (let s = 0; s < 2; s++) {
          const vi = vCursor++;
          const vi3 = vi * 3;
          positions[vi3] = p.x;
          positions[vi3 + 1] = p.y;
          positions[vi3 + 2] = p.z;
          tangents[vi3] = _tan.x;
          tangents[vi3 + 1] = _tan.y;
          tangents[vi3 + 2] = _tan.z;
          sides[vi] = s === 0 ? -1.0 : 1.0;
          widths[vi] = w;
          progresses[vi] = prog;
          branches[vi] = branchLevel;
          seeds[vi] = seed;
          alongs[vi] = accumLen;
          tipFades[vi] = tipFade;
        }
      }

      for (let i = 0; i < n - 1; i++) {
        const a = baseVert + i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices[iCursor++] = a;
        indices[iCursor++] = b;
        indices[iCursor++] = c;
        indices[iCursor++] = b;
        indices[iCursor++] = d;
        indices[iCursor++] = c;
      }
    }

    function commit() {
      geom.attributes.position.needsUpdate = true;
      geom.attributes.aTangent.needsUpdate = true;
      geom.attributes.aSide.needsUpdate = true;
      geom.attributes.aWidth.needsUpdate = true;
      geom.attributes.aProgress.needsUpdate = true;
      geom.attributes.aBranch.needsUpdate = true;
      geom.attributes.aSeed.needsUpdate = true;
      geom.attributes.aAlong.needsUpdate = true;
      geom.attributes.aTipFade.needsUpdate = true;
      geom.index.needsUpdate = true;
      geom.setDrawRange(0, iCursor);
    }

    return { geom, reset, addPolyline, commit };
  }

  function makeBoltMaterial({ widthScale, minAngularWidth, layerMode, jitterAmt }) {
    return new THREE.ShaderMaterial({
      vertexShader: boltVertexShader,
      fragmentShader: boltFragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uLeaderProgress: { value: 0 },
        uIntensity: { value: 0 },
        uBranchBoost: { value: 1.0 },
        uCoolProgress: { value: 0 },
        uDartWave: { value: -1.0 },
        uWidthScale: { value: widthScale },
        uMinAngularWidth: { value: minAngularWidth },
        uLayerMode: { value: layerMode },
        uJitterAmt: { value: jitterAmt },
        uCoreColor: { value: new THREE.Color(0xf6f9ff) },
        uEdgeColor: { value: new THREE.Color(0x5ea6ff) },
        uCoolColor: { value: new THREE.Color(0x8854ff) },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
  }

  // Main bolt + branches pool
  const mainPool = createBoltBufferPool(8192, 24576);
  const boltScatterMat = makeBoltMaterial({ widthScale: 34.0, minAngularWidth: 0.045, layerMode: 2.0, jitterAmt: 0.08 });
  const boltHaloMat = makeBoltMaterial({ widthScale: 13.0, minAngularWidth: 0.015, layerMode: 1.0, jitterAmt: 0.05 });
  const boltCoreMat = makeBoltMaterial({ widthScale: 1.0, minAngularWidth: 0.0022, layerMode: 0.0, jitterAmt: 0.025 });

  const boltScatterMesh = new THREE.Mesh(mainPool.geom, boltScatterMat);
  const boltHaloMesh = new THREE.Mesh(mainPool.geom, boltHaloMat);
  const boltCoreMesh = new THREE.Mesh(mainPool.geom, boltCoreMat);
  boltScatterMesh.frustumCulled = false;
  boltHaloMesh.frustumCulled = false;
  boltCoreMesh.frustumCulled = false;
  boltScatterMesh.renderOrder = 5;
  boltHaloMesh.renderOrder = 6;
  boltCoreMesh.renderOrder = 7;
  boltScatterMesh.visible = false;
  boltHaloMesh.visible = false;
  boltCoreMesh.visible = false;
  root.add(boltScatterMesh, boltHaloMesh, boltCoreMesh);

  // Upward ground streamers pool
  const streamerPool = createBoltBufferPool(1024, 3072);
  const streamerHaloMat = makeBoltMaterial({ widthScale: 8.0, minAngularWidth: 0.008, layerMode: 1.0, jitterAmt: 0.03 });
  const streamerCoreMat = makeBoltMaterial({ widthScale: 1.0, minAngularWidth: 0.0016, layerMode: 0.0, jitterAmt: 0.018 });
  const streamerHaloMesh = new THREE.Mesh(streamerPool.geom, streamerHaloMat);
  const streamerCoreMesh = new THREE.Mesh(streamerPool.geom, streamerCoreMat);
  streamerHaloMesh.frustumCulled = false;
  streamerCoreMesh.frustumCulled = false;
  streamerHaloMesh.renderOrder = 6;
  streamerCoreMesh.renderOrder = 7;
  streamerHaloMesh.visible = false;
  streamerCoreMesh.visible = false;
  root.add(streamerHaloMesh, streamerCoreMesh);

  // Wet-road surface Lichtenberg ground arcs pool
  const groundArcPool = createBoltBufferPool(2048, 6144);
  const groundArcHaloMat = makeBoltMaterial({ widthScale: 9.0, minAngularWidth: 0.01, layerMode: 1.0, jitterAmt: 0.02 });
  const groundArcCoreMat = makeBoltMaterial({ widthScale: 1.0, minAngularWidth: 0.0018, layerMode: 0.0, jitterAmt: 0.012 });
  const groundArcHaloMesh = new THREE.Mesh(groundArcPool.geom, groundArcHaloMat);
  const groundArcCoreMesh = new THREE.Mesh(groundArcPool.geom, groundArcCoreMat);
  groundArcHaloMesh.frustumCulled = false;
  groundArcCoreMesh.frustumCulled = false;
  groundArcHaloMesh.renderOrder = 6;
  groundArcCoreMesh.renderOrder = 7;
  groundArcHaloMesh.visible = false;
  groundArcCoreMesh.visible = false;
  root.add(groundArcHaloMesh, groundArcCoreMesh);

  // ---------------------------------------------------------------------------
  // 5. Overhead Storm-Cloud Sheet-Lightning Underbelly
  // ---------------------------------------------------------------------------
  const cloudMat = new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFlash;
      uniform vec2 uOriginUv;
      uniform float uSeed;
      varying vec2 vUv;

      ${GLSL_NOISE}

      void main() {
        if (uFlash <= 0.001) discard;

        vec2 centered = (vUv - 0.5) * 2.0;
        float edgeDist = length(centered);
        float edgeMask = smoothstep(1.0, 0.18, edgeDist);
        if (edgeMask <= 0.001) discard;

        vec2 p = vUv * 5.2 + vec2(uTime * 0.035, -uTime * 0.02) + uSeed * 17.0;
        float n1 = fbm(p);
        float n2 = fbm(p * 2.15 + vec2(n1 * 1.4, -n1 * 1.1));
        float clouds = smoothstep(0.22, 0.84, n2);

        // Brightest right where the bolt erupts out of the storm cloud
        float dOrigin = length((vUv - uOriginUv) * 2.2);
        float coreFlash = exp(-dOrigin * dOrigin * 3.2);
        float wideFlash = exp(-dOrigin * 1.45);

        vec3 deepIndigo = vec3(0.16, 0.24, 0.62);
        vec3 electricBlue = vec3(0.45, 0.70, 1.0);
        vec3 whiteHot = vec3(0.95, 0.98, 1.0);

        vec3 col = mix(deepIndigo, electricBlue, clouds * 0.85 + wideFlash * 0.45);
        col = mix(col, whiteHot, clamp(coreFlash * (0.55 + 0.65 * clouds), 0.0, 1.0));

        float lum = (wideFlash * (0.28 + 0.85 * clouds) + coreFlash * 1.65) * edgeMask * uFlash;
        vec3 finalCol = clamp(col * lum * 1.9, 0.0, 12.0);
        gl_FragColor = vec4(finalCol, 1.0);
      }
    `,
    uniforms: {
      uTime: { value: 0 },
      uFlash: { value: 0 },
      uOriginUv: { value: new THREE.Vector2(0.5, 0.5) },
      uSeed: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const cloudPlane = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), cloudMat);
  cloudPlane.rotation.x = Math.PI * 0.5;
  cloudPlane.position.set(target.x, target.y + 46, target.z);
  cloudPlane.frustumCulled = false;
  cloudPlane.renderOrder = 1;
  cloudPlane.visible = false;
  root.add(cloudPlane);

  // ---------------------------------------------------------------------------
  // 6. Impact Ground Flash Pool + Cooling Molten Scorch Mark
  // ---------------------------------------------------------------------------
  const impactGroundMat = new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFlash;
      uniform float uEmber;
      uniform float uSeed;
      varying vec2 vUv;

      ${GLSL_NOISE}

      void main() {
        if (uFlash <= 0.001 && uEmber <= 0.001) discard;

        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r >= 1.0) discard;

        float angle = atan(p.y, p.x);

        // Wet asphalt micro-texture for specular glare realism
        float wetNoise = fbm(p * 11.0 + uSeed * 9.0);
        float microGlint = smoothstep(0.45, 0.88, noise2D(p * 34.0 + uSeed * 5.0));

        vec3 col = vec3(0.0);

        // 1) Blinding electric plasma reflection pool during strike & restrikes
        if (uFlash > 0.001) {
          float centerArc = exp(-r * r * 38.0);
          float innerPool = exp(-r * 4.2) * (0.72 + 0.52 * wetNoise);
          float outerGlare = exp(-r * 2.3) * (0.28 + 0.55 * microGlint) * smoothstep(1.0, 0.25, r);
          float rays = pow(max(0.0, 0.5 + 0.5 * sin(angle * 7.0 + wetNoise * 4.5 + uSeed * 12.0)), 3.0);
          float arcStreaks = exp(-r * 5.5) * rays * 0.65;

          vec3 flashCol = vec3(0.95, 0.98, 1.0) * (centerArc * 9.0)
                        + vec3(0.42, 0.76, 1.0) * (innerPool * 2.1 + arcStreaks * 1.8)
                        + vec3(0.28, 0.45, 0.95) * outerGlare * 0.9;
          col += flashCol * uFlash;
        }

        // 2) Superheated cooling scorch / molten asphalt core after impact
        if (uEmber > 0.001) {
          float scorchNoise = fbm(p * 18.0 + vec2(uSeed * 13.0, uTime * 0.15));
          float distortedR = r * 7.2 + (scorchNoise - 0.5) * 0.55;
          float emberCore = exp(-distortedR * distortedR * 2.4);
          float cracks = smoothstep(0.48, 0.78, scorchNoise) * exp(-distortedR * 1.45);
          float heat = clamp((emberCore + cracks * 0.85) * uEmber, 0.0, 2.0);

          // Blackbody-like cooling gradient: white-gold -> vivid orange -> deep cherry red
          vec3 coolRed = vec3(0.75, 0.08, 0.01);
          vec3 midOrange = vec3(1.0, 0.38, 0.04);
          vec3 hotYellow = vec3(1.0, 0.88, 0.55);

          vec3 emberCol = mix(coolRed, midOrange, smoothstep(0.05, 0.55, heat));
          emberCol = mix(emberCol, hotYellow, smoothstep(0.55, 1.35, heat));
          col += emberCol * heat * 2.8;
        }

        col = clamp(col, 0.0, 20.0);
        if (max(col.r, max(col.g, col.b)) < 0.002) discard;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    uniforms: {
      uTime: { value: 0 },
      uFlash: { value: 0 },
      uEmber: { value: 0 },
      uSeed: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const impactGroundMesh = new THREE.Mesh(new THREE.PlaneGeometry(18, 18), impactGroundMat);
  impactGroundMesh.rotation.x = -Math.PI * 0.5;
  impactGroundMesh.position.set(target.x, target.y + 0.03, target.z);
  impactGroundMesh.frustumCulled = false;
  impactGroundMesh.renderOrder = 2;
  impactGroundMesh.visible = false;
  root.add(impactGroundMesh);

  // ---------------------------------------------------------------------------
  // 7. Expanding Thunderclap Rain-Spray / Ionized Shockwave Ring
  // ---------------------------------------------------------------------------
  const shockwaveMat = new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uProgress;
      uniform float uIntensity;
      uniform float uSeed;
      varying vec2 vUv;

      ${GLSL_NOISE}

      void main() {
        if (uIntensity <= 0.001 || uProgress <= 0.0 || uProgress >= 1.0) discard;

        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r >= 1.0) discard;

        float angle = atan(p.y, p.x);
        float wisp = fbm(vec2(angle * 3.5 + uSeed * 7.0, r * 6.0 - uProgress * 4.0));

        // Fast ease-out expansion
        float radius = 0.04 + 0.90 * (1.0 - pow(max(1.0 - uProgress, 0.0001), 2.4));
        float thickness = mix(0.055, 0.14, uProgress);
        float distFromRing = abs(r - radius);

        float sharpEdge = exp(-pow(distFromRing / max(thickness * 0.45, 0.005), 2.0));
        float sprayTrail = smoothstep(radius + thickness * 0.4, radius - thickness * 1.8, r)
                         * smoothstep(max(0.0, radius - thickness * 2.2), radius - thickness * 0.2, r);

        float fade = pow(max(1.0 - uProgress, 0.0001), 1.65) * smoothstep(1.0, 0.78, r);
        float density = (sharpEdge * (0.65 + 0.65 * wisp) + sprayTrail * wisp * 0.55) * fade * uIntensity;

        vec3 ringCol = mix(vec3(0.38, 0.68, 1.0), vec3(0.88, 0.96, 1.0), sharpEdge * 0.75);
        vec3 finalCol = clamp(ringCol * density * 2.1, 0.0, 8.0);
        if (max(finalCol.r, max(finalCol.g, finalCol.b)) < 0.002) discard;

        gl_FragColor = vec4(finalCol, 1.0);
      }
    `,
    uniforms: {
      uProgress: { value: 0 },
      uIntensity: { value: 0 },
      uSeed: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const shockwaveMesh = new THREE.Mesh(new THREE.PlaneGeometry(22, 22), shockwaveMat);
  shockwaveMesh.rotation.x = -Math.PI * 0.5;
  shockwaveMesh.position.set(target.x, target.y + 0.07, target.z);
  shockwaveMesh.frustumCulled = false;
  shockwaveMesh.renderOrder = 3;
  shockwaveMesh.visible = false;
  root.add(shockwaveMesh);

  // ---------------------------------------------------------------------------
  // 8. Impact Contact Plasma Starburst & Anamorphic Wet-Lens Flare Billboard
  // ---------------------------------------------------------------------------
  const impactFlareMat = new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      uniform float uScale;
      varying vec2 vUv;

      void main() {
        vUv = uv;
        vec3 worldCenter = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

        vec3 worldPos = worldCenter
                      + camRight * (position.x * uScale)
                      + camUp * (position.y * uScale);
        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uIntensity;
      uniform float uSeed;
      varying vec2 vUv;

      ${GLSL_NOISE}

      void main() {
        if (uIntensity <= 0.001) discard;

        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r >= 1.0) discard;

        float angle = atan(p.y, p.x);

        // Blinding white-hot contact arc core
        float core = exp(-r * r * 28.0);
        float halo = exp(-r * 3.8) * smoothstep(1.0, 0.05, r);

        // Electric starburst rays
        float rayPattern = pow(max(0.0, 0.5 + 0.5 * sin(angle * 8.0 + uSeed * 15.0)), 4.0) * 0.65
                         + pow(max(0.0, 0.5 + 0.5 * cos(angle * 5.0 - uSeed * 9.0)), 5.0) * 0.5;
        float rays = exp(-r * 4.5) * rayPattern;

        // Subtle horizontal anamorphic rain-lens streak
        float streak = exp(-abs(p.y) * 18.0) * exp(-abs(p.x) * 2.2) * smoothstep(1.0, 0.15, abs(p.x));

        vec3 col = vec3(1.0, 0.99, 1.0) * (core * 14.0)
                 + vec3(0.55, 0.82, 1.0) * (halo * 2.6 + rays * 2.4)
                 + vec3(0.45, 0.72, 1.0) * (streak * 2.8);

        vec3 finalCol = clamp(col * uIntensity, 0.0, 26.0);
        if (max(finalCol.r, max(finalCol.g, finalCol.b)) < 0.002) discard;

        gl_FragColor = vec4(finalCol, 1.0);
      }
    `,
    uniforms: {
      uIntensity: { value: 0 },
      uSeed: { value: 0 },
      uScale: { value: 9.5 },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const impactFlareMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), impactFlareMat);
  impactFlareMesh.position.set(target.x, target.y + 0.55, target.z);
  impactFlareMesh.frustumCulled = false;
  impactFlareMesh.renderOrder = 8;
  impactFlareMesh.visible = false;
  root.add(impactFlareMesh);

  // ---------------------------------------------------------------------------
  // 9. Velocity-Stretched Ballistic Electric Sparks & Bouncing Embers (Instanced)
  // ---------------------------------------------------------------------------
  const MAX_SPARKS = 130;
  const sparkBaseQuad = new THREE.PlaneGeometry(1, 1);
  const sparkInstGeom = new THREE.InstancedBufferGeometry();
  sparkInstGeom.index = sparkBaseQuad.index;
  sparkInstGeom.attributes.position = sparkBaseQuad.attributes.position;
  sparkInstGeom.attributes.uv = sparkBaseQuad.attributes.uv;

  const sparkPosArr = new Float32Array(MAX_SPARKS * 3);
  const sparkVelArr = new Float32Array(MAX_SPARKS * 3);
  const sparkColArr = new Float32Array(MAX_SPARKS * 3);
  const sparkParamArr = new Float32Array(MAX_SPARKS * 4); // alpha, halfWidth, lengthScale, seed

  const sparkPosAttr = new THREE.InstancedBufferAttribute(sparkPosArr, 3);
  const sparkVelAttr = new THREE.InstancedBufferAttribute(sparkVelArr, 3);
  const sparkColAttr = new THREE.InstancedBufferAttribute(sparkColArr, 3);
  const sparkParamAttr = new THREE.InstancedBufferAttribute(sparkParamArr, 4);
  sparkPosAttr.setUsage(THREE.DynamicDrawUsage);
  sparkVelAttr.setUsage(THREE.DynamicDrawUsage);
  sparkColAttr.setUsage(THREE.DynamicDrawUsage);
  sparkParamAttr.setUsage(THREE.DynamicDrawUsage);

  sparkInstGeom.setAttribute('iPos', sparkPosAttr);
  sparkInstGeom.setAttribute('iVel', sparkVelAttr);
  sparkInstGeom.setAttribute('iColor', sparkColAttr);
  sparkInstGeom.setAttribute('iParams', sparkParamAttr);
  sparkInstGeom.instanceCount = 0;

  const sparkMat = new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      attribute vec3 iPos;
      attribute vec3 iVel;
      attribute vec3 iColor;
      attribute vec4 iParams; // alpha, halfWidth, lengthScale, seed

      varying vec2 vUv;
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        vUv = uv;
        vColor = iColor;
        vAlpha = iParams.x;

        float speed = length(iVel);
        vec3 forward = speed > 0.05 ? (iVel / speed) : vec3(0.0, 1.0, 0.0);

        vec3 toCam = cameraPosition - iPos;
        float camDist = max(length(toCam), 0.1);
        vec3 viewDir = toCam / camDist;

        vec3 side = cross(forward, viewDir);
        float sideLen = length(side);
        side = sideLen > 1e-4 ? (side / sideLen) : vec3(1.0, 0.0, 0.0);

        // Stretch along velocity vector (trailing behind head so bounces stay above road)
        float streakLen = clamp(speed * 0.048, 0.09, 1.45) * iParams.z;
        float width = max(iParams.y, camDist * 0.0018);

        // position.x in [-0.5, 0.5], position.y in [-0.5, 0.5]
        float alongOffset = (position.y - 0.35) * streakLen;
        vec3 worldPos = iPos + side * (position.x * width * 2.0) + forward * alongOffset;
        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        if (vAlpha <= 0.001) discard;
        vec2 p = vUv * 2.0 - 1.0;

        // Tapered incandescent streak: hottest at leading head (vUv.y near 1), tapering tail
        float headBias = smoothstep(0.0, 0.85, vUv.y);
        float widthMask = exp(-p.x * p.x * 7.5);
        float endMask = smoothstep(0.0, 0.18, vUv.y) * smoothstep(1.0, 0.72, vUv.y);
        float shape = widthMask * endMask * (0.45 + 0.85 * headBias);

        vec3 coreBoost = mix(vColor, vec3(1.0, 0.98, 0.92), clamp(shape * 0.65, 0.0, 1.0));
        vec3 finalCol = clamp(coreBoost * shape * vAlpha * 6.5, 0.0, 18.0);
        if (max(finalCol.r, max(finalCol.g, finalCol.b)) < 0.003) discard;

        gl_FragColor = vec4(finalCol, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const sparksMesh = new THREE.Mesh(sparkInstGeom, sparkMat);
  sparksMesh.frustumCulled = false;
  sparksMesh.renderOrder = 9;
  sparksMesh.visible = false;
  root.add(sparksMesh);

  // CPU particle state
  const sparks = [];
  for (let i = 0; i < MAX_SPARKS; i++) {
    sparks.push({
      active: false,
      x: 0, y: 0, z: 0,
      vx: 0, vy: 0, vz: 0,
      age: 0,
      life: 1,
      kind: 0, // 0 = hot molten ember, 1 = fast electric plasma spark
      width: 0.025,
      lenScale: 1.0,
      drag: 0.6,
      bounce: 0.45,
      seed: Math.random(),
    });
  }

  function spawnSparkBurst(origin) {
    for (let i = 0; i < MAX_SPARKS; i++) {
      const s = sparks[i];
      const isElectric = i < 38;
      s.active = true;
      s.kind = isElectric ? 1 : 0;
      s.age = 0;

      const angle = Math.random() * Math.PI * 2;
      const radialStart = Math.random() * 0.35;
      s.x = origin.x + Math.cos(angle) * radialStart;
      s.y = origin.y + 0.08 + Math.random() * 0.25;
      s.z = origin.z + Math.sin(angle) * radialStart;

      if (isElectric) {
        const speed = 7.0 + Math.random() * 14.0;
        const elev = 0.12 + Math.random() * 0.85;
        const horiz = Math.cos(elev) * speed;
        s.vx = Math.cos(angle) * horiz;
        s.vy = Math.sin(elev) * speed;
        s.vz = Math.sin(angle) * horiz;
        s.life = 0.16 + Math.random() * 0.34;
        s.width = 0.020 + Math.random() * 0.022;
        s.lenScale = 1.1 + Math.random() * 0.9;
        s.drag = 2.2;
        s.bounce = 0.3;
      } else {
        const speed = 3.2 + Math.pow(Math.random(), 0.7) * 13.5;
        const elev = 0.18 + Math.random() * 1.08;
        const horiz = Math.cos(elev) * speed;
        s.vx = Math.cos(angle) * horiz;
        s.vy = Math.sin(elev) * speed;
        s.vz = Math.sin(angle) * horiz;
        s.life = 0.55 + Math.random() * 1.45;
        s.width = 0.018 + Math.random() * 0.024;
        s.lenScale = 0.75 + Math.random() * 0.85;
        s.drag = 0.55 + Math.random() * 0.75;
        s.bounce = 0.28 + Math.random() * 0.32;
      }
      s.seed = Math.random();
    }
  }

  function updateSparks(dt, groundY) {
    let activeCount = 0;
    const gravity = -17.5;

    for (let i = 0; i < MAX_SPARKS; i++) {
      const s = sparks[i];
      if (!s.active) continue;

      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        continue;
      }

      const damp = Math.exp(-s.drag * dt);
      s.vx *= damp;
      s.vz *= damp;
      s.vy = s.vy * damp + gravity * dt;

      // Subtle erratic curl for electric plasma sparks
      if (s.kind === 1) {
        const jitter = 22.0 * dt;
        s.vx += (Math.random() - 0.5) * jitter;
        s.vz += (Math.random() - 0.5) * jitter;
      }

      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;

      // Bounce off wet road plane
      if (s.y < groundY + 0.025) {
        s.y = groundY + 0.025;
        if (s.vy < -0.6) {
          s.vy = -s.vy * s.bounce;
          s.vx *= 0.68;
          s.vz *= 0.68;
        } else {
          s.vy = 0;
          s.vx *= 0.85;
          s.vz *= 0.85;
        }
      }

      const tNorm = s.age / s.life;
      const flicker = 0.75 + 0.25 * Math.sin(s.age * 48.0 + s.seed * 60.0);
      const alpha = Math.pow(Math.max(0, 1.0 - tNorm), 1.35) * flicker;

      const idx3 = activeCount * 3;
      const idx4 = activeCount * 4;
      sparkPosArr[idx3] = s.x;
      sparkPosArr[idx3 + 1] = s.y;
      sparkPosArr[idx3 + 2] = s.z;
      sparkVelArr[idx3] = s.vx;
      sparkVelArr[idx3 + 1] = s.vy;
      sparkVelArr[idx3 + 2] = s.vz;

      if (s.kind === 1) {
        // Electric cyan-white plasma spark
        sparkColArr[idx3] = 0.65 + 0.35 * (1.0 - tNorm);
        sparkColArr[idx3 + 1] = 0.84 + 0.16 * (1.0 - tNorm);
        sparkColArr[idx3 + 2] = 1.0;
      } else {
        // Cooling incandescent ember: white-gold -> vivid orange -> deep cherry red
        const cool = Math.min(1.0, tNorm * 1.25);
        sparkColArr[idx3] = 1.0;
        sparkColArr[idx3 + 1] = Math.max(0.12, 0.92 * Math.pow(1.0 - cool, 1.4));
        sparkColArr[idx3 + 2] = Math.max(0.02, 0.55 * Math.pow(1.0 - cool, 3.0));
      }

      sparkParamArr[idx4] = alpha;
      sparkParamArr[idx4 + 1] = s.width * (1.0 - 0.35 * tNorm);
      sparkParamArr[idx4 + 2] = s.lenScale;
      sparkParamArr[idx4 + 3] = s.seed;

      activeCount++;
    }

    sparkInstGeom.instanceCount = activeCount;
    sparksMesh.visible = activeCount > 0;
    if (activeCount > 0) {
      sparkPosAttr.needsUpdate = true;
      sparkVelAttr.needsUpdate = true;
      sparkColAttr.needsUpdate = true;
      sparkParamAttr.needsUpdate = true;
    }
  }

  // ---------------------------------------------------------------------------
  // 10. Superheated Rising Steam / Ionized Mist Plume (Instanced)
  // ---------------------------------------------------------------------------
  const MAX_STEAM = 28;
  const steamBaseQuad = new THREE.PlaneGeometry(1, 1);
  const steamInstGeom = new THREE.InstancedBufferGeometry();
  steamInstGeom.index = steamBaseQuad.index;
  steamInstGeom.attributes.position = steamBaseQuad.attributes.position;
  steamInstGeom.attributes.uv = steamBaseQuad.attributes.uv;

  const steamPosArr = new Float32Array(MAX_STEAM * 3);
  const steamParamArr = new Float32Array(MAX_STEAM * 4); // size, rotation, alpha, seed
  const steamPosAttr = new THREE.InstancedBufferAttribute(steamPosArr, 3);
  const steamParamAttr = new THREE.InstancedBufferAttribute(steamParamArr, 4);
  steamPosAttr.setUsage(THREE.DynamicDrawUsage);
  steamParamAttr.setUsage(THREE.DynamicDrawUsage);
  steamInstGeom.setAttribute('iPos', steamPosAttr);
  steamInstGeom.setAttribute('iParams', steamParamAttr);
  steamInstGeom.instanceCount = 0;

  const steamMat = new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      attribute vec3 iPos;
      attribute vec4 iParams; // size, rotation, alpha, seed

      varying vec2 vUv;
      varying float vAlpha;
      varying float vSeed;
      varying vec3 vWorldPos;

      void main() {
        vUv = uv;
        vAlpha = iParams.z;
        vSeed = iParams.w;

        float c = cos(iParams.y);
        float s = sin(iParams.y);
        vec2 rotPos = vec2(
          position.x * c - position.y * s,
          position.x * s + position.y * c
        ) * iParams.x;

        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 worldPos = iPos + camRight * rotPos.x + camUp * rotPos.y;
        vWorldPos = worldPos;

        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFlashLight;
      uniform float uEmberLight;
      uniform vec3 uStrikePos;

      varying vec2 vUv;
      varying float vAlpha;
      varying float vSeed;
      varying vec3 vWorldPos;

      ${GLSL_NOISE}

      void main() {
        if (vAlpha <= 0.001) discard;

        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r >= 1.0) discard;

        float n = fbm(vUv * 3.4 + vec2(vSeed * 19.0, -uTime * 0.32));
        float radial = smoothstep(1.0, 0.15, r);
        float puff = smoothstep(0.24, 0.78, n * 0.72 + radial * 0.55) * radial;

        float alpha = puff * vAlpha;
        if (alpha < 0.003) discard;

        // Lit by ambient night street, bright blue-white lightning flash, and warm scorch ember below
        float distGround = length(vWorldPos - uStrikePos);
        float emberInfluence = exp(-distGround * 0.55) * uEmberLight;

        vec3 baseSteam = vec3(0.14, 0.17, 0.24);
        vec3 flashLit = vec3(0.62, 0.84, 1.0) * (uFlashLight * 1.65);
        vec3 emberLit = vec3(1.0, 0.44, 0.12) * (emberInfluence * 0.95);

        vec3 col = clamp(baseSteam + flashLit + emberLit, 0.0, 4.0);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.75));
      }
    `,
    uniforms: {
      uTime: { value: 0 },
      uFlashLight: { value: 0 },
      uEmberLight: { value: 0 },
      uStrikePos: { value: target.clone() },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });

  const steamMesh = new THREE.Mesh(steamInstGeom, steamMat);
  steamMesh.frustumCulled = false;
  steamMesh.renderOrder = 4;
  steamMesh.visible = false;
  root.add(steamMesh);

  const steamPuffs = [];
  for (let i = 0; i < MAX_STEAM; i++) {
    steamPuffs.push({
      active: false,
      x: 0, y: 0, z: 0,
      vx: 0, vy: 0, vz: 0,
      age: 0,
      life: 2.0,
      startSize: 0.9,
      endSize: 3.4,
      rot: 0,
      rotSpeed: 0,
      peakAlpha: 0.25,
      seed: Math.random(),
    });
  }

  function spawnSteamPlume(origin) {
    for (let i = 0; i < MAX_STEAM; i++) {
      const p = steamPuffs[i];
      p.active = true;
      p.age = 0;
      p.life = 1.6 + Math.random() * 1.4;
      const angle = Math.random() * Math.PI * 2;
      const dist = Math.random() * 1.6;
      p.x = origin.x + Math.cos(angle) * dist;
      p.y = origin.y + 0.15 + Math.random() * 0.55;
      p.z = origin.z + Math.sin(angle) * dist;

      const outSpeed = 0.5 + Math.random() * 1.8;
      p.vx = Math.cos(angle) * outSpeed + 0.35; // slight rainy wind drift
      p.vy = 0.85 + Math.random() * 1.75;
      p.vz = Math.sin(angle) * outSpeed - 0.15;

      p.startSize = 0.85 + Math.random() * 0.8;
      p.endSize = 2.8 + Math.random() * 2.4;
      p.rot = Math.random() * Math.PI * 2;
      p.rotSpeed = (Math.random() - 0.5) * 0.85;
      p.peakAlpha = 0.16 + Math.random() * 0.16;
      p.seed = Math.random();
    }
  }

  function updateSteam(dt) {
    let activeCount = 0;
    for (let i = 0; i < MAX_STEAM; i++) {
      const p = steamPuffs[i];
      if (!p.active) continue;

      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }

      const damp = Math.exp(-0.9 * dt);
      p.vx *= damp;
      p.vz *= damp;
      p.vy = Math.max(0.35, p.vy * Math.exp(-0.45 * dt));

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rot += p.rotSpeed * dt;

      const tNorm = p.age / p.life;
      const fadeIn = Math.min(1.0, tNorm * 5.0);
      const fadeOut = Math.pow(Math.max(0, 1.0 - tNorm), 1.45);
      const alpha = fadeIn * fadeOut * p.peakAlpha;
      const size = p.startSize + (p.endSize - p.startSize) * Math.pow(tNorm, 0.72);

      const idx3 = activeCount * 3;
      const idx4 = activeCount * 4;
      steamPosArr[idx3] = p.x;
      steamPosArr[idx3 + 1] = p.y;
      steamPosArr[idx3 + 2] = p.z;
      steamParamArr[idx4] = size;
      steamParamArr[idx4 + 1] = p.rot;
      steamParamArr[idx4 + 2] = alpha;
      steamParamArr[idx4 + 3] = p.seed;

      activeCount++;
    }

    steamInstGeom.instanceCount = activeCount;
    steamMesh.visible = activeCount > 0;
    if (activeCount > 0) {
      steamPosAttr.needsUpdate = true;
      steamParamAttr.needsUpdate = true;
    }
  }

  // ---------------------------------------------------------------------------
  // 11. Fractal Dielectric-Breakdown Bolt & Branch Generator
  // ---------------------------------------------------------------------------
  const _toStrike = new THREE.Vector3();
  const _camRight = new THREE.Vector3();

  function signedRandom() {
    // Slightly heavy-tailed distribution for realistic sharp lightning elbows
    const u = Math.random() * 2.0 - 1.0;
    return u * (0.65 + 0.55 * Math.abs(u));
  }

  function subdivideFractal(start, end, depth, roughness, rightAxis, forwardAxis, envelopePow) {
    let pts = [start.clone(), end.clone()];
    const totalLen = start.distanceTo(end);
    let amp = totalLen * roughness;

    const dir = new THREE.Vector3();
    const perpA = new THREE.Vector3();
    const perpB = new THREE.Vector3();

    for (let d = 0; d < depth; d++) {
      const next = [pts[0]];
      const segCount = pts.length - 1;

      for (let i = 0; i < segCount; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const mid = a.clone().lerp(b, 0.5);

        dir.subVectors(b, a);
        const len = dir.length();
        if (len > 1e-5) {
          dir.divideScalar(len);
          // Build stable perpendicular basis favoring camera-horizontal visibility
          perpA.crossVectors(dir, forwardAxis);
          if (perpA.lengthSq() < 0.05) perpA.crossVectors(dir, rightAxis);
          perpA.normalize();
          perpB.crossVectors(dir, perpA).normalize();

          const frac = (i + 0.5) / segCount;
          // Taper lateral displacement smoothly near the ground contact point
          const groundLock = envelopePow > 0 ? Math.pow(Math.max(0.05, 1.0 - Math.pow(frac, 3.2)), envelopePow) : 1.0;
          const jitterA = signedRandom() * amp * groundLock * 1.15;
          const jitterB = signedRandom() * amp * groundLock * 0.72;

          mid.addScaledVector(perpA, jitterA);
          mid.addScaledVector(perpB, jitterB);
        }

        next.push(mid, b);
      }

      pts = next;
      amp *= 0.54;
    }

    return pts;
  }

  function buildStrikeGeometry(strikeOrigin, camDist) {
    // Compute horizontal camera framing axes so the bolt silhouette reads dramatically
    _toStrike.subVectors(target, camera.position);
    _toStrike.y = 0;
    if (_toStrike.lengthSq() < 1e-4) _toStrike.set(0, 0, -1);
    else _toStrike.normalize();
    _camRight.set(-_toStrike.z, 0, _toStrike.x);

    const cloudHeight = THREE.MathUtils.clamp(camDist * 1.65, 40, 82);
    const lateralSpread = THREE.MathUtils.clamp(camDist * 0.26, 4.5, 13.0);
    const offsetRight = (Math.random() * 2.0 - 1.0) * lateralSpread;
    const offsetFwd = (Math.random() * 2.0 - 1.0) * (lateralSpread * 0.42);

    strikeOrigin.set(
      target.x + _camRight.x * offsetRight + _toStrike.x * offsetFwd,
      target.y + cloudHeight,
      target.z + _camRight.z * offsetRight + _toStrike.z * offsetFwd
    );

    // Position overhead cloud plane & origin UV
    cloudPlane.position.set(target.x, target.y + cloudHeight - 1.5, target.z);
    const uvX = THREE.MathUtils.clamp(0.5 + (strikeOrigin.x - target.x) / 200.0, 0.15, 0.85);
    const uvY = THREE.MathUtils.clamp(0.5 + (strikeOrigin.z - target.z) / 200.0, 0.15, 0.85);
    cloudMat.uniforms.uOriginUv.value.set(uvX, uvY);

    // Position sky & mid-bolt lights along the newly generated bolt
    skyDirLight.position.set(strikeOrigin.x, strikeOrigin.y + 8, strikeOrigin.z);
    skyDirLight.target.position.copy(target);
    midBoltLight.position.set(
      THREE.MathUtils.lerp(target.x, strikeOrigin.x, 0.35),
      target.y + Math.min(18, cloudHeight * 0.32),
      THREE.MathUtils.lerp(target.z, strikeOrigin.z, 0.35)
    );
    impactPointLight.position.set(target.x, target.y + 1.5, target.z);

    // ---- Build Main Trunk + Hierarchical Branches ----
    mainPool.reset();

    const trunkEnd = target.clone();
    trunkEnd.y += 0.05;
    const trunkPts = subdivideFractal(strikeOrigin, trunkEnd, 7, 0.18, _camRight, _toStrike, 0.85);

    const trunkBaseWidth = THREE.MathUtils.clamp(camDist * 0.0052, 0.11, 0.22);
    mainPool.addPolyline(trunkPts, {
      startWidth: trunkBaseWidth * 1.18,
      endWidth: trunkBaseWidth * 0.78,
      startProgress: 0.0,
      endProgress: 1.0,
      branchLevel: 0,
      seed: Math.random(),
      fadeTip: false,
    });

    // Spawn 7-10 primary branches, well-distributed across both upper sky and visible street canyon
    const primaryCount = 7 + Math.floor(Math.random() * 4);
    const usedIndices = [];

    for (let b = 0; b < primaryCount; b++) {
      // Favor the lower 75% of the bolt where the camera is usually looking
      const bandMin = 0.14 + (b / primaryCount) * 0.66;
      const bandMax = Math.min(0.88, bandMin + 0.12);
      const frac = bandMin + Math.random() * (bandMax - bandMin);
      const idx = Math.max(4, Math.min(trunkPts.length - 8, Math.floor(frac * (trunkPts.length - 1))));
      if (usedIndices.some((u) => Math.abs(u - idx) < 4)) continue;
      usedIndices.push(idx);

      const forkOrigin = trunkPts[idx];
      const heightAboveGround = Math.max(3.0, forkOrigin.y - target.y);
      const sideSign = (b % 2 === 0 ? 1 : -1) * (Math.random() < 0.82 ? 1 : -1);

      // Branch shoots outward and downward
      const branchLen = heightAboveGround * (0.34 + Math.random() * 0.44);
      const horizAngle = (0.38 + Math.random() * 0.48) * sideSign;
      const depthSpread = (Math.random() * 2.0 - 1.0) * 0.48;

      const branchDir = new THREE.Vector3(
        _camRight.x * Math.sin(horizAngle) + _toStrike.x * depthSpread,
        -Math.cos(Math.abs(horizAngle)) * (0.72 + Math.random() * 0.35),
        _camRight.z * Math.sin(horizAngle) + _toStrike.z * depthSpread
      ).normalize();

      const branchEnd = forkOrigin.clone().addScaledVector(branchDir, branchLen);
      // Never let branches poke below the road
      branchEnd.y = Math.max(target.y + 1.2 + Math.random() * 2.5, branchEnd.y);

      const pPts = subdivideFractal(forkOrigin, branchEnd, 5, 0.21, _camRight, _toStrike, 0.0);
      const pEndProg = Math.min(1.06, frac + (branchLen / cloudHeight) * 0.85);
      const pStartWidth = trunkBaseWidth * (0.48 + Math.random() * 0.16);

      mainPool.addPolyline(pPts, {
        startWidth: pStartWidth,
        endWidth: pStartWidth * 0.16,
        startProgress: frac,
        endProgress: pEndProg,
        branchLevel: 1,
        seed: Math.random(),
        fadeTip: true,
      });

      // Spawn 1-3 secondary branches off each primary branch
      const secCount = 1 + Math.floor(Math.random() * 3);
      for (let s = 0; s < secCount; s++) {
        const sFrac = 0.2 + Math.random() * 0.52;
        const sIdx = Math.max(2, Math.min(pPts.length - 4, Math.floor(sFrac * (pPts.length - 1))));
        const sOrigin = pPts[sIdx];
        const sLen = branchLen * (0.28 + Math.random() * 0.34);

        const sDir = branchDir.clone();
        const sSide = (Math.random() < 0.5 ? 1 : -1) * (0.35 + Math.random() * 0.5);
        sDir.addScaledVector(_camRight, sSide);
        sDir.addScaledVector(_toStrike, (Math.random() - 0.5) * 0.5);
        sDir.y -= 0.22 + Math.random() * 0.25;
        sDir.normalize();

        const sEnd = sOrigin.clone().addScaledVector(sDir, sLen);
        sEnd.y = Math.max(target.y + 0.8, sEnd.y);

        const sPts = subdivideFractal(sOrigin, sEnd, 4, 0.23, _camRight, _toStrike, 0.0);
        const sStartProg = THREE.MathUtils.lerp(frac, pEndProg, sFrac);
        const sEndProg = Math.min(1.08, sStartProg + (sLen / cloudHeight) * 0.9);
        const sWidth = pStartWidth * (0.42 + Math.random() * 0.15);

        mainPool.addPolyline(sPts, {
          startWidth: sWidth,
          endWidth: sWidth * 0.15,
          startProgress: sStartProg,
          endProgress: sEndProg,
          branchLevel: 2,
          seed: Math.random(),
          fadeTip: true,
        });

        // Delicate tertiary hair-fine twigs (60% chance)
        if (Math.random() < 0.62) {
          const tFrac = 0.25 + Math.random() * 0.45;
          const tIdx = Math.max(1, Math.min(sPts.length - 3, Math.floor(tFrac * (sPts.length - 1))));
          const tOrigin = sPts[tIdx];
          const tLen = sLen * (0.35 + Math.random() * 0.35);
          const tDir = sDir.clone();
          tDir.addScaledVector(_camRight, (Math.random() - 0.5) * 1.1);
          tDir.y -= 0.15;
          tDir.normalize();
          const tEnd = tOrigin.clone().addScaledVector(tDir, tLen);
          tEnd.y = Math.max(target.y + 0.6, tEnd.y);

          const tPts = subdivideFractal(tOrigin, tEnd, 3, 0.24, _camRight, _toStrike, 0.0);
          const tStartProg = THREE.MathUtils.lerp(sStartProg, sEndProg, tFrac);
          const tEndProg = Math.min(1.1, tStartProg + 0.08);
          mainPool.addPolyline(tPts, {
            startWidth: sWidth * 0.45,
            endWidth: sWidth * 0.12,
            startProgress: tStartProg,
            endProgress: tEndProg,
            branchLevel: 3,
            seed: Math.random(),
            fadeTip: true,
          });
        }
      }
    }

    mainPool.commit();

    // ---- Build Upward Ground Streamers ----
    streamerPool.reset();
    const streamerCount = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < streamerCount; i++) {
      const ang = (i / streamerCount) * Math.PI * 2 + Math.random() * 0.9;
      const dist = i === 0 ? 0.15 : 0.6 + Math.random() * 1.9;
      const base = new THREE.Vector3(
        target.x + Math.cos(ang) * dist,
        target.y + 0.04,
        target.z + Math.sin(ang) * dist
      );
      const top = new THREE.Vector3(
        target.x + Math.cos(ang) * (dist * 0.55) + (Math.random() - 0.5) * 0.7,
        target.y + 1.4 + Math.random() * 2.2,
        target.z + Math.sin(ang) * (dist * 0.55) + (Math.random() - 0.5) * 0.7
      );
      const pts = subdivideFractal(base, top, 4, 0.22, _camRight, _toStrike, 0.0);
      streamerPool.addPolyline(pts, {
        startWidth: 0.045,
        endWidth: 0.012,
        startProgress: 0.0,
        endProgress: 1.0,
        branchLevel: 1,
        seed: Math.random(),
        fadeTip: true,
      });
    }
    streamerPool.commit();

    // ---- Build Wet-Road Lichtenberg Ground Crawlers ----
    groundArcPool.reset();
    const crawlerCount = 6 + Math.floor(Math.random() * 4);
    for (let i = 0; i < crawlerCount; i++) {
      const ang = (i / crawlerCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const len = 2.6 + Math.random() * 4.8;
      const startP = new THREE.Vector3(target.x, target.y + 0.06, target.z);
      const endP = new THREE.Vector3(
        target.x + Math.cos(ang) * len,
        target.y + 0.05,
        target.z + Math.sin(ang) * len
      );

      // Horizontal fractal along the wet road surface
      const pts = subdivideFractal(startP, endP, 4, 0.22, new THREE.Vector3(0, 1, 0), _toStrike, 0.0);
      for (let k = 0; k < pts.length; k++) {
        pts[k].y = target.y + 0.045 + Math.abs(Math.sin(k * 1.7 + i)) * 0.08;
      }

      groundArcPool.addPolyline(pts, {
        startWidth: 0.065,
        endWidth: 0.012,
        startProgress: 0.0,
        endProgress: 1.0,
        branchLevel: 0,
        seed: Math.random(),
        fadeTip: true,
      });

      // Small fork off the surface crawler
      if (Math.random() < 0.7) {
        const fIdx = Math.max(2, Math.floor(pts.length * (0.3 + Math.random() * 0.35)));
        const fStart = pts[fIdx];
        const fAng = ang + (Math.random() < 0.5 ? 1 : -1) * (0.4 + Math.random() * 0.55);
        const fLen = len * (0.35 + Math.random() * 0.3);
        const fEnd = new THREE.Vector3(
          fStart.x + Math.cos(fAng) * fLen,
          target.y + 0.05,
          fStart.z + Math.sin(fAng) * fLen
        );
        const fPts = subdivideFractal(fStart, fEnd, 3, 0.22, new THREE.Vector3(0, 1, 0), _toStrike, 0.0);
        for (let k = 0; k < fPts.length; k++) {
          fPts[k].y = target.y + 0.04 + Math.abs(Math.cos(k * 2.1)) * 0.05;
        }
        groundArcPool.addPolyline(fPts, {
          startWidth: 0.036,
          endWidth: 0.008,
          startProgress: fIdx / (pts.length - 1),
          endProgress: 1.0,
          branchLevel: 1,
          seed: Math.random(),
          fadeTip: true,
        });
      }
    }
    groundArcPool.commit();
  }

  // ---------------------------------------------------------------------------
  // 12. Multi-Stroke Temporal Profile & Storm State Machine
  // ---------------------------------------------------------------------------
  function createStrikeProfile() {
    const leaderDuration = 0.065 + Math.random() * 0.025;
    const strokeCount = 2 + (Math.random() < 0.75 ? 1 : 0) + (Math.random() < 0.35 ? 1 : 0);
    const strokes = [];

    let cursor = leaderDuration;
    for (let i = 0; i < strokeCount; i++) {
      const isPrimary = i === 0;
      const peak = isPrimary
        ? 1.0
        : Math.max(0.28, (0.86 - i * 0.2) * (0.82 + Math.random() * 0.3));
      const hold = isPrimary ? 0.03 + Math.random() * 0.02 : 0.012 + Math.random() * 0.018;
      const decay = isPrimary ? 0.075 + Math.random() * 0.03 : 0.055 + Math.random() * 0.045;
      const gap = 0.035 + Math.random() * 0.055;

      strokes.push({
        start: cursor,
        peak,
        rise: isPrimary ? 0.007 : 0.005,
        hold,
        decay,
        branchBoost: isPrimary ? 1.0 : Math.max(0.22, 0.68 - i * 0.18),
        isDart: !isPrimary,
        dartDuration: 0.018,
      });

      cursor += hold + decay + gap;
    }

    const last = strokes[strokes.length - 1];
    const lastStrokeEnd = last.start + last.rise + last.hold + last.decay;
    const coolDuration = 0.36;

    return {
      leaderDuration,
      strokes,
      lastStrokeEnd,
      coolDuration,
      boltEnd: lastStrokeEnd + coolDuration,
      totalDuration: Math.max(2.8, lastStrokeEnd + 2.4),
      seed: Math.random() * 100.0,
    };
  }

  let elapsed = 0;
  let activeStrike = null;
  let strikeAge = 0;
  let impactTriggered = false;
  let restrikeKicked = false;

  // Start first strike well within the first second (~0.38s leader -> ~0.46s blinding impact!)
  let nextStrikeTime = 0.38;

  // Distant inter-strike sheet lightning state
  let sheetFlashTime = -1;
  let sheetFlashAge = 0;
  let sheetFlashDuration = 0.42;
  let sheetFlashActive = false;

  // Drift-free camera shake state
  let shakeTrauma = 0;
  const _shakeOffset = new THREE.Vector3();
  const _strikeOrigin = new THREE.Vector3();

  // Temp colors for smooth impactPointLight transition (electric blue -> warm ember orange)
  const _electricLightCol = new THREE.Color(0x88ccff);
  const _emberLightCol = new THREE.Color(0xff6b22);

  function startNewStrike() {
    target.copy(strikePoint);

    // Sync anchored positions in case strikePoint moved
    impactGroundMesh.position.set(target.x, target.y + 0.03, target.z);
    shockwaveMesh.position.set(target.x, target.y + 0.07, target.z);
    impactFlareMesh.position.set(target.x, target.y + 0.55, target.z);
    steamMat.uniforms.uStrikePos.value.copy(target);

    const camDist = Math.max(8, camera.position.distanceTo(target));
    buildStrikeGeometry(_strikeOrigin, camDist);

    activeStrike = createStrikeProfile();
    strikeAge = 0;
    impactTriggered = false;
    restrikeKicked = false;
    sheetFlashActive = false;

    const seed = activeStrike.seed;
    cloudMat.uniforms.uSeed.value = seed;
    impactGroundMat.uniforms.uSeed.value = seed;
    shockwaveMat.uniforms.uSeed.value = seed;
    impactFlareMat.uniforms.uSeed.value = seed;

    // Schedule next strike 3.5 to 5.4 seconds from now
    const interval = 3.5 + Math.random() * 1.9;
    nextStrikeTime = elapsed + interval;

    // Schedule a subtle distant intracloud sheet flicker mid-gap to keep the storm alive
    if (interval > 4.0) {
      sheetFlashTime = elapsed + 2.3 + Math.random() * (interval - 3.3);
    } else {
      sheetFlashTime = -1;
    }
  }

  function applyBoltUniforms(leaderProg, intensity, branchBoost, coolProg, dartWave, time) {
    const mats = [boltCoreMat, boltHaloMat, boltScatterMat];
    for (let i = 0; i < mats.length; i++) {
      const u = mats[i].uniforms;
      u.uTime.value = time;
      u.uLeaderProgress.value = leaderProg;
      u.uIntensity.value = intensity;
      u.uBranchBoost.value = branchBoost;
      u.uCoolProgress.value = coolProg;
      u.uDartWave.value = dartWave;
    }
    const vis = intensity > 0.002;
    boltCoreMesh.visible = vis;
    boltHaloMesh.visible = vis;
    boltScatterMesh.visible = vis;
  }

  // ---------------------------------------------------------------------------
  // 13. Per-Frame Update
  // ---------------------------------------------------------------------------
  function update(dt, _t) {
    const safeDt = Math.min(Math.max(dt || 0, 0), 0.1);
    elapsed += safeDt;

    if (elapsed >= nextStrikeTime) {
      startNewStrike();
    }

    // Trigger subtle distant sheet lightning between strikes
    if (sheetFlashTime > 0 && elapsed >= sheetFlashTime && (!activeStrike || strikeAge > activeStrike.boltEnd + 0.3)) {
      sheetFlashTime = -1;
      sheetFlashActive = true;
      sheetFlashAge = 0;
      sheetFlashDuration = 0.35 + Math.random() * 0.25;
      cloudMat.uniforms.uSeed.value = Math.random() * 100.0;
      cloudMat.uniforms.uOriginUv.value.set(0.25 + Math.random() * 0.5, 0.25 + Math.random() * 0.5);
    }

    let boltIntensity = 0;
    let leaderProgress = 0;
    let branchBoost = 1.0;
    let coolProgress = 0;
    let dartWave = -1.0;

    let streamerProgress = 0;
    let streamerIntensity = 0;

    let groundArcProgress = 0;
    let groundArcIntensity = 0;

    let sceneFlash = 0;
    let cloudFlash = 0;
    let impactFlash = 0;
    let emberGlow = 0;
    let shockProgress = 0;
    let shockIntensity = 0;

    if (activeStrike) {
      strikeAge += safeDt;
      const st = activeStrike;

      if (strikeAge < st.leaderDuration) {
        // Phase 1: Stepped Leader descending from storm clouds + upward ground streamers
        const p = strikeAge / st.leaderDuration;
        // Slight stepped acceleration toward ground
        leaderProgress = Math.pow(p, 0.85);
        boltIntensity = 0.16 + 0.16 * p + 0.06 * Math.sin(strikeAge * 140.0);
        branchBoost = 0.9;
        sceneFlash = 0.08 * p;
        cloudFlash = 0.25 + 0.3 * p;

        if (p > 0.52) {
          const sp = (p - 0.52) / 0.48;
          streamerProgress = sp;
          streamerIntensity = 0.25 + 0.45 * sp;
        }
      } else {
        // Trigger physical ground impact once on touchdown
        if (!impactTriggered) {
          impactTriggered = true;
          spawnSparkBurst(target);
          spawnSteamPlume(target);
          shakeTrauma = 1.0;
        }

        const sinceImpact = strikeAge - st.leaderDuration;
        leaderProgress = 1.25;

        // Phase 2: Multi-stroke return flashes & dart-leader restrikes
        if (strikeAge <= st.lastStrokeEnd) {
          let maxStrokeVal = 0;
          let activeBranch = 0.4;

          for (let i = 0; i < st.strokes.length; i++) {
            const s = st.strokes[i];
            const localT = strikeAge - s.start;

            // Dart leader shooting down right before restrike peak
            if (s.isDart && localT >= -s.dartDuration && localT < 0.01) {
              dartWave = (localT + s.dartDuration) / s.dartDuration;
              maxStrokeVal = Math.max(maxStrokeVal, 0.22);
            }

            if (localT >= 0) {
              if (i === 1 && !restrikeKicked) {
                restrikeKicked = true;
                shakeTrauma = Math.max(shakeTrauma, 0.55);
              }
              let val = 0;
              if (localT < s.rise) {
                val = (localT / s.rise) * s.peak;
              } else if (localT < s.rise + s.hold) {
                // High-frequency arc-plasma buzz at peak
                val = s.peak * (0.93 + 0.07 * Math.sin(elapsed * 190.0));
              } else {
                const d = (localT - s.rise - s.hold) / s.decay;
                val = s.peak * Math.exp(-d * 3.1);
              }

              if (val > maxStrokeVal) {
                maxStrokeVal = val;
                activeBranch = s.branchBoost;
              }
            }
          }

          // Ionized channel persists softly between restrikes
          const channelFloor = 0.14 * Math.max(0, 1.0 - sinceImpact / Math.max(0.2, st.lastStrokeEnd - st.leaderDuration));
          boltIntensity = Math.max(maxStrokeVal, channelFloor);
          branchBoost = activeBranch;
          sceneFlash = maxStrokeVal;
          cloudFlash = Math.min(1.25, 0.3 + maxStrokeVal * 1.05);
          impactFlash = maxStrokeVal;

          // Brief residual flash on upward streamers right after touchdown
          if (sinceImpact < 0.14) {
            streamerProgress = 1.2;
            streamerIntensity = Math.max(0, 1.0 - sinceImpact / 0.14) * 0.65 * maxStrokeVal;
          }
        } else if (strikeAge <= st.boltEnd) {
          // Phase 3: Bead-lightning cooling & dissipation
          const c = (strikeAge - st.lastStrokeEnd) / st.coolDuration;
          coolProgress = c;
          boltIntensity = 0.18 * Math.pow(Math.max(0, 1.0 - c), 1.8);
          branchBoost = 0.35 * (1.0 - c);
          sceneFlash = boltIntensity * 0.35;
          cloudFlash = 0.25 * Math.pow(Math.max(0, 1.0 - c), 2.0);
          impactFlash = boltIntensity * 0.45;
        }

        // Wet-road surface Lichtenberg ground crawlers (race out rapidly on impact, re-flare on restrike)
        if (sinceImpact < 0.34) {
          groundArcProgress = Math.min(1.2, sinceImpact / 0.055);
          const env = Math.pow(Math.max(0, 1.0 - sinceImpact / 0.34), 1.35);
          groundArcIntensity = env * (0.55 + 0.75 * Math.max(sceneFlash, 0.25));
        }

        // Expanding thunderclap rain-spray shockwave ring
        const shockDur = 0.48;
        if (sinceImpact < shockDur) {
          shockProgress = sinceImpact / shockDur;
          shockIntensity = 1.0;
        }

        // Superheated molten asphalt scorch glow (cools over ~2.4s)
        const emberDur = 2.4;
        if (sinceImpact < emberDur) {
          const eNorm = sinceImpact / emberDur;
          emberGlow = Math.pow(Math.max(0, 1.0 - eNorm), 1.75);
        }
      }

      if (strikeAge >= st.totalDuration) {
        activeStrike = null;
      }
    }

    // Subtle inter-strike distant sheet lightning
    if (sheetFlashActive) {
      sheetFlashAge += safeDt;
      const p = sheetFlashAge / sheetFlashDuration;
      if (p >= 1.0) {
        sheetFlashActive = false;
      } else {
        const flicker = Math.sin(p * Math.PI) * (0.65 + 0.35 * Math.sin(p * Math.PI * 5.0));
        const sheetStrength = Math.max(0, flicker) * 0.42;
        cloudFlash = Math.max(cloudFlash, sheetStrength * 1.15);
        sceneFlash = Math.max(sceneFlash, sheetStrength * 0.22);
      }
    }

    // ---- Apply Shader Uniforms ----
    applyBoltUniforms(leaderProgress, boltIntensity, branchBoost, coolProgress, dartWave, elapsed);

    // Upward streamers
    streamerCoreMat.uniforms.uTime.value = elapsed;
    streamerCoreMat.uniforms.uLeaderProgress.value = streamerProgress;
    streamerCoreMat.uniforms.uIntensity.value = streamerIntensity;
    streamerHaloMat.uniforms.uTime.value = elapsed;
    streamerHaloMat.uniforms.uLeaderProgress.value = streamerProgress;
    streamerHaloMat.uniforms.uIntensity.value = streamerIntensity;
    const streamerVis = streamerIntensity > 0.002;
    streamerCoreMesh.visible = streamerVis;
    streamerHaloMesh.visible = streamerVis;

    // Ground Lichtenberg arcs
    groundArcCoreMat.uniforms.uTime.value = elapsed;
    groundArcCoreMat.uniforms.uLeaderProgress.value = groundArcProgress;
    groundArcCoreMat.uniforms.uIntensity.value = groundArcIntensity;
    groundArcCoreMat.uniforms.uCoolProgress.value = Math.max(0, 1.0 - groundArcIntensity) * 0.45;
    groundArcHaloMat.uniforms.uTime.value = elapsed;
    groundArcHaloMat.uniforms.uLeaderProgress.value = groundArcProgress;
    groundArcHaloMat.uniforms.uIntensity.value = groundArcIntensity;
    groundArcHaloMat.uniforms.uCoolProgress.value = Math.max(0, 1.0 - groundArcIntensity) * 0.45;
    const groundArcVis = groundArcIntensity > 0.002;
    groundArcCoreMesh.visible = groundArcVis;
    groundArcHaloMesh.visible = groundArcVis;

    // Overhead storm-cloud sheet glow
    cloudMat.uniforms.uTime.value = elapsed;
    cloudMat.uniforms.uFlash.value = cloudFlash;
    cloudPlane.visible = cloudFlash > 0.002;

    // Ground impact pool & cooling scorch mark
    impactGroundMat.uniforms.uTime.value = elapsed;
    impactGroundMat.uniforms.uFlash.value = impactFlash;
    impactGroundMat.uniforms.uEmber.value = emberGlow;
    impactGroundMesh.visible = impactFlash > 0.002 || emberGlow > 0.002;

    // Expanding shockwave ring
    shockwaveMat.uniforms.uProgress.value = shockProgress;
    shockwaveMat.uniforms.uIntensity.value = shockIntensity;
    shockwaveMesh.visible = shockIntensity > 0.002 && shockProgress > 0 && shockProgress < 1;

    // Impact contact optical starburst flare
    impactFlareMat.uniforms.uIntensity.value = impactFlash;
    impactFlareMat.uniforms.uScale.value = 7.5 + impactFlash * 4.5;
    impactFlareMesh.visible = impactFlash > 0.002;

    // ---- Update Dynamic Scene Lights ----
    skyDirLight.intensity = sceneFlash * 6.8;
    midBoltLight.intensity = sceneFlash * 72.0;
    ambientHemiLight.intensity = sceneFlash * 1.45;

    if (impactFlash > 0.01) {
      impactPointLight.color.copy(_electricLightCol);
      impactPointLight.intensity = impactFlash * 92.0;
    } else if (emberGlow > 0.01) {
      impactPointLight.color.copy(_emberLightCol);
      impactPointLight.intensity = emberGlow * 4.2 * (0.88 + 0.12 * Math.sin(elapsed * 26.0));
    } else {
      impactPointLight.intensity = 0;
    }

    // ---- Update Sparks & Superheated Steam ----
    updateSparks(safeDt, target.y);

    steamMat.uniforms.uTime.value = elapsed;
    steamMat.uniforms.uFlashLight.value = sceneFlash;
    steamMat.uniforms.uEmberLight.value = emberGlow;
    updateSteam(safeDt);

    // ---- Dynamic HDR Bloom Modulation ----
    // Idle bloom is minimal (only affects pixels > 1.05), ramping lushly on strike flash
    bloomPass.strength = 0.18 + sceneFlash * 0.66 + emberGlow * 0.12;
    bloomPass.radius = 0.52 + sceneFlash * 0.28;

    // ---- Update Subtle Damped Camera Shake ----
    if (shakeTrauma > 0.001) {
      shakeTrauma = Math.max(0, shakeTrauma - safeDt * 2.8);
      const mag = shakeTrauma * shakeTrauma * 0.085;
      _shakeOffset.set(
        (Math.sin(elapsed * 67.0) + Math.cos(elapsed * 113.0)) * 0.5 * mag,
        (Math.cos(elapsed * 83.0) + Math.sin(elapsed * 131.0)) * 0.5 * mag,
        (Math.sin(elapsed * 53.0) - Math.cos(elapsed * 97.0)) * 0.35 * mag
      );
    } else {
      _shakeOffset.set(0, 0, 0);
    }
  }

  // ---------------------------------------------------------------------------
  // 14. Custom Render Function (Auto-Resize + Drift-Free Camera Shake + HDR Bloom)
  // ---------------------------------------------------------------------------
  function render() {
    renderer.getSize(_size);
    const pr = renderer.getPixelRatio();
    const w = Math.max(1, _size.x);
    const h = Math.max(1, _size.y);
    if (w !== lastW || h !== lastH || pr !== lastPR) {
      lastW = w;
      lastH = h;
      lastPR = pr;
      composer.setPixelRatio(lastPR);
      composer.setSize(lastW, lastH);
    }

    const hasShake = _shakeOffset.lengthSq() > 1e-8;
    if (hasShake) {
      camera.position.add(_shakeOffset);
      camera.updateMatrixWorld();
    }

    composer.render();

    if (hasShake) {
      camera.position.sub(_shakeOffset);
      camera.updateMatrixWorld();
    }
  }

  return { update, render };
}
