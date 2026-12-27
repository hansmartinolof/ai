// Three stable shadow cascades for the key light plus one perspective map for the headlight.
// Only trees, sled and rider are drawn here; the snow shades itself from the height fields.
import * as THREE from './three.module.min.js';
import { U } from './gfx.js';
import { DEPTH_VERT } from './trees.js';

const BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
export class Shadows {
  constructor(renderer, Q) {
    this.r = renderer; this.Q = Q; const res = this.res = Q.shRes;
    this.splits = [0.4, 13, 62, Q.shFar]; this.RANGE = 700;
    this.depthMat = new THREE.ShaderMaterial({ vertexShader: DEPTH_VERT, fragmentShader: 'void main(){ gl_FragColor = vec4(1.); }', side: THREE.DoubleSide });
    const mk = (n) => { const rt = new THREE.WebGLRenderTarget(n, n, { format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }); rt.depthTexture = new THREE.DepthTexture(n, n, THREE.UnsignedIntType); rt.depthTexture.minFilter = rt.depthTexture.magFilter = THREE.NearestFilter; return rt; };
    this.c = [0, 1, 2].map(() => { const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.5, this.RANGE); cam.layers.set(1); return { rt: mk(res), cam, r: 1 }; });
    U.uSh0.value = this.c[0].rt.depthTexture; U.uSh1.value = this.c[1].rt.depthTexture; U.uSh2.value = this.c[2].rt.depthTexture;
    U.uShRange.value = this.RANGE - 0.5; U.uShRes.value = res; U.uShFade.value = Q.shFar;
    this.head = { rt: mk(1024), cam: new THREE.PerspectiveCamera(84, 1, 0.35, 120) }; this.head.cam.layers.set(1); U.uHeadSh.value = this.head.rt.depthTexture;
    this.lx = new THREE.Vector3(); this.ly = new THREE.Vector3(); this.ctr = new THREE.Vector3(); this.fwd = new THREE.Vector3(); this.tmp = new THREE.Vector3();
    this.frame = 0; this.cascades = 3;
  }
  setCascades(n) { this.cascades = n; U.uShFade.value = n > 2 ? this.Q.shFar : this.splits[2]; }
  // Cascade radii depend only on the widest field of view, so they never change while riding.
  fit(aspect, fovMax) {
    const th = Math.tan(fovMax * Math.PI / 360);
    for (let i = 0; i < 3; i++) {
      const n = this.splits[i], f = this.splits[i + 1], hh = f * th, hw = hh * aspect, cd = Math.min(f, (n + f) / 2 + (hh * hh + hw * hw) / (2 * (f - n)));
      const c = this.c[i]; c.cd = cd; c.r = Math.ceil(Math.sqrt((f - cd) * (f - cd) + hh * hh + hw * hw) * 1.04 * 10) / 10;
      c.cam.left = c.cam.bottom = -c.r; c.cam.right = c.cam.top = c.r; c.cam.updateProjectionMatrix();
    }
    U.uShW.value.set(this.c[0].r * 2, this.c[1].r * 2, this.c[2].r * 2);
  }
  renderDepth(scene, rt, cam) {
    const r = this.r; scene.overrideMaterial = this.depthMat; r.setRenderTarget(rt); r.clear(); r.render(scene, cam); scene.overrideMaterial = null;
  }
  update(scene, camera, L) {
    const f = this.frame++, every = this.Q.shEvery;
    this.lx.crossVectors(this.tmp.set(0, 1, 0), L).normalize(); this.ly.crossVectors(L, this.lx);
    camera.getWorldDirection(this.fwd);
    for (let i = 0; i < 3; i++) {
      if (i >= this.cascades || (i && (f + i) % every[i] !== 0)) continue;
      const c = this.c[i], tex = 2 * c.r / this.res;
      this.ctr.copy(camera.position).addScaledVector(this.fwd, c.cd);
      const sx = Math.round(this.ctr.dot(this.lx) / tex) * tex, sy = Math.round(this.ctr.dot(this.ly) / tex) * tex, sz = this.ctr.dot(L);
      const back = this.RANGE - c.r - 20;
      c.cam.position.set(0, 0, 0).addScaledVector(this.lx, sx).addScaledVector(this.ly, sy).addScaledVector(L, sz + back);
      c.cam.up.copy(this.ly); c.cam.lookAt(this.tmp.copy(c.cam.position).sub(L)); c.cam.updateMatrixWorld(true);
      this.renderDepth(scene, c.rt, c.cam);
      U['uShMat' + i].value.copy(BIAS).multiply(c.cam.projectionMatrix).multiply(c.cam.matrixWorldInverse);
    }
  }
  updateHead(scene, pos, dir) {
    const c = this.head.cam; c.position.copy(pos); c.up.set(0, 1, 0); c.lookAt(this.tmp.copy(pos).add(dir)); c.updateMatrixWorld(true);
    this.renderDepth(scene, this.head.rt, c);
    U.uHeadMat.value.copy(BIAS).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
  }
}
