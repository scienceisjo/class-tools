/* ============================================================
   J.A.R.V.I.S. — 3D 리액터 화면 (three.js)
   index.html 이 import('./reactor3d.js') 로 부른다.
   불러오지 못하거나 WebGL 이 없으면 index.html 의 2D 화면이 그대로 남는다.
   화면 상태는 body 의 class(standby · booting · on · widget · tmrend)를 보고 따라간다.
   ============================================================ */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const TAU=Math.PI*2;
const c01=v=>v<0?0:v>1?1:v;
const seg=(t,a,b)=>c01((t-a)/(b-a));
const ease=k=>k*k*(3-2*k);
const outBack=k=>{ const x=k-1; return 1+x*x*(2.9*x+1.9); };
const lerp=(a,b,k)=>a+(b-a)*k;

/* 화질 단계 — 느리면 스스로 한 칸씩 내려간다 */
const QUALITY=[
  {px:2.1e6,bloom:true ,msaa:4},   // 0 전부
  {px:1.3e6,bloom:true ,msaa:0},   // 1 빛 번짐만
  {px:0.95e6,bloom:false,msaa:0}   // 2 가볍게
];
const QKEY='jarvis-gfx-q';

/* 부팅 시간표(초) — index.html 의 sfx.boot() 와 부팅 로그 줄에 맞춘 값 */
const T={clamp:.70, gear:1.25, iris:1.80, coil:2.35, holo:2.90, full:3.45, flash:4.30};
const NC=12;                       // 코일 개수
const NB=8;                        // 조리개 날 개수

function canvasTex(w,h,paint,opt){
  const c=document.createElement('canvas'); c.width=w; c.height=h; paint(c.getContext('2d'),w,h);
  const t=new THREE.CanvasTexture(c); Object.assign(t,opt||{}); return t;
}

/* 회전체 — [반지름, 높이] 점들을 돌려 만든다. 모서리마다 작은 모따기를 넣어 빛이 걸리게 한다 */
function lathe(pts,segs,closed){
  const P=pts.map(p=>new THREE.Vector2(p[0],p[1])), out=[], e=.008, n=P.length;
  for(let i=0;i<n;i++){
    const b=P[i];
    if(!closed&&(i===0||i===n-1)){ out.push(b.clone()); continue; }
    const a=P[(i-1+n)%n], c=P[(i+1)%n];
    out.push(b.clone().add(a.clone().sub(b).setLength(e)), b.clone().add(c.clone().sub(b).setLength(e)));
  }
  if(closed) out.push(out[0].clone());
  const g=new THREE.LatheGeometry(out,segs||96); g.rotateX(Math.PI/2); return g;
}

/* 톱니 윤곽 */
function gearPoints(n,rRoot,rTip){
  const pts=[], s=TAU/n;
  for(let i=0;i<n;i++){ const a=i*s;
    for(const [k,r] of [[.2,rRoot],[.33,rTip],[.67,rTip],[.8,rRoot]]) pts.push(new THREE.Vector2(Math.cos(a+k*s)*r,Math.sin(a+k*s)*r));
  }
  return pts;
}
function extrude(shape,depth,bevel,curve){
  const g=new THREE.ExtrudeGeometry(shape,{depth,bevelEnabled:bevel>0,bevelThickness:bevel,bevelSize:bevel,bevelSegments:1,curveSegments:curve||48});
  g.translate(0,0,-depth/2); return g;
}

export async function start(opts){
  const canvas=opts.canvas, body=document.body;
  const renderer=new THREE.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance'});
  renderer.setClearColor(0x000000,1);
  renderer.toneMapping=THREE.ACESFilmicToneMapping; renderer.toneMappingExposure=1.05;

  const scene=new THREE.Scene();
  scene.fog=new THREE.FogExp2(0x000000,.022);
  const FOV=34, FIT_R=3.4, FRAC=.74;
  const camera=new THREE.PerspectiveCamera(FOV,1,.1,300);
  let camD=18, visW=10, wide=true;

  /* 금속에 비치는 주변 — 어두운 작업실에 긴 조명 몇 개. 정면은 어둡게 두어 금속이 하얗게 뜨지 않고,
     모서리에만 빛줄기가 걸리게 한다 */
  { const env=new THREE.Scene();
    env.add(new THREE.Mesh(new THREE.SphereGeometry(60,24,12),new THREE.MeshBasicMaterial({color:0x0e151a,side:THREE.BackSide})));
    const lamp=(w,h,d,x,y,z,color,k)=>{ const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),
      new THREE.MeshBasicMaterial({color:new THREE.Color(color).multiplyScalar(k)})); m.position.set(x,y,z); m.lookAt(0,0,0); env.add(m); };
    lamp(16,5,.4,  0, 16,  9,0xe4f0ff,7);      // 위쪽 긴 조명
    lamp(4,16,.4,-17,  3,  7,0x9fdcff,5);      // 왼쪽 푸른 조명
    lamp(3,12,.4, 17, -4,  5,0xffb066,5);      // 오른쪽 따뜻한 조명
    lamp(14,3,.4,  0,-15, 10,0x4fe3ff,2.5);    // 아래 푸른 띠
    lamp(3,3,.4,   7,  9, 18,0xffffff,3);      // 카메라 어깨 너머 작은 조명
    lamp(40,24,.4, 0,  0, 34,0x34444f,1);      // 카메라 뒤 어두운 벽 — 정면을 보는 면이 새까맣게 죽지 않게
    lamp(22,18,.4,-22,  3, 22,0x3c4d59,1.3);   // 왼쪽 앞 벽 — 대기 화면처럼 비스듬히 볼 때 정면이 비치는 곳
    const pm=new THREE.PMREMGenerator(renderer);
    scene.environment=pm.fromScene(env,.03).texture; pm.dispose(); }

  /* ---------- 재질 ---------- */
  const brushed=canvasTex(256,256,(g,w,h)=>{
    g.fillStyle='#bdbdbd'; g.fillRect(0,0,w,h); g.globalAlpha=.7;
    for(let y=0;y<h;y++){ const v=140+Math.random()*100|0; g.fillStyle='rgb('+v+','+v+','+v+')'; g.fillRect(0,y,w,1); }
    g.globalAlpha=.3;
    for(let i=0;i<600;i++){ const v=Math.random()*255|0; g.fillStyle='rgb('+v+','+v+','+v+')'; g.fillRect(Math.random()*w,Math.random()*h,20+Math.random()*90,1); }
  },{wrapS:THREE.RepeatWrapping,wrapT:THREE.RepeatWrapping});
  brushed.repeat.set(1,2);
  const winding=canvasTex(64,4,(g,w,h)=>{
    for(let x=0;x<w;x++){ const v=Math.round(128+120*Math.sin(x/w*TAU*8)); g.fillStyle='rgb('+v+','+v+','+v+')'; g.fillRect(x,0,1,h); }
  },{wrapS:THREE.RepeatWrapping,wrapT:THREE.RepeatWrapping});
  winding.repeat.set(2.2,1);
  const metal=(color,rough,o)=>new THREE.MeshStandardMaterial(Object.assign(
    {color,metalness:1,roughness:rough,roughnessMap:brushed,bumpMap:brushed,bumpScale:.5,side:THREE.DoubleSide,fog:false},o||{}));
  const M={
    steel:metal(0x9aa6af,.38), dark:metal(0x2a343b,.5), gun:metal(0x56626c,.4),
    chrome:metal(0xe6edf2,.16,{bumpMap:null}), gold:metal(0xd4a24a,.3),
    copper:metal(0xc97f4a,.36,{roughnessMap:null,bumpMap:winding,bumpScale:2.4}),
    blade:metal(0x8794a0,.34), fin:metal(0x78858f,.42)
  };
  const CY=new THREE.Color('#4fe3ff'), RED=new THREE.Color('#ff5470'), AMB=new THREE.Color('#ff9a3d'), tint=new THREE.Color();
  const glow=()=>new THREE.MeshBasicMaterial({color:0x000000,fog:false});
  const holoMat=(map,o)=>new THREE.MeshBasicMaterial(Object.assign(
    {map,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,fog:false,side:THREE.DoubleSide},o||{}));

  /* ---------- 리액터 ---------- */
  const rig=new THREE.Group(); scene.add(rig);
  const mesh=(g,m,parent)=>{ const o=new THREE.Mesh(g,m); (parent||rig).add(o); return o; };
  const inst=(g,m,list,parent)=>{                       // list: [x,y,z,rotZ]
    const o=new THREE.InstancedMesh(g,m,list.length), d=new THREE.Object3D();
    list.forEach((p,i)=>{ d.position.set(p[0],p[1],p[2]); d.rotation.set(0,0,p[3]||0); d.updateMatrix(); o.setMatrixAt(i,d.matrix); });
    (parent||rig).add(o); return o; };
  const polar=(r,a,z,rot)=>[Math.cos(a)*r,Math.sin(a)*r,z,rot==null?a:rot];

  // 뒤판 · 바깥 테
  mesh(lathe([[.02,-.24],[.95,-.24],[1,-.17],[1.38,-.17],[1.42,-.27],[1.9,-.27],[1.95,-.15],[2.4,-.15]],128,false),M.dark);
  mesh(lathe([[2.34,-.3],[2.68,-.3],[2.68,.12],[2.61,.22],[2.45,.22],[2.39,.14],[2.34,.14]],160,true),M.steel);
  inst(new THREE.CylinderGeometry(.055,.055,.05,6).rotateX(Math.PI/2),M.chrome,
    Array.from({length:NC},(_,i)=>polar(2.53,(i+.5)*TAU/NC,.24)));

  // 고정 장치가 드나드는 자리(90° · 210° · 330°)는 방열판을 비운다
  const CLAMP_A=[Math.PI/2,Math.PI*7/6,Math.PI*11/6];
  const fins=[];
  for(let i=0;i<60;i++){ const a=i*TAU/60;
    if(CLAMP_A.some(c=>Math.abs(Math.atan2(Math.sin(a-c),Math.cos(a-c)))<.17)) continue;
    fins.push(polar(2.14,a,-.04)); }
  inst(new THREE.BoxGeometry(.3,.03,.2),M.fin,fins);

  // 빛나는 관 12토막 + 구리 코일 + 죔쇠
  const step=TAU/NC, tubes=[];
  const tubeG=new THREE.TorusGeometry(1.62,.15,16,20,step);
  const COIL=.25, coilG=new THREE.TorusGeometry(1.62,.2,20,14,COIL);
  const collarG=new THREE.TorusGeometry(1.62,.215,14,2,.035);
  for(let i=0;i<NC;i++){
    const t=mesh(tubeG,glow()); t.rotation.z=i*step; tubes.push(t);
    const mid=(i+.5)*step;
    mesh(coilG,M.copper).rotation.z=mid-COIL/2;
    mesh(collarG,M.steel).rotation.z=mid-COIL/2-.035;
    mesh(collarG,M.steel).rotation.z=mid+COIL/2;
  }
  const joints=Array.from({length:NC},(_,i)=>i*step);
  inst(new THREE.BoxGeometry(.6,.15,.5),M.steel,joints.map(a=>polar(1.63,a,0)));
  inst(new THREE.BoxGeometry(.34,.17,.05),M.gold,joints.map(a=>polar(1.63,a,.27)));
  inst(new THREE.CylinderGeometry(.035,.035,.05,6).rotateX(Math.PI/2),M.chrome,
    joints.flatMap(a=>[polar(1.4,a,.26),polar(1.86,a,.26)]));

  // 고정 장치 3개 — 부팅 때 안쪽으로 밀려 들어가 물린다
  const clamps=CLAMP_A.map(a=>{
    const g=new THREE.Group(); g.rotation.z=a; rig.add(g);
    const head=new THREE.Group(); g.add(head);
    mesh(new THREE.BoxGeometry(.2,.34,.46),M.steel,head);
    mesh(new THREE.BoxGeometry(.1,.08,.5),M.gold,head).position.set(-.13,.12,0);
    mesh(new THREE.BoxGeometry(.1,.08,.5),M.gold,head).position.set(-.13,-.12,0);
    mesh(new THREE.CylinderGeometry(.05,.05,.36,16).rotateZ(Math.PI/2),M.chrome,head).position.x=.26;
    const led=mesh(new THREE.CircleGeometry(.032,16),glow(),head); led.position.z=.232;
    return {head,led,v:0};
  });

  // 구멍 뚫린 고리 뒤에 빛띠 — 고리가 돌면 구멍으로 빛이 깜빡인다
  const strip=mesh(new THREE.RingGeometry(1.285,1.355,128),glow()); strip.position.z=0;
  { const sh=new THREE.Shape(); sh.absarc(0,0,1.378,0,TAU,false);
    const hole=new THREE.Path(); hole.absarc(0,0,1.262,0,TAU,true); sh.holes.push(hole);
    for(let i=0;i<40;i++){ const a=i*TAU/40, w=.042, p=new THREE.Path();
      p.moveTo(Math.cos(a-w)*1.295,Math.sin(a-w)*1.295); p.lineTo(Math.cos(a+w)*1.295,Math.sin(a+w)*1.295);
      p.lineTo(Math.cos(a+w)*1.345,Math.sin(a+w)*1.345); p.lineTo(Math.cos(a-w)*1.345,Math.sin(a-w)*1.345); p.closePath();
      sh.holes.push(p); }
    var encoder=mesh(extrude(sh,.04,.006,96),M.dark); encoder.position.z=.07; }

  // 안쪽 톱니 고리 + 작은 톱니바퀴 3개
  const N_RING=60, N_PIN=9;
  { const sh=new THREE.Shape(); sh.absarc(0,0,1.24,0,TAU,false);
    sh.holes.push(new THREE.Path(gearPoints(N_RING,1.06,.99)));
    for(let i=0;i<12;i++){ const a=(i+.5)*TAU/12, p=new THREE.Path(); p.absarc(Math.cos(a)*1.165,Math.sin(a)*1.165,.036,0,TAU,true); sh.holes.push(p); }
    var ringGear=mesh(extrude(sh,.1,.01,96),M.gun); ringGear.position.z=.17; }
  const pinG=extrude(new THREE.Shape(gearPoints(N_PIN,.122,.188)),.09,.008);
  const pinions=[Math.PI/6,Math.PI*5/6,Math.PI*3/2].map(a=>{
    const g=new THREE.Group(); g.position.set(Math.cos(a)*.871,Math.sin(a)*.871,.17); rig.add(g);
    const w=mesh(pinG,M.steel,g);
    mesh(new THREE.CylinderGeometry(.06,.06,.22,20).rotateX(Math.PI/2),M.chrome,g);
    mesh(new THREE.CylinderGeometry(.03,.03,.24,6).rotateX(Math.PI/2),M.gold,g);
    return {w,a};
  });

  // 가운데 — 빛을 내는 판, 돌아가는 날개, 조리개
  const emitTex=canvasTex(512,512,(g,w,h)=>{
    g.fillStyle='#fff'; g.fillRect(0,0,w,h); g.translate(w/2,h/2);
    g.strokeStyle='rgba(0,0,0,.55)'; g.lineWidth=5;
    for(const r of [70,128,186,236]){ g.beginPath(); g.arc(0,0,r,0,TAU); g.stroke(); }
    g.lineWidth=3; for(let i=0;i<36;i++){ const a=i*TAU/36; g.beginPath(); g.moveTo(Math.cos(a)*128,Math.sin(a)*128); g.lineTo(Math.cos(a)*250,Math.sin(a)*250); g.stroke(); }
    const gr=g.createRadialGradient(0,0,0,0,0,256); gr.addColorStop(0,'rgba(0,0,0,0)'); gr.addColorStop(.75,'rgba(0,0,0,.12)'); gr.addColorStop(1,'rgba(0,0,0,.6)');
    g.fillStyle=gr; g.fillRect(-256,-256,512,512);
  },{colorSpace:THREE.SRGBColorSpace});
  const emitter=mesh(new THREE.CircleGeometry(.66,64),new THREE.MeshBasicMaterial({map:emitTex,color:0x000000,fog:false})); emitter.position.z=-.12;
  const rotor=new THREE.Group(); rotor.position.z=-.05; rig.add(rotor);
  inst(new THREE.BoxGeometry(.48,.05,.05),M.steel,Array.from({length:6},(_,i)=>polar(.37,i*TAU/6,0)),rotor);
  mesh(new THREE.CylinderGeometry(.14,.14,.1,32).rotateX(Math.PI/2),M.chrome,rotor);
  mesh(lathe([[.56,-.03],[.64,-.03],[.64,.03],[.56,.03]],64,true),M.gun,rotor);
  const hubCap=mesh(new THREE.CircleGeometry(.07,24),glow(),rotor); hubCap.position.z=.052;

  const blades=[];
  { const a=TAU/NB/2-.028, r0=.075, R=.66, sw=.85, P=[];        // 날 옆선을 소용돌이로 굽힌다
    const off=r=>sw*(1-r/R);
    for(let k=0;k<=10;k++){ const r=lerp(r0,R,k/10); P.push(new THREE.Vector2(Math.cos(-a+off(r))*r,Math.sin(-a+off(r))*r)); }
    for(let k=1;k<=8;k++){ const t=lerp(-a,a,k/8); P.push(new THREE.Vector2(Math.cos(t)*R,Math.sin(t)*R)); }
    for(let k=9;k>=0;k--){ const r=lerp(r0,R,k/10); P.push(new THREE.Vector2(Math.cos(a+off(r))*r,Math.sin(a+off(r))*r)); }
    const g=extrude(new THREE.Shape(P),.03,.006);
    for(let i=0;i<NB;i++){ const grp=new THREE.Group(); grp.position.z=.035; rig.add(grp);
      blades.push({grp,m:mesh(g,M.blade,grp),a:i*TAU/NB}); } }
  mesh(lathe([[.6,.09],[.71,.09],[.71,.16],[.685,.2],[.625,.2],[.6,.16]],96,true),M.steel);

  /* ---------- 홀로그램 고리 ---------- */
  const holoTex=(S,paint)=>canvasTex(1024,1024,(g,w)=>{ g.translate(w/2,w/2); g.strokeStyle='#fff'; g.fillStyle='#fff'; paint(g,w/2/S); },
    {colorSpace:THREE.SRGBColorSpace,anisotropy:4});
  const arc=(g,r,a0,a1,lw)=>{ g.lineWidth=lw; g.beginPath(); g.arc(0,0,r,a0,a1); g.stroke(); };
  const holo=[
    {S:3.45,z:.55,sp:.08,op:.95,paint:(g,k)=>{                          // 눈금 + 각도 숫자
      g.globalAlpha=.75; arc(g,2.86*k,0,TAU,1.5); g.globalAlpha=1; g.lineWidth=1.6;
      for(let i=0;i<180;i++){ const a=i*TAU/180, r1=(i%15===0?3.1:i%5===0?3.06:3.0)*k;
        g.beginPath(); g.moveTo(Math.cos(a)*2.95*k,Math.sin(a)*2.95*k); g.lineTo(Math.cos(a)*r1,Math.sin(a)*r1); g.stroke(); }
      g.font='21px Consolas,"SF Mono",monospace'; g.textAlign='center'; g.textBaseline='middle';
      for(let i=0;i<12;i++){ g.save(); g.rotate(i*TAU/12); g.translate(0,-3.26*k); g.fillText(String(i*30).padStart(3,'0'),0,0); g.restore(); } }},
    {S:3.45,z:.95,sp:-.14,op:.85,paint:(g,k)=>{                         // 굵은 호 둘 + 끊어진 띠
      g.lineCap='round'; arc(g,2.78*k,-1.75,-.7,5); arc(g,2.78*k,1.39,2.44,5); g.lineCap='butt';
      g.globalAlpha=.3; g.setLineDash([66,14,22,14,8,14]); arc(g,2.68*k,0,TAU,9); g.setLineDash([]); g.globalAlpha=1;
      for(let i=0;i<3;i++){ g.save(); g.rotate(i*TAU/3+.5); g.beginPath(); g.moveTo(0,-2.9*k); g.lineTo(-7,-2.9*k-13); g.lineTo(7,-2.9*k-13); g.closePath(); g.fill(); g.restore(); } }},
    {S:3.95,z:-.7,sp:.03,op:.55,paint:(g,k)=>{                          // 뒤쪽 방사선 + 점선
      g.globalAlpha=.6; g.lineWidth=1.6;
      for(let i=0;i<12;i++){ const a=i*TAU/12; g.beginPath(); g.moveTo(Math.cos(a)*2.78*k,Math.sin(a)*2.78*k); g.lineTo(Math.cos(a)*3.8*k,Math.sin(a)*3.8*k); g.stroke(); }
      g.globalAlpha=.8; g.setLineDash([2,10]); arc(g,3.62*k,0,TAU,3); }},
    {S:2.3,z:.5,sp:.22,op:.6,paint:(g,k)=>{                             // 방열판 앞에 뜬 가는 호
      arc(g,2.06*k,.2,1.5,2); arc(g,2.06*k,2.3,3.6,2); arc(g,2.06*k,4.4,5.7,2);
      g.globalAlpha=.5; g.setLineDash([3,7]); arc(g,2.14*k,0,TAU,2); }}
  ].map(h=>{ const m=mesh(new THREE.PlaneGeometry(h.S*2,h.S*2),holoMat(holoTex(h.S,h.paint))); m.position.z=h.z; return Object.assign(h,{m}); });

  /* ---------- 배경 ---------- */
  const dotTex=canvasTex(64,64,g=>{ const gr=g.createRadialGradient(32,32,0,32,32,32);
    gr.addColorStop(0,'rgba(255,255,255,1)'); gr.addColorStop(.35,'rgba(255,255,255,.5)'); gr.addColorStop(1,'rgba(255,255,255,0)');
    g.fillStyle=gr; g.fillRect(0,0,64,64); },{colorSpace:THREE.SRGBColorSpace});
  const halo=new THREE.Mesh(new THREE.PlaneGeometry(17,17),holoMat(dotTex,{opacity:0})); halo.position.z=-1.6; rig.add(halo);

  const shocks=Array.from({length:7},()=>{ const m=new THREE.Mesh(new THREE.RingGeometry(.975,1,128),holoMat(null,{opacity:0}));
    m.position.z=-.9; m.visible=false; rig.add(m); return {m,a:0,r:1}; });
  function ring(a){ const s=shocks.find(q=>q.a<=0)||shocks[0]; s.a=a||.5; s.r=1; s.m.visible=true; }

  const NP=300, pPos=new Float32Array(NP*3), pSeed=[];
  for(let i=0;i<NP;i++) pSeed.push({x:(Math.random()-.5)*46,y:(Math.random()-.5)*26,z:-15+Math.random()*19,v:.2+Math.random()*.8});
  const pGeo=new THREE.BufferGeometry(); pGeo.setAttribute('position',new THREE.BufferAttribute(pPos,3));
  const pMat=new THREE.PointsMaterial({map:dotTex,size:.16,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,color:CY,opacity:.5});
  const points=new THREE.Points(pGeo,pMat); points.frustumCulled=false; scene.add(points);

  const grids=[[-5.6,.16],[5.6,.07]].map(([y,op])=>{ const g=new THREE.GridHelper(140,70,0x4fe3ff,0x4fe3ff);
    g.position.set(0,y,-30); g.material.transparent=true; g.material.opacity=op; g.material.depthWrite=false; scene.add(g); return {g,op}; });

  /* ---------- 빛 ---------- */
  const key=new THREE.DirectionalLight(0xdcecff,1.3); key.position.set(-4,6,8); scene.add(key);
  const rim=new THREE.DirectionalLight(0xffb060,.9); rim.position.set(7,-3,3); scene.add(rim);
  // 가운데 빛이 앞면에 번지는 것을 흉내 낸다. 금속 가까이에 센 빛을 두면 반사광이 화면 전체로 번져 버리므로 멀리, 약하게 둔다
  const coreLight=new THREE.PointLight(0x4fe3ff,0,16,2); coreLight.position.set(0,0,2.4); rig.add(coreLight);

  /* ---------- 그리기 준비 ---------- */
  let composer=null, bloom=null, level=0, auto=true;
  function applyQuality(){
    const q=QUALITY[level], w=Math.max(1,canvas.clientWidth||innerWidth), h=Math.max(1,canvas.clientHeight||innerHeight);
    const pr=Math.min(devicePixelRatio||1,Math.sqrt(q.px/(w*h)));
    renderer.setPixelRatio(pr); renderer.setSize(w,h,false);
    if(composer){ composer.dispose(); composer=null; bloom=null; }
    if(q.bloom){
      const rt=new THREE.WebGLRenderTarget(Math.round(w*pr),Math.round(h*pr),{type:THREE.HalfFloatType,samples:q.msaa});
      composer=new EffectComposer(renderer,rt); composer.setPixelRatio(pr); composer.setSize(w,h);
      composer.addPass(new RenderPass(scene,camera));
      bloom=new UnrealBloomPass(new THREE.Vector2(w,h),.5,.45,1.25); composer.addPass(bloom);
      composer.addPass(new OutputPass());
    }
    const asp=w/h; camera.aspect=asp;
    camD=FIT_R/(FRAC*Math.tan(FOV*Math.PI/360)*Math.min(1,asp));
    visW=2*camD*Math.tan(FOV*Math.PI/360)*asp; wide=asp>1.35&&w>=900;
    camera.updateProjectionMatrix();
  }
  addEventListener('resize',()=>{ if(api.on) applyQuality(); });

  /* ---------- 상태 ---------- */
  // tl 은 상태가 바뀐 뒤 실제로 흐른 시간 — 화면이 느려도 소리와 어긋나지 않는다
  let mode='idle', tl=0, t0=performance.now(), cur='', alarmOn=false, flashed=false, opened=false;
  const S={power:0,spin:0,iris:0,holo:0,view:0,side:0,alarm:0,flash:0,coil:new Array(NC).fill(0)};
  const A={power:0,spin:0,iris:0,holo:0,view:0,side:0,coil:i=>0,clamp:i=>0};
  function readPhase(){ const c=body.classList; return c.contains('booting')?'boot':c.contains('on')?'on':c.contains('standby')?'idle':'gate'; }
  function sync(){
    alarmOn=body.classList.contains('tmrend');
    const p=readPhase(); if(p===cur) return;
    if(p==='boot'){ mode='boot'; flashed=false; opened=false; }
    else if(p==='on') mode='on';
    else mode=(cur==='on')?'down':'idle';
    cur=p; t0=performance.now(); tl=0;
  }
  new MutationObserver(sync).observe(body,{attributes:true,attributeFilter:['class']});

  function aim(){
    const t=tl;
    if(mode==='boot'){
      const fl=t<T.iris?((Math.sin(t*61)+Math.sin(t*23.7)>.3)?1:.4):1;        // 전원이 들어올 때 깜빡임
      A.power=(.16*seg(t,0,.35)+.34*ease(seg(t,T.iris,T.iris+.5))+.5*ease(seg(t,T.coil,T.full+.15)))*fl;
      A.clamp=i=>outBack(seg(t,T.clamp-.08+i*.09,T.clamp+.04+i*.09));
      A.spin=ease(seg(t,T.gear,3.2)); A.iris=ease(seg(t,T.iris,T.iris+.62));
      A.coil=i=>seg(t,T.coil+i*.055,T.coil+.1+i*.055);
      A.holo=ease(seg(t,T.holo,T.holo+.8)); A.view=ease(seg(t,.15,3.6)); A.side=t<T.flash-.1?1:0;
      if(!opened&&t>=T.iris+.15){ opened=true; ring(.55); }
      if(!flashed&&t>=T.flash){ flashed=true; S.flash=1; ring(.8); }
    }else if(mode==='on'){
      A.power=A.spin=A.iris=A.holo=A.view=1; A.side=0; A.coil=A.clamp=()=>1;
    }else if(mode==='down'){
      A.power=1-ease(seg(t,0,1.7)); A.holo=1-ease(seg(t,0,.5)); A.spin=1-ease(seg(t,0,2));
      A.coil=i=>1-seg(t,(NC-1-i)*.04,.1+(NC-1-i)*.04);
      A.iris=1-ease(seg(t,.9,1.45)); A.clamp=i=>1-ease(seg(t,1.72+i*.05,1.88+i*.05));
      A.view=1-ease(seg(t,.4,2.6)); A.side=0;
      if(t>2.8){ mode='idle'; t0=performance.now(); }
    }else{
      A.power=A.spin=A.iris=A.holo=A.view=A.side=0; A.coil=A.clamp=()=>0;
    }
  }

  const api={on:false,lvl:0,sp:0,ring:()=>ring(.45),
    quality:()=>level,
    /* 점검용 — 콘솔에서 J3D._hold('boot',2.4) 처럼 부르면 그 장면에 멈춘다. J3D._hold() 로 푼다 */
    _force:null, _zoom:1,
    _hold(m,t,n){ if(!m){ api._force=null; cur=''; sync(); return; }
      api._force={mode:m,t:t||0}; let x=last; for(let i=0;i<(n||120);i++){ x+=16.7; tick(x); } },
    setMode(m,reset){                                   // reset: 콘솔에서 다시 고르면 저장해 둔 화질 단계를 지운다
      if(reset){ try{ localStorage.removeItem(QKEY); }catch(e){} }
      if(m==='2d'){ api.on=false; body.classList.remove('gl3d'); return; }
      auto=(m!=='3d-lite');
      let saved=0; try{ saved=+(localStorage.getItem(QKEY)||0)||0; }catch(e){}
      level=auto?Math.max(0,Math.min(2,saved)):2;
      applyQuality(); slow=0; acc=0; accN=0;
      if(!api.on){ api.on=true; last=performance.now(); requestAnimationFrame(frame); }
      body.classList.add('gl3d');
    }};

  let last=performance.now(), acc=0, accN=0, slow=0, clock=0, settle=0, skip=false;
  const gAng={gear:0,enc:0,rot:0}, look=new THREE.Vector3();
  function frame(now){
    if(!api.on) return;
    requestAnimationFrame(frame);
    if(mode==='idle'&&!api._force&&(skip=!skip)) return;       // 대기 중에는 한 프레임씩 걸러 그린다
    tick(now);
  }
  function tick(now){
    const raw=(now-last)/1000; last=now;
    const dt=Math.min(.05,Math.max(0,raw));
    if(cur==='gate'||cur==='') { sync(); if(cur==='gate'||cur==='') return; }   // 첫 화면에 가려져 있을 때는 그리지 않는다
    tl=(now-t0)/1000; clock+=dt;
    if(api._force){ mode=api._force.mode; tl=api._force.t; }                     // 점검용: 원하는 장면에 세워 둔다
    aim();

    // 느리면 화질을 한 칸 내린다 (자동일 때만)
    settle+=dt;
    // 창이 가려져 있거나 다른 창을 보고 있을 때는 브라우저가 일부러 느리게 돌리므로 세지 않는다.
    // 30Hz 로 도는 전자칠판을 느린 것으로 잘못 보지 않게 기준은 초당 24장 아래로 둔다
    if(auto&&level<2&&settle>2.5&&raw<.5&&document.visibilityState==='visible'&&document.hasFocus()){ acc+=raw; accN++;
      if(accN>=60){ slow=(acc/accN>1/24)?slow+1:0; acc=0; accN=0;
        if(slow>=2){ level++; slow=0; settle=0; try{ localStorage.setItem(QKEY,level); }catch(e){} applyQuality(); } } }

    const k=r=>Math.min(1,dt*r), sp=api.sp||0, lv=api.lvl||0;
    S.power+=(A.power-S.power)*k(16); S.spin+=(A.spin-S.spin)*k(6); S.iris+=(A.iris-S.iris)*k(18);
    S.holo+=(A.holo-S.holo)*k(10); S.view+=(A.view-S.view)*k(7); S.side+=(A.side-S.side)*k(3.2);
    S.alarm+=((alarmOn?1:0)-S.alarm)*k(6); S.flash*=Math.exp(-dt*3.2);
    for(let i=0;i<NC;i++) S.coil[i]+=(A.coil(i)-S.coil[i])*k(22);
    const P=S.power, breath=.5+.5*Math.sin(clock*1.7);
    const alarmPulse=S.alarm*(.55+.45*Math.sin(clock*12));
    tint.copy(CY).lerp(RED,S.alarm);

    // 빛
    const drive=1+.6*sp+.2*lv+S.flash*.5;
    emitter.material.color.copy(tint).multiplyScalar((1-P)*(1.5+.9*breath)+P*1.8*drive);
    hubCap.material.color.copy(tint).multiplyScalar((1-P)*(1.3+1.5*breath)).addScalar(P*2.6*drive);   // 대기 중에는 조리개 한가운데로 새는 작은 불빛
    strip.material.color.copy(tint).multiplyScalar(P*1.9*drive);
    for(let i=0;i<NC;i++) tubes[i].material.color.copy(tint).multiplyScalar(.035+S.coil[i]*P*(.95+.8*sp+S.flash*.6)+alarmPulse*.6);
    coreLight.color.copy(tint); coreLight.intensity=P*(5+7*sp)+S.flash*6+(1-P)*.7*breath;
    scene.environmentIntensity=lerp(.85,1,P);
    key.intensity=lerp(.45,.6,P); rim.intensity=lerp(.35,.5,P);
    halo.material.color.copy(tint); halo.material.opacity=P*(.1+.16*sp)+S.flash*.25+(composer?0:P*.16);
    if(bloom) bloom.strength=.5+.2*sp+S.flash*.35;

    // 돌아가는 것들
    gAng.gear-=dt*S.spin*.34; gAng.enc+=dt*S.spin*.24; gAng.rot+=dt*S.spin*(1.1+1.4*sp);
    ringGear.rotation.z=gAng.gear; encoder.rotation.z=gAng.enc; rotor.rotation.z=gAng.rot;
    for(const p of pinions) p.w.rotation.z=gAng.gear*(N_RING/N_PIN)+p.a*(N_RING/N_PIN)+.35;

    // 조리개 · 고정 장치
    for(const b of blades){ const o=S.iris; b.grp.rotation.z=b.a+o*.42; b.m.position.x=o*.6; }
    clamps.forEach((c,i)=>{ c.v+=(A.clamp(i)-c.v)*k(24); c.head.position.x=lerp(2.25,2.05,c.v);
      const on=c01((c.v-.8)*5); c.led.material.color.copy(AMB).multiplyScalar(.9*(1-on)).add(tint.clone().multiplyScalar(on*3.2)); });

    // 홀로그램 · 파동 고리
    for(const h of holo){ h.m.rotation.z+=dt*h.sp*(.25+.75*S.holo)*(1+sp*.6); h.m.scale.setScalar(lerp(.86,1,S.holo));
      h.m.material.color.copy(tint).multiplyScalar(1.15+.5*sp); h.m.material.opacity=h.op*S.holo; h.m.visible=S.holo>.01; }
    for(const s of shocks){ if(s.a<=0) continue; s.r+=dt*6.2; s.a-=dt*.55;
      if(s.a<=0){ s.m.visible=false; continue; }
      s.m.scale.setScalar(s.r); s.m.material.color.copy(tint).multiplyScalar(1.3); s.m.material.opacity=s.a; }

    // 떠다니는 점 — 말할 때 파동을 따라 울렁인다
    const act=(mode==='on'||mode==='boot');
    for(let i=0;i<NP;i++){ const q=pSeed[i]; q.y+=dt*q.v*(act?.5:.18); if(q.y>13){ q.y=-13; q.x=(Math.random()-.5)*46; }
      let x=q.x, y=q.y;
      if(sp>.02){ const d=Math.hypot(x,y)||1, w=Math.sin(d*1.2-clock*11)*sp*(.12+q.v*.16); x+=q.x/d*w; y+=q.y/d*w; }
      pPos[i*3]=x; pPos[i*3+1]=y; pPos[i*3+2]=q.z; }
    pGeo.attributes.position.needsUpdate=true;
    pMat.color.copy(tint); pMat.opacity=(act?.5:.24)+sp*.4;
    for(const g of grids) g.g.material.opacity=g.op*lerp(.45,1,P);

    // 카메라 — 대기 때는 비스듬히, 켜지면 정면으로 들어온다
    const v=S.view, az=lerp(.52,0,v)+Math.sin(clock*.23)*.055, el=lerp(-.17,0,v)+Math.sin(clock*.17+1)*.03, D=camD*lerp(1.04,1,v)/api._zoom;
    camera.position.set(Math.sin(az)*Math.cos(el)*D,Math.sin(el)*D,Math.cos(az)*Math.cos(el)*D);
    rig.position.x=wide?S.side*visW*.19:0; rig.position.y=.22;
    look.set(rig.position.x*.35,-.08,0); camera.lookAt(look);

    if(composer) composer.render(dt); else renderer.render(scene,camera);
  }

  sync(); applyQuality();
  try{ renderer.compile(scene,camera); }catch(e){}
  window.J3D=api;
  api.setMode(opts.mode||'3d');
  return api;
}
