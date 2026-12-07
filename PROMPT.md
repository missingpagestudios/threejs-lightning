Write a lightning effect for a three.js (r185) scene.

You get an existing night city street in the rain (camera, lights, buildings and rain are already there). Write one ES module, `lightning.js`, that exports:

    export function createLightning({ THREE, scene, camera, renderer, strikePoint }) { ... return { update(dt, t) { ... }, render /* optional */ }; }

- `strikePoint` is a THREE.Vector3 on the road where the lightning should hit.
- `update(dt, t)` is called every frame (seconds). If you need post-processing, return a `render()` function and it will be called instead of renderer.render(scene, camera).
- You may import from 'three' and 'three/addons/...'. No other dependencies, no external files or textures.
- Lightning should strike at strikePoint every few seconds, starting within the first second.

Make it look as good as you can. Write only lightning.js.
