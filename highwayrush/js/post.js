// HDR render pipeline: MSAA scene target, bloom pyramid, radial motion blur, ACES tone map and grade.
import * as THREE from './three.module.min.js';

const VS = `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }`;
const tri = new THREE.BufferGeometry();
tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
tri.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));

function pass(fs, uniforms, extra = {}) {
  return new THREE.ShaderMaterial(Object.assign({ vertexShader: VS, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false }, extra));
}

export class Post {
  constructor(renderer) {
    this.r = renderer;
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(tri, null); this.quad.frustumCulled = false;
    this.scene = new THREE.Scene(); this.scene.add(this.quad);
    this.type = THREE.HalfFloatType;
    this.levels = 5; this.w = 0; this.h = 0; this.samples = 4;
    this.mDown = pass(`uniform sampler2D t; uniform vec2 px; uniform float thr; varying vec2 vUv;
      void main(){ vec3 c=texture2D(t,vUv+px*vec2(-1,-1)).rgb+texture2D(t,vUv+px*vec2(1,-1)).rgb+texture2D(t,vUv+px*vec2(-1,1)).rgb+texture2D(t,vUv+px*vec2(1,1)).rgb; c*=.25;
      if(thr>0.){ float l=max(c.r,max(c.g,c.b)); c*=max(l-thr,0.)/max(l,1e-4); c=min(c,vec3(24.)); }
      gl_FragColor=vec4(c,1.); }`, { t: { value: null }, px: { value: new THREE.Vector2() }, thr: { value: 0 } });
    this.mUp = pass(`uniform sampler2D t; uniform vec2 px; varying vec2 vUv;
      void main(){ vec3 c=texture2D(t,vUv+px*vec2(-1,-1)).rgb+texture2D(t,vUv+px*vec2(1,-1)).rgb+texture2D(t,vUv+px*vec2(-1,1)).rgb+texture2D(t,vUv+px*vec2(1,1)).rgb;
      gl_FragColor=vec4(c*.25,1.); }`, { t: { value: null }, px: { value: new THREE.Vector2() } }, { blending: THREE.AdditiveBlending, transparent: true });
    this.u = {
      tScene: { value: null }, tBloom: { value: null }, uBlur: { value: 0 }, uBloom: { value: 0.09 }, uExposure: { value: 1 },
      uVig: { value: 0.55 }, uTime: { value: 0 }, uFade: { value: 0 }, uSat: { value: 1.08 }, uFlash: { value: 0 }, uCenter: { value: new THREE.Vector2(0.5, 0.42) },
    };
    this.mFinal = pass(`uniform sampler2D tScene,tBloom; uniform float uBlur,uBloom,uExposure,uVig,uTime,uFade,uSat,uFlash; uniform vec2 uCenter; varying vec2 vUv;
      vec3 aces(vec3 x){ return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
      float hh(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233))+uTime)*43758.5453); }
      void main(){
        vec2 dir=vUv-uCenter; float dl=length(dir); float n=hh(vUv*917.);
        float amt=uBlur*smoothstep(.16,.75,dl)*.075;
        vec3 c=vec3(0.);
        if(amt>.0005){ for(int i=0;i<8;i++){ float k=(float(i)+n)/8.; c+=texture2D(tScene,vUv-dir*amt*k).rgb; } c*=.125; }
        else c=texture2D(tScene,vUv).rgb;
        c+=texture2D(tBloom,vUv).rgb*uBloom;
        c*=uExposure;
        c=aces(c);
        float l=dot(c,vec3(.2126,.7152,.0722));
        c=mix(vec3(l),c,uSat);
        c+=vec3(-.014,.003,.022)*(1.-l)+vec3(.022,.008,-.016)*l;
        c=mix(c,c*c*(3.-2.*c),.22);
        c*=1.-uVig*pow(dl*1.2,2.6);
        c=pow(max(c,0.),vec3(1./2.2));
        c+=(n-.5)*.022;
        c=mix(c,vec3(1.),uFlash);
        c=mix(c,vec3(0.),uFade);
        gl_FragColor=vec4(c,1.);
      }`, this.u);
  }
  setSize(w, h, samples) {
    w = Math.max(64, Math.floor(w)); h = Math.max(64, Math.floor(h));
    if (w === this.w && h === this.h && samples === this.samples && this.rt) return;
    this.w = w; this.h = h; this.samples = samples;
    if (this.rt) { this.rt.dispose(); this.mips.forEach(m => m.dispose()); }
    const o = { type: this.type, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
    this.rt = new THREE.WebGLRenderTarget(w, h, Object.assign({}, o, { depthBuffer: true, samples }));
    this.mips = [];
    for (let i = 0, mw = w, mh = h; i < this.levels; i++) { mw = Math.max(2, mw >> 1); mh = Math.max(2, mh >> 1); this.mips.push(new THREE.WebGLRenderTarget(mw, mh, o)); }
  }
  blit(mat, target) { this.quad.material = mat; this.r.setRenderTarget(target); this.r.render(this.scene, this.cam); }
  render(scene, camera) {
    const r = this.r;
    r.setRenderTarget(this.rt); r.clear(); r.render(scene, camera);
    let src = this.rt;
    for (let i = 0; i < this.levels; i++) {
      const u = this.mDown.uniforms; u.t.value = src.texture; u.px.value.set(0.5 / src.width, 0.5 / src.height); u.thr.value = i === 0 ? 1.0 : 0;
      this.blit(this.mDown, this.mips[i]); src = this.mips[i];
    }
    r.autoClear = false;
    for (let i = this.levels - 1; i > 0; i--) {
      const u = this.mUp.uniforms; u.t.value = this.mips[i].texture; u.px.value.set(0.5 / this.mips[i].width, 0.5 / this.mips[i].height);
      this.blit(this.mUp, this.mips[i - 1]);
    }
    r.autoClear = true;
    this.u.tScene.value = this.rt.texture; this.u.tBloom.value = this.mips[0].texture;
    this.blit(this.mFinal, null);
  }
}
