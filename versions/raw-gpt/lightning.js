export function createLightning({ THREE, scene, camera, renderer, strikePoint }) {
  // Everything is generated in world space; no assets or changes to scene fog.
  const origin = strikePoint.clone();
  const distance = Math.max(12, camera.position.distanceTo(origin));
  const height = THREE.MathUtils.clamp(distance * 1.6, 48, 145);
  const scale = height / 65;
  const root = new THREE.Group();
  root.name = 'Lightning';
  root.position.copy(origin);
  scene.add(root);

  const random = (a, b) => a + Math.random() * (b - a);
  const boltUniforms = {
    uFlash: { value: 0 },
    uReveal: { value: 0 },
    uPixel: { value: 1 / 900 },
    uScale: { value: scale },
  };
  const boltMaterial = new THREE.ShaderMaterial({
    uniforms: boltUniforms,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    vertexShader: `
      attribute vec3 tangent;
      attribute float side;
      attribute float energy;
      attribute float progress;
      uniform float uPixel;
      uniform float uScale;
      varying float vSide;
      varying float vEnergy;
      varying float vProgress;
      void main() {
        vec4 center = modelViewMatrix * vec4(position, 1.0);
        vec3 direction = normalize(mat3(modelViewMatrix) * tangent);
        vec2 normal = vec2(-direction.y, direction.x);
        normal /= max(length(normal), 0.001);
        // Keep the white filament visible even in a distant, wide shot.
        float pixelWidth = abs(center.z) * uPixel / projectionMatrix[1][1];
        float width = max(0.63 * uScale, pixelWidth * 9.0);
        width *= mix(0.35, 1.0, sqrt(energy));
        center.xy += normal * side * width;
        gl_Position = projectionMatrix * center;
        vSide = side;
        vEnergy = energy;
        vProgress = progress;
      }
    `,
    fragmentShader: `
      uniform float uFlash;
      uniform float uReveal;
      varying float vSide;
      varying float vEnergy;
      varying float vProgress;
      void main() {
        float x = abs(vSide);
        float core = exp(-x * x * 1700.0);
        float sheath = exp(-x * x * 120.0);
        float halo = exp(-x * x * 6.0) * pow(1.0 - x, 2.0);
        float reveal = 1.0 - smoothstep(uReveal - 0.035, uReveal, vProgress);
        vec3 light = vec3(0.84, 0.92, 1.0) * core * 30.0;
        light += vec3(0.28, 0.43, 1.0) * sheath * 3.0;
        light += vec3(0.14, 0.23, 0.72) * halo * 0.32;
        gl_FragColor = vec4(light * uFlash * vEnergy * reveal, 1.0);
      }
    `,
  });
  let bolt = null;

  function makePath(start, end, roughness, steps) {
    let points = [start.clone(), end.clone()];
    for (let iteration = 0; iteration < steps; iteration++) {
      const next = [points[0]];
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        const middle = a.clone().lerp(b, 0.5);
        const amount = a.distanceTo(b) * roughness;
        middle.x += random(-amount, amount);
        middle.z += random(-amount, amount);
        middle.y += random(-amount * 0.14, amount * 0.14);
        next.push(middle, b);
      }
      points = next;
    }
    return points;
  }

  function buildBolt() {
    if (bolt) {
      root.remove(bolt);
      bolt.geometry.dispose();
    }
    const positions = [], tangents = [], sides = [], energies = [], progress = [], indices = [];
    function append(points, energy, startProgress, endProgress, taper) {
      const offset = positions.length / 3;
      for (let i = 0; i < points.length; i++) {
        const fraction = i / (points.length - 1);
        const tangent = points[Math.min(i + 1, points.length - 1)].clone()
          .sub(points[Math.max(i - 1, 0)]).normalize();
        const power = energy * (taper ? Math.pow(1 - fraction, 0.65) * 0.96 + 0.04 : 1);
        for (const side of [-1, 1]) {
          positions.push(points[i].x, points[i].y, points[i].z);
          tangents.push(tangent.x, tangent.y, tangent.z);
          sides.push(side);
          energies.push(power);
          progress.push(THREE.MathUtils.lerp(startProgress, endProgress, fraction));
        }
        if (i < points.length - 1) {
          const a = offset + i * 2;
          indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      }
    }
    const top = new THREE.Vector3(random(-9, 9) * scale, height, random(-7, 7) * scale);
    const main = makePath(top, new THREE.Vector3(0, 0.08 * scale, 0), 0.19, 7);
    append(main, 1, 0, 0.94, false);

    for (let i = 0; i < 13; i++) {
      const index = Math.floor(random(9, main.length * 0.83));
      const start = main[index];
      const length = random(6, 22) * scale;
      const angle = random(0, Math.PI * 2);
      const end = start.clone().add(new THREE.Vector3(
        Math.cos(angle) * length, -length * random(0.45, 1.1), Math.sin(angle) * length,
      ));
      end.y = Math.max(1.8 * scale, end.y);
      const branch = makePath(start, end, 0.28, 5);
      const p = index / (main.length - 1) * 0.94;
      const energy = random(0.19, 0.48);
      append(branch, energy, p, Math.min(1, p + 0.2), true);
      if (i % 2 === 0) {
        const forkStart = branch[13];
        const forkEnd = forkStart.clone().add(new THREE.Vector3(
          random(-7, 7) * scale, -random(3, 9) * scale, random(-7, 7) * scale,
        ));
        forkEnd.y = Math.max(scale, forkEnd.y);
        append(makePath(forkStart, forkEnd, 0.3, 4), energy * 0.48, p + 0.08, Math.min(1, p + 0.25), true);
      }
    }
    // Short surface streamers radiate from the exact impact point.
    for (let i = 0; i < 7; i++) {
      const angle = random(0, Math.PI * 2);
      const length = random(0.7, 3.8) * scale;
      const end = new THREE.Vector3(Math.cos(angle) * length, 0.07 * scale, Math.sin(angle) * length);
      const points = makePath(new THREE.Vector3(0, 0.09 * scale, 0), end, 0.23, 4);
      for (const point of points) point.y = Math.max(0.04 * scale, point.y);
      append(points, 0.5, 0.94, 1, true);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('tangent', new THREE.Float32BufferAttribute(tangents, 3));
    geometry.setAttribute('side', new THREE.Float32BufferAttribute(sides, 1));
    geometry.setAttribute('energy', new THREE.Float32BufferAttribute(energies, 1));
    geometry.setAttribute('progress', new THREE.Float32BufferAttribute(progress, 1));
    geometry.setIndex(indices);
    geometry.computeBoundingSphere();
    bolt = new THREE.Mesh(geometry, boltMaterial);
    bolt.frustumCulled = false;
    root.add(bolt);
  }

  const impactUniforms = { uPower: { value: 0 }, uAge: { value: 0 } };
  const impactMaterial = new THREE.ShaderMaterial({
    uniforms: impactUniforms,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      uniform float uPower;
      uniform float uAge;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        float center = exp(-r * r * 65.0);
        float pool = exp(-r * r * 4.0) * smoothstep(1.0, 0.5, r);
        float ringRadius = 0.06 + min(uAge, 0.7) * 0.95;
        float ring = exp(-pow((r - ringRadius) * 75.0, 2.0));
        ring *= exp(-uAge * 13.0);
        vec3 color = vec3(0.72, 0.85, 1.0) * center * 12.0;
        color += vec3(0.13, 0.25, 0.65) * pool * 0.45;
        color += vec3(0.24, 0.44, 1.0) * ring * 0.55;
        gl_FragColor = vec4(color * uPower, 1.0);
      }
    `,
  });
  const impact = new THREE.Mesh(new THREE.PlaneGeometry(12 * scale, 12 * scale), impactMaterial);
  impact.rotation.x = -Math.PI / 2;
  impact.position.y = 0.045 * scale;
  root.add(impact);

  const streetLight = new THREE.PointLight(0xb6ceff, 0, 38 * scale, 2);
  streetLight.position.set(0, 2.8 * scale, 0);
  root.add(streetLight);
  const channelLight = new THREE.PointLight(0x9eb8ff, 0, height * 1.4, 2);
  channelLight.position.set(0, height * 0.35, 0);
  root.add(channelLight);
  const skyLight = new THREE.DirectionalLight(0xc4d4ff, 0);
  skyLight.position.set(-height * 0.3, height, height * 0.2);
  skyLight.target.position.set(0, 0, 0);
  root.add(skyLight, skyLight.target);

  // Linear HDR bloom: retain the host's tone mapping, exposure and output space.
  const targetOptions = {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
  };
  const sceneTarget = new THREE.WebGLRenderTarget(1, 1, targetOptions);
  sceneTarget.texture.name = 'Lightning.Scene';
  const levels = Array.from({ length: 4 }, () => ({
    a: new THREE.WebGLRenderTarget(1, 1, { ...targetOptions, depthBuffer: false }),
    b: new THREE.WebGLRenderTarget(1, 1, { ...targetOptions, depthBuffer: false }),
  }));
  const screenVertex = `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
  `;
  const blurMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uSource: { value: null },
      uDirection: { value: new THREE.Vector2() },
      uExtract: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    vertexShader: screenVertex,
    fragmentShader: `
      uniform sampler2D uSource;
      uniform vec2 uDirection;
      uniform float uExtract;
      varying vec2 vUv;
      vec3 sampleLight(vec2 uv) {
        vec3 c = texture2D(uSource, uv).rgb;
        float brightness = max(c.r, max(c.g, c.b));
        float knee = clamp(brightness - 0.65, 0.0, 0.7);
        float contribution = max(brightness - 1.0, knee * knee / 2.8);
        return mix(c, c * contribution / max(brightness, 0.0001), uExtract);
      }
      void main() {
        vec3 c = sampleLight(vUv) * 0.227027;
        c += sampleLight(vUv + uDirection * 1.384615) * 0.316216;
        c += sampleLight(vUv - uDirection * 1.384615) * 0.316216;
        c += sampleLight(vUv + uDirection * 3.230769) * 0.070270;
        c += sampleLight(vUv - uDirection * 3.230769) * 0.070270;
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });
  const compositeMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uScene: { value: sceneTarget.texture },
      uBloom0: { value: levels[0].b.texture },
      uBloom1: { value: levels[1].b.texture },
      uBloom2: { value: levels[2].b.texture },
      uBloom3: { value: levels[3].b.texture },
      uStrength: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
    toneMapped: true,
    vertexShader: screenVertex,
    fragmentShader: `
      uniform sampler2D uScene;
      uniform sampler2D uBloom0;
      uniform sampler2D uBloom1;
      uniform sampler2D uBloom2;
      uniform sampler2D uBloom3;
      uniform float uStrength;
      varying vec2 vUv;
      void main() {
        vec4 base = texture2D(uScene, vUv);
        vec3 bloom = texture2D(uBloom0, vUv).rgb * 0.38;
        bloom += texture2D(uBloom1, vUv).rgb * 0.29;
        bloom += texture2D(uBloom2, vUv).rgb * 0.21;
        bloom += texture2D(uBloom3, vUv).rgb * 0.12;
        gl_FragColor = vec4(base.rgb + bloom * uStrength, base.a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const postScene = new THREE.Scene();
  const postCamera = new THREE.Camera();
  const postGeometry = new THREE.BufferGeometry();
  postGeometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  postGeometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
  const screen = new THREE.Mesh(postGeometry, blurMaterial);
  screen.frustumCulled = false;
  postScene.add(screen);
  const bufferSize = new THREE.Vector2();
  const savedViewport = new THREE.Vector4();
  const savedScissor = new THREE.Vector4();
  let width = 0, screenHeight = 0;
  let clock = 0;
  let nextStrike = random(0.15, 0.65);
  let age = Infinity;
  let pulses = [];
  let disposed = false;

  function startStrike() {
    buildBolt();
    age = 0;
    pulses = [{ time: 0.023, power: 1, decay: 31 }];
    let at = random(0.085, 0.15);
    const count = Math.floor(random(2, 5));
    for (let i = 0; i < count; i++) {
      pulses.push({ time: at, power: random(0.48, 1.1), decay: random(25, 47) });
      at += random(0.055, 0.145);
    }
    nextStrike = clock + random(3.5, 7.0);
  }

  function update(dt, t) {
    if (disposed) return;
    // dt drives the sequence, so a host's absolute time origin is irrelevant.
    const delta = Number.isFinite(dt) ? Math.max(0, dt) : 0;
    clock += delta;
    if (clock >= nextStrike) startStrike();
    else age += delta;

    let power = 0;
    for (const pulse of pulses) {
      const elapsed = age - pulse.time;
      if (elapsed >= 0) {
        const attack = Math.min(1, elapsed / 0.0025);
        power += pulse.power * attack * Math.exp(-elapsed * pulse.decay);
      }
    }
    const leader = age < 0.023 ? 0.1 : 0;
    const afterglow = Number.isFinite(age) && age >= 0.023 ? 0.045 * Math.exp(-age * 5) : 0;
    boltUniforms.uFlash.value = power + leader + afterglow;
    boltUniforms.uReveal.value = Math.min(1.04, age / 0.021);
    if (bolt) bolt.visible = age < 1.5;
    impactUniforms.uPower.value = power + afterglow;
    impactUniforms.uAge.value = Number.isFinite(age) ? age : 10;
    impact.visible = age < 1.2;
    streetLight.intensity = power * 1250 * scale * scale;
    channelLight.intensity = power * 11500 * scale * scale;
    skyLight.intensity = power * 3.6;
    compositeMaterial.uniforms.uStrength.value = Math.min(1, (power + afterglow) * 7) * 0.95;
  }

  function render() {
    if (disposed) return;
    // During the long dark intervals the host's original render path is exact.
    if (age > 1.5 || !Number.isFinite(age)) {
      renderer.render(scene, camera);
      return;
    }
    const destination = renderer.getRenderTarget();
    // A host rendering into its own target owns its subsequent post-processing.
    if (destination) {
      renderer.render(scene, camera);
      return;
    }
    renderer.getDrawingBufferSize(bufferSize);
    const w = Math.max(1, Math.floor(bufferSize.x));
    const h = Math.max(1, Math.floor(bufferSize.y));
    if (width !== w || screenHeight !== h) {
      width = w;
      screenHeight = h;
      sceneTarget.setSize(w, h);
      for (let i = 0; i < levels.length; i++) {
        const divisor = 2 ** (i + 1);
        levels[i].a.setSize(Math.max(1, Math.floor(w / divisor)), Math.max(1, Math.floor(h / divisor)));
        levels[i].b.setSize(levels[i].a.width, levels[i].a.height);
      }
    }
    boltUniforms.uPixel.value = 1 / h;
    const autoClear = renderer.autoClear;
    const scissorTest = renderer.getScissorTest();
    renderer.getViewport(savedViewport);
    renderer.getScissor(savedScissor);
    try {
      renderer.autoClear = true;
      renderer.setScissorTest(false);
      renderer.setRenderTarget(sceneTarget);
      renderer.render(scene, camera);
      screen.material = blurMaterial;
      let source = sceneTarget.texture;
      for (let i = 0; i < levels.length; i++) {
        const level = levels[i];
        blurMaterial.uniforms.uSource.value = source;
        blurMaterial.uniforms.uExtract.value = i === 0 ? 1 : 0;
        blurMaterial.uniforms.uDirection.value.set(1 / level.a.width, 0);
        renderer.setRenderTarget(level.a);
        renderer.render(postScene, postCamera);
        blurMaterial.uniforms.uSource.value = level.a.texture;
        blurMaterial.uniforms.uExtract.value = 0;
        blurMaterial.uniforms.uDirection.value.set(0, 1 / level.a.height);
        renderer.setRenderTarget(level.b);
        renderer.render(postScene, postCamera);
        source = level.b.texture;
      }
      screen.material = compositeMaterial;
      renderer.setRenderTarget(destination);
      renderer.setViewport(savedViewport);
      renderer.setScissor(savedScissor);
      renderer.setScissorTest(scissorTest);
      renderer.render(postScene, postCamera);
    } finally {
      renderer.setRenderTarget(destination);
      renderer.setViewport(savedViewport);
      renderer.setScissor(savedScissor);
      renderer.setScissorTest(scissorTest);
      renderer.autoClear = autoClear;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    scene.remove(root);
    if (bolt) bolt.geometry.dispose();
    boltMaterial.dispose();
    impact.geometry.dispose();
    impactMaterial.dispose();
    streetLight.dispose();
    channelLight.dispose();
    skyLight.dispose();
    sceneTarget.dispose();
    for (const level of levels) {
      level.a.dispose();
      level.b.dispose();
    }
    blurMaterial.dispose();
    compositeMaterial.dispose();
    postGeometry.dispose();
  }

  return { update, render, dispose };
}
