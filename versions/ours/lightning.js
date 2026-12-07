// Our lightning, built up in layers. ?L=1..7 turns on layers 1 through L:
//   1 bolt   2 sky flash   3 glow (bloom)   4 sparks   5 road crack
//   6 wet-road reflection   7 thunder + camera shake
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { buildBolt, boltMesh, strokeTimeline } from './bolt.js';
import { createFlash } from './flash.js';
import { createImpact } from './impact.js';
import { createCrack } from './crack.js';
import { thunder, thunderDelay, loadThunder } from './thunder.js';

export const LAYERS = ['bolt', 'sky flash', 'glow', 'sparks', 'road crack', 'wet reflection', 'thunder'];

export function createLightning({ scene, camera, renderer, strikePoint, station, params }) {
  const L = Number(params?.get('L') ?? 7);
  const on = (n) => L >= n;
  const rnd = Math.random; // effects (sparks, cracks): fine to vary
  // Each strike gets its own seeded random, so the bolt shape and timing are
  // identical whichever layers are on (the layer-by-layer shots line up).
  const seeded = (a) => () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const seed = Number(params?.get('seed') ?? 7);
  let strikeIndex = 0;

  // ---- strike schedule: close strikes on the road, distant ones over the skyline ----
  const schedule = (params?.get('strikes') ?? '0.4:n,2.9:f,5.6:n,8.4:f,10.9:n,13.6:f,16.2:n,19:f,21.6:n,24.4:f,27:n,29.8:f')
    .split(',').map((s) => { const [t, k] = s.split(':'); return { t: Number(t), near: k !== 'f' }; });
  const active = [];
  const strikesForAudio = [];

  if (station?.clouds) station.clouds.visible = false; // our lit cloud layer replaces the flat one
  const flash = on(2) ? createFlash({ scene, station, strikePoint }) : null;
  const impact = on(4) ? createImpact({ scene }) : null;
  const crack = on(5) ? createCrack({ scene }) : null;

  let composer = null;
  if (on(3)) {
    const size = renderer.getSize(new THREE.Vector2());
    composer = new EffectComposer(renderer);
    composer.setSize(size.x, size.y);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(new UnrealBloomPass(size, 0.45, 0.45, 1.1));
    composer.addPass(new OutputPass());
  }

  // ---- live audio (needs a click: browsers block sound until the user interacts) ----
  // ?thunder=sounds/my-thunder.wav plays your own recording instead of the generated one.
  let audio = null, sample = null;
  if (on(7) && !params?.has('capture')) {
    addEventListener('pointerdown', async () => {
      audio ??= new AudioContext();
      const url = params.get('thunder');
      if (url) sample = await loadThunder(audio, url).catch(() => null);
    }, { once: true });
  }

  const shakeOff = new THREE.Vector3();
  let shake = 0;
  let clock = 0;

  function startStrike(near) {
    const rnd = seeded(seed * 7919 + (strikeIndex++) * 104729);
    let top, ground, power;
    if (near) {
      ground = strikePoint.clone().add(new THREE.Vector3((rnd() - 0.5) * 3, 0, (rnd() - 0.5) * 6));
      top = ground.clone().add(new THREE.Vector3((rnd() - 0.5) * 50, 105, -10 - rnd() * 40));
      power = 1;
    } else {
      const side = rnd() < 0.5 ? -1 : 1;
      ground = new THREE.Vector3(side * (5 + rnd() * 45), 0, -650 - rnd() * 250);
      top = ground.clone().add(new THREE.Vector3((rnd() - 0.5) * 160, 300, -50));
      power = 0.6;
    }
    const bolt = buildBolt(top, ground, rnd, { leaderSpeed: near ? 900 : 2600 });
    const opts = near ? {} : { coreWidth: 1.1, glowWidth: 12 };
    const mesh = boltMesh(bolt, camera, renderer, opts);
    scene.add(mesh);
    const mirror = near && on(6) ? boltMesh(bolt, camera, renderer, { ...opts, mirror: true }) : null;
    if (mirror) scene.add(mirror);
    const tl = strokeTimeline(bolt.contact, rnd, power);
    const distance = ground.distanceTo(camera.position);
    const s = { near, bolt, mesh, mirror, tl, age: 0, hit: false, distance, thundered: false, ground, top };
    active.push(s);
    strikesForAudio.push({ t: clock + bolt.contact, distance, power: near ? 1 : 0.8 });
    flash?.reseed(rnd());
  }

  return {
    layers: LAYERS.slice(0, L),
    strikes: strikesForAudio,
    /** When each thunder lands (seconds on the lab clock), for laying sound in a video edit. */
    thunderTimes: () => strikesForAudio.map((s) => ({ at: s.t + thunderDelay(s.distance), distance: Math.round(s.distance), near: s.distance < 150 })),
    update(dt) {
      clock += dt;
      while (schedule.length && schedule[0].t <= clock) startStrike(schedule.shift().near);

      let nearFlash = 0, farFlash = 0, contactGlow = 0, lightPos = null, boltTop = null;
      for (let i = active.length - 1; i >= 0; i--) {
        const s = active[i];
        s.age += dt;
        const t = s.age;
        for (const m of [s.mesh, s.mirror]) {
          if (!m) continue;
          const u = m.material.uniforms;
          u.uLeader.value = s.tl.leader(t);
          u.uLeaderGlow.value = s.tl.leaderGlow(t);
          u.uMain.value = s.tl.main(t);
          u.uBranch.value = s.tl.branch(t);
        }
        const f = s.tl.flash(t);
        if (s.near) {
          if (f > nearFlash) { nearFlash = f; boltTop = s.top; lightPos = s.ground.clone().lerp(s.top, 0.12); }
          contactGlow = Math.max(contactGlow, s.tl.main(t) * 0.6);
          if (!s.hit && t >= s.tl.contact) {
            s.hit = true;
            impact?.burst(s.ground, Math.random);
            crack?.strike(s.ground, Math.random);
          }
        } else if (f > farFlash) { farFlash = f; boltTop ??= s.top; }
        // Thunder lands distance / 343 s after the return stroke.
        if (on(7) && !s.thundered && t >= s.tl.contact + thunderDelay(s.distance)) {
          s.thundered = true;
          shake = Math.max(shake, s.near ? 1 : 0.35);
          if (audio) thunder(audio, audio.currentTime, s.distance, s.near ? 1 : 0.8, sample);
        }
        if (s.tl.done(t)) {
          scene.remove(s.mesh); s.mesh.geometry.dispose(); s.mesh.material.dispose();
          if (s.mirror) { scene.remove(s.mirror); s.mirror.material.dispose(); }
          active.splice(i, 1);
        }
      }

      flash?.update(nearFlash, farFlash, boltTop, lightPos);
      impact?.update(dt, contactGlow);
      crack?.update(dt, nearFlash);
      if (composer) renderer.toneMappingExposure = 1 + nearFlash * 0.1;

      // Camera shake when the thunder arrives: a kick, then a fading rumble.
      if (on(7)) {
        shake *= Math.exp(-dt / 0.55);
        const a = shake * 0.06;
        camera.position.sub(shakeOff);
        shakeOff.set(Math.sin(clock * 47) * a + Math.sin(clock * 23) * a * 0.6, Math.sin(clock * 53 + 1) * a * 0.8, 0);
        camera.position.add(shakeOff);
      }
    },
    render: composer ? () => composer.render() : undefined,
  };
}
