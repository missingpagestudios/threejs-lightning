// Layer 2: the sky flash.
// The bolt is a light source, not just a line. A point light at the channel
// (with shadows) lights the street from the strike side, the air and sky
// brighten so the skyline turns into a silhouette, the cloud base lights up
// from inside around the top of the bolt, and the rain catches the light.
import * as THREE from 'three';

const cloudFrag = /* glsl */`
  uniform vec3 uCenter;
  uniform float uFlash;
  uniform float uSeed;
  varying vec3 vW;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
  void main() {
    vec2 p = vW.xz;
    float r = length(p - uCenter.xz);
    float n = fbm(p * 0.012 + uSeed);
    float n2 = fbm(p * 0.035 - uSeed * 1.7);
    float shape = smoothstep(0.35, 0.85, n * 0.75 + n2 * 0.45);
    float fall = exp(-r / 140.0) + 0.25 * exp(-r / 420.0);
    vec3 col = vec3(0.55, 0.62, 0.95) * shape * fall * uFlash * 1.5;
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createFlash({ scene, station, strikePoint }) {
  const baseBg = scene.background.clone();
  const baseFog = scene.fog.color.clone();
  const flashSky = new THREE.Color(0x5b6fa8);
  const hemiBase = station.hemi.intensity;
  const rainBase = station.rain.material.opacity;
  const rainColBase = station.rain.material.color.clone();

  // The strike light sits partway up the channel so facades get lit from the strike side.
  const light = new THREE.PointLight(0xd6defe, 0, 0, 2);
  light.castShadow = true;
  light.shadow.mapSize.set(1024, 1024);
  light.shadow.camera.near = 0.5;
  light.shadow.camera.far = 260;
  light.shadow.bias = -0.002;
  light.shadow.autoUpdate = false;
  scene.add(light);

  // Shadows from the flash: buildings, poles and lamps cast; the road and walls catch.
  scene.traverse((o) => {
    if (o.isMesh && o.name !== 'clouds') { o.castShadow = true; o.receiveShadow = true; }
  });

  // Lit cloud base (additive, black when there is no flash).
  const cloudMat = new THREE.ShaderMaterial({
    vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix*vec4(position,1.0); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }',
    fragmentShader: cloudFrag,
    uniforms: { uCenter: { value: new THREE.Vector3() }, uFlash: { value: 0 }, uSeed: { value: 0 } },
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
  const cloud = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400), cloudMat);
  cloud.rotation.x = Math.PI / 2;
  cloud.position.y = 75;
  cloud.renderOrder = 5;
  scene.add(cloud);

  const tmp = new THREE.Color();
  return {
    light,
    /** near: flash from a close strike (0..1+), far: from distant ones (sky only). */
    update(near, far, boltTop, lightPos) {
      const sky = Math.min(1.4, near + far * 0.5);
      tmp.copy(baseBg).lerp(flashSky, Math.min(0.6, sky * 0.55));
      scene.background.copy(tmp);
      scene.fog.color.copy(baseFog).lerp(flashSky, Math.min(0.28, sky * 0.25));
      station.hemi.intensity = hemiBase + near * 0.35 + far * 0.15;
      light.intensity = near * 1000;
      if (lightPos) light.position.copy(lightPos);
      light.shadow.autoUpdate = near > 0.02;
      if (light.shadow.autoUpdate) light.shadow.needsUpdate = true;
      cloudMat.uniforms.uFlash.value = sky;
      if (boltTop) cloudMat.uniforms.uCenter.value.copy(boltTop);
      station.rain.material.opacity = rainBase + near * 0.5;
      station.rain.material.color.copy(rainColBase).lerp(new THREE.Color(1, 1, 1), Math.min(1, near));
    },
    reseed(r) { cloudMat.uniforms.uSeed.value = r * 100; },
  };
}
