// Fills rows of the height field off the main thread.
import { NX, CELL, terrainHeight } from './heightfn.js';
self.onmessage = (e) => {
  const { z0, z1, id } = e.data, out = new Float32Array((z1 - z0) * NX);
  let k = 0;
  for (let j = z0; j < z1; j++) for (let i = 0; i < NX; i++) out[k++] = terrainHeight(i * CELL, j * CELL);
  self.postMessage({ id, z0, z1, buf: out }, [out.buffer]);
};
