// Sky dome, sea, sun/moon lighting and the golden-hour-to-night cycle.
import * as THREE from './three.module.min.js';
import { clamp, lerp, sm } from './util.js';
import { SEA_Y } from './track.js';

// Palette keyed on sun elevation in degrees.
const C = (h) => new THREE.Color(h);
const KEYS = [
  { e: 11, zen: C(0x2c5596), hor: C(0xffb777), sun: C(0xffc490), si: 5.2, hemi: 1.5, exp: 1.0 },
  { e: 4, zen: C(0x284884), hor: C(0xff9450), sun: C(0xff9a58), si: 4.4, hemi: 1.25, exp: 1.02 },
  { e: -1, zen: C(0x1f2f68), hor: C(0xf0683f), sun: C(0xff6030), si: 1.6, hemi: 0.95, exp: 1.08 },
  { e: -6, zen: C(0x0e1638), hor: C(0x5a3d70), sun: C(0xff5030), si: 0.0, hemi: 0.55, exp: 1.2 },
  { e: -15, zen: C(0x03050d), hor: C(0x0c1526), sun: C(0x000000), si: 0.0, hemi: 0.32, exp: 1.3 },
];

export const skyU = {
  uZen: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uGnd: { value: new THREE.Color() },
  uSunDir: { value: new THREE.Vector3() }, uSunCol: { value: new THREE.Color() }, uGlow: { value: 1 },
  uMoonDir: { value: new THREE.Vector3(-0.45, 0.42, -0.79).normalize() },
  uNight: { value: 0 }, uTime: { value: 0 },
  uFogCol: { value: new THREE.Color() }, uFogDen: { value: 0.0016 },
};

const NOISE = `
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn(p);p=p*2.03+7.1;a*=.5;}return s;}
`;

const skyMat = new THREE.ShaderMaterial({
  uniforms: skyU, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
  vertexShader: `varying vec3 vDir; void main(){ vDir=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
  fragmentShader: `
uniform vec3 uZen,uHor,uGnd,uSunDir,uSunCol,uMoonDir; uniform float uGlow,uNight,uTime; varying vec3 vDir;
${NOISE}
void main(){
  vec3 d=normalize(vDir); float y=d.y;
  vec3 col=mix(uHor,uZen,pow(clamp(y,0.,1.),.42));
  float sd=max(dot(d,uSunDir),0.);
  float az=max(dot(normalize(d.xz),normalize(uSunDir.xz)),0.);
  vec3 sunC=uSunCol*uGlow;
  col+=sunC*(pow(az,5.)*exp(-abs(y)*6.)*.5+pow(sd,22.)*.45+pow(sd,300.)*2.5);
  col+=sunC*smoothstep(.99955,.9998,sd)*30.;
  if(y>0.){
    vec2 cp=d.xz/(y+.14)*1.25+vec2(uTime*.003,0.);
    float c=fbm(cp)+.25*fbm(cp*3.1);
    float m=smoothstep(.56,.88,c)*smoothstep(0.,.1,y);
    float lit=pow(az,2.)*(1.-y);
    vec3 cc=mix(uZen*.55+uHor*.22,uHor*1.1+sunC*.45,.25+.75*lit);
    cc=mix(cc,cc*1.5,smoothstep(.7,1.,c)*lit);
    col=mix(col,cc,m*.85);
    vec3 p=d*240.; vec3 ip=floor(p); float r=h21(ip.xy+ip.z*17.3);
    float st=step(.9972,r)*smoothstep(.32,.0,length(fract(p)-.5))*smoothstep(.02,.3,y);
    col+=vec3(.9,.95,1.)*st*uNight*(1.-m)*(1.+3.*fract(r*91.7));
  }
  float md=max(dot(d,uMoonDir),0.);
  col+=vec3(.75,.85,1.)*uNight*(smoothstep(.99985,.99993,md)*6.+pow(md,600.)*.5+pow(md,30.)*.04);
  float ang=atan(d.x,-d.z);
  float ridge=.01+(.075*fbm(vec2(ang*3.2+2.,.5))+.02*fbm(vec2(ang*11.,5.)))*mix(.3,1.,smoothstep(.35,-.7,ang));
  vec3 far=mix(uHor,uZen,.35)*.42;
  col=mix(col,far,step(y,ridge)*.8);
  float ridge2=.004+.05*fbm(vec2(ang*5.+9.,2.5))*mix(.25,1.,smoothstep(.2,-.9,ang));
  col=mix(col,far*.55,step(y,ridge2)*.85);
  float cell=floor(ang*260.);
  float bh=(.003+.03*pow(h21(vec2(cell,3.)),3.))*smoothstep(.5,.05,abs(ang-.22));
  if(y<bh){
    col=mix(col,uHor*.1+uZen*.12,.92);
    vec2 w=vec2(fract(ang*260.)*4.,y*1700.);
    float on=step(.55,h21(floor(w)+cell))*step(.25,fract(w.x))*step(.35,fract(w.y));
    col+=vec3(1.,.72,.38)*on*(.1+uNight)*.7;
  }
  col=mix(col,uGnd,smoothstep(0.,-.03,y));
  gl_FragColor=vec4(col,1.);
}`,
});

const seaMat = new THREE.ShaderMaterial({
  uniforms: skyU, fog: false,
  vertexShader: `varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
  fragmentShader: `
uniform vec3 uZen,uHor,uSunDir,uSunCol,uMoonDir,uFogCol; uniform float uGlow,uNight,uTime,uFogDen; varying vec3 vW;
${NOISE}
float wv(vec2 p){ return vn(p*.11+vec2(uTime*.18,uTime*.07))+.5*vn(p*.31-vec2(uTime*.22,uTime*.31))+.25*vn(p*.9+vec2(uTime*.5,0.)); }
void main(){
  vec2 p=vW.xz; vec3 toC=cameraPosition-vW; float dist=length(toC); vec3 V=toC/dist;
  float e=.35; float h0=wv(p), hx=wv(p+vec2(e,0.))-h0, hz=wv(p+vec2(0.,e))-h0;
  float att=1.6/(1.+dist*.0022);
  vec3 N=normalize(vec3(-hx*att,.35,-hz*att));
  vec3 R=reflect(-V,N); R.y=abs(R.y)+.16; R=normalize(R);
  float wp=.75+.5*vn(p*.012+uTime*.01);
  vec3 sky=mix(uHor,uZen,pow(clamp(R.y,0.,1.),.36))*.8*wp;
  float sd=max(dot(R,uSunDir),0.);
  float az=max(dot(normalize(R.xz),normalize(uSunDir.xz)),0.);
  sky+=uSunCol*uGlow*pow(az,5.)*exp(-R.y*6.)*.5;
  vec3 spec=uSunCol*uGlow*(pow(sd,180.)*16.+pow(sd,26.)*1.1);
  float md=max(dot(R,uMoonDir),0.);
  spec+=vec3(.7,.8,1.)*uNight*(pow(md,300.)*3.+pow(md,40.)*.1);
  float fres=min(.04+.96*pow(1.-max(dot(V,N),0.),4.),.66);
  vec3 deep=mix(vec3(.008,.06,.1),uZen*.45,.5);
  vec3 col=mix(deep,sky,fres)+spec;
  float f=1.-exp(-uFogDen*uFogDen*dist*dist*.3);
  gl_FragColor=vec4(mix(col,uFogCol,f),1.);
}`,
});

export class Sky {
  constructor(scene, renderer) {
    this.scene = scene; this.renderer = renderer;
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), skyMat);
    this.dome.scale.setScalar(5000); this.dome.renderOrder = -10; this.dome.frustumCulled = false;
    scene.add(this.dome);
    this.sea = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2), seaMat);
    this.sea.position.y = SEA_Y; this.sea.frustumCulled = false;
    scene.add(this.sea);

    this.sun = new THREE.DirectionalLight(0xffffff, 4);
    this.sun.castShadow = true;
    const sh = this.sun.shadow;
    sh.mapSize.set(2048, 2048); sh.bias = -0.0006; sh.normalBias = 0.06;
    sh.camera.left = -60; sh.camera.right = 60; sh.camera.top = 90; sh.camera.bottom = -90; sh.camera.near = 10; sh.camera.far = 700;
    scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
    scene.add(this.hemi);
    scene.fog = new THREE.FogExp2(0x000000, 0.0016);

    // Environment cube for reflections: just the sky.
    this.envScene = new THREE.Scene();
    const d2 = new THREE.Mesh(this.dome.geometry, skyMat); d2.scale.setScalar(50); this.envScene.add(d2);
    this.cubeRT = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType });
    this.cubeCam = new THREE.CubeCamera(1, 100, this.cubeRT);
    scene.environment = this.cubeRT.texture;
    this.envKey = -99; this.night = 0; this.elev = 10; this.exposure = 1; this.tunnel = 0;
    this.tmp = { zen: C(0), hor: C(0), sun: C(0) };
    this.sunDir = skyU.uSunDir.value;
    this.setTime(0);
  }
  // t: 0 = golden hour, 1 = deep night.
  setTime(t) {
    this.t = clamp(t, 0, 1);
    const e = lerp(10.5, -15, Math.pow(this.t, 0.9)); this.elev = e;
    let i = 0; while (i < KEYS.length - 2 && e < KEYS[i + 1].e) i++;
    const a = KEYS[i], b = KEYS[i + 1], k = clamp((a.e - e) / (a.e - b.e), 0, 1);
    const p = this.tmp;
    p.zen.copy(a.zen).lerp(b.zen, k); p.hor.copy(a.hor).lerp(b.hor, k); p.sun.copy(a.sun).lerp(b.sun, k);
    this.si = lerp(a.si, b.si, k); this.hi = lerp(a.hemi, b.hemi, k); this.exposure = lerp(a.exp, b.exp, k);
    const er = e * Math.PI / 180, az = 0.5 + this.t * 0.25;
    this.sunDir.set(Math.sin(az) * Math.cos(er), Math.sin(er), -Math.cos(az) * Math.cos(er));
    this.night = sm(1, -9, e);
    skyU.uZen.value.copy(p.zen); skyU.uHor.value.copy(p.hor); skyU.uSunCol.value.copy(p.sun);
    skyU.uGlow.value = sm(-9, 0, e) * 0.9 + 0.1 * sm(-14, -9, e);
    skyU.uNight.value = this.night;
    skyU.uFogCol.value.copy(p.hor).lerp(p.zen, 0.3).multiplyScalar(0.92);
    skyU.uGnd.value.copy(skyU.uFogCol.value);
  }
  update(camPos, focus, time, tunnel, dt) {
    skyU.uTime.value = time;
    this.tunnel = tunnel;
    this.dome.position.copy(camPos);
    this.sea.position.set(Math.round(camPos.x / 50) * 50, SEA_Y, Math.round(camPos.z / 50) * 50);
    const p = this.tmp, out = 1 - tunnel;
    // Sun while it is up, a cool moon afterwards.
    if (this.si > 0.02) {
      this.sun.color.copy(p.sun); this.sun.intensity = this.si * out;
      this.sun.position.copy(focus).addScaledVector(this.sunDir, 300);
      this.sun.castShadow = this.elev > 1.2;
    } else {
      this.sun.color.setRGB(0.55, 0.68, 1.0); this.sun.intensity = 0.5 * this.night * out;
      this.sun.position.copy(focus).addScaledVector(skyU.uMoonDir.value, 300);
      this.sun.castShadow = false;
    }
    this.sun.target.position.copy(focus);
    this.hemi.color.copy(p.zen).lerp(p.hor, 0.45).lerp(NIGHT, this.night * 0.7).lerp(TUN, tunnel);
    this.hemi.groundColor.copy(p.hor).multiplyScalar(0.25).lerp(TUNG, tunnel);
    this.hemi.intensity = lerp(this.hi + this.night * 0.9, 1.5, tunnel);
    const fog = this.scene.fog;
    fog.color.copy(skyU.uFogCol.value);
    fog.density = skyU.uFogDen.value = lerp(0.00155, 0.0019, this.night);
    const key = Math.round(this.t * 60);
    if (key !== this.envKey) {
      this.envKey = key;
      this.cubeCam.update(this.renderer, this.envScene);
    }
  }
}
const NIGHT = new THREE.Color(0.2, 0.27, 0.45), TUN = new THREE.Color(1.0, 0.72, 0.42), TUNG = new THREE.Color(0.25, 0.18, 0.1);
