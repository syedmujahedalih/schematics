'use strict';
function mountDiagram(data) {
const {Scene,Group,OrthographicCamera,Matrix4,Vector3}=THREE;
const $=s=>document.querySelector(s);

const canvas=$('canvas'), ctx=canvas.getContext('2d');
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const prefersLight=matchMedia('(prefers-color-scheme: light)');
const root=document.documentElement;
document.title=$('h1').textContent=data.title;
let W,H,cx,cy,small,unit,ratio,start,raf=0,last=0,time=0,elapsed=0;
let yaw=0,pitch=0,targetYaw=0,targetPitch=0,lookX=0,lookY=0,pointerX=0,pointerY=0;
let step=0,playing=!reduced.matches,tracing=true,selection=-1;
let visible=true;
const transition=1;
const {sin,abs,min,max} = Math;
const v=(...p)=>new Vector3(...p);
const clamp=(n,a,b)=>min(b,max(a,n));
const blend=(a,b,t)=>a+(b-a)*t;
const scene=new Scene(), rig=new Group(), camera=new OrthographicCamera(-1,1,1,-1,1,4000);
scene.add(rig); camera.position.z=1050;camera.updateMatrixWorld();
const vp=new Matrix4(), local=new Matrix4(), tmp=v();

const nodes=data.nodes.map((item,i)=>{
 const angle=(i-1)*Math.PI*2/(data.nodes.length-1);
 const x=data.nodes.length===2?(i?135:-135):i?-242*Math.cos(angle):0;
 const z=i?-250*sin(angle):0;
 const p=[(x+z)*Math.SQRT1_2,0,(z-x)*Math.SQRT1_2];
 const obj=new Group(); obj.position.set(...p); rig.add(obj);
 const button=document.createElement('button');
 button.className='node';if(!i)button.dataset.core='';
 button.textContent=item.label;
 button.onclick=()=>select(i);
 $('#labels').append(button);
 return {obj,button,x:0,y:0,r:0};
});
// The orthographic scene is projected into CSS pixels so circuit traces and
// typography stay crisp on high DPI screens. Y is the height above the PCB.
const palettes={
 dark:{
  grid:['#364f5b93','#28445361','#24384300'], dot:'#9cd4df',
  trace:'#6affce', secondaryTrace:'#9fcaff', packet:'#eefffb', ground:'#101c23',
  baseplate:['#293640','#72919e','#20303b','#0e171e'],
  substrate:['#233341','#1b252e','#101920'],
  active:{
   shadow:'#38f8c87d', fins:['#116358','#7affe8','#1fba9b','#147061'],
   cap:['#a2ffe2','#32c3a4'], inner:['#245a57','#133c36'],
   casing:['#9bffe6','#285c58','#183c38'], outline:'#1266558a', pin:'#217966', icon:'#075044'
  },
  inactive:{
   shadow:'#609cd84d', fins:['#263f59','#8fc3ed','#40617e','#28445d'],
   cap:['#536d83','#162a3e'], inner:['#202f3d','#162a3e'],
   casing:['#95b2c9','#394b61','#142738'], outline:'#abcfe766', pin:'#b2cad9', icon:'#e3f5ff'
  }
 },
 light:{
  grid:['#6c98a281','#8fadb451','#a3bdc500'], dot:'#789ca3',
  trace:'#006b57', secondaryTrace:'#325e9e', packet:'#084639', ground:'#cadde0',
  baseplate:['#a8c4ca','#577d89','#8aaab3','#6c929f'],
  substrate:['#bad1d7','#95b2ba','#7298a4'],
  active:{
   shadow:'#34786b3b', fins:['#7cb9ac','#348879','#64ac9e','#518f84'],
   cap:['#dcf8ed','#82cabb'], inner:['#b0ddd3','#7cb8ad'],
   casing:['#3a8b7d','#7eafa3','#548f84'], outline:'#1266558a', pin:'#217966', icon:'#075044'
  },
  inactive:{
   shadow:'#375a7d32', fins:['#a0b6c9','#728fa8','#9aafc2','#7d99af'],
   cap:['#dce8f4','#a4bcd3'], inner:['#bbccdc','#9eb4c8'],
   casing:['#6b8ca5','#a0b6c5','#7b9aaa'], outline:'#577f9c83', pin:'#4e738e', icon:'#1c3d59'
  }
 }
};
const readPalette=()=>palettes[root.dataset.theme ?? (prefersLight.matches?'light':'dark')];
let palette=readPalette();
function updatePalette(){
 const next=readPalette();
 if(next===palette)return;
 palette=next;
 schedule();
}
const symbols={
 Orchestrator:'M-20 -9L0 -19 20 -9 0 1Z M-20 0L0 10 20 0 M-20 9L0 19 20 9',
 Plan:'M-12 -14H11V14H-12Z M-6 -7H6 M-6 0H6 M-6 7H1',
 Build:'M-8 -9L-18 0 -8 9M8 -9L18 0 8 9M4 -15L-4 15',
 Test:'M-14 0L-4 10 15 -11',
 Review:'M-18 0Q0 -26 18 0Q0 26 -18 0 M-5 0a5 5 0 1 0 10 0a5 5 0 1 0 -10 0',
 Deploy:'M0 9V-16 M-10 -6L0 -16 10 -6 M-15 6V14H15V6',
 Monitor:'M-18 0H-10L-5 -13 4 13 9 0H18',
 Queue:'M-15 -10H15M-15 0H15M-15 10H15',
 Prefill:'M-14 -14H14V14H-14Z M-5 -14V14 M5 -14V14 M-14 0H14',
 'Decode A':'M-14 12L0 -14 14 12 M-9 4H9',
 'Decode B':'M-11 -14H3Q18 -12 7 0 Q20 12 3 14H-11Z M-11 0H7',
 Stream:'M-15 -10L-5 0 -15 10M-3 -10L7 0 -3 10M9 -10L19 0 9 10',
 Evaluate:'M-14 13V-1M0 13V-14M14 13V-7',
 Papers:'M-14 -9V14H8M-7 -15H14V8H-7Z M-1 -8H8 M-1 -1H8',
 Web:'M-16 0A16 16 0 1 0 16 0A16 16 0 1 0 -16 0M-16 0H16M0 -16Q-14 0 0 16Q14 0 0 -16',
 Query:'M-15 -4A11 11 0 1 0 7 -4A11 11 0 1 0 -15 -4M5 5L15 15',
 Report:'M-14 -14H14V14H-14Z M-7 7V0M0 7V-7M7 7V-3'
};
symbols.Scheduler=symbols.Synthesis=symbols.Orchestrator;
symbols.Code=symbols.Build;symbols.Verify=symbols.Test;
for(const key in symbols)symbols[key]=new Path2D(symbols[key]);
function point(x,y,z){
 tmp.set(x,y,z).applyMatrix4(local);
 return [cx*(tmp.x+1),cy*(1-tmp.y),tmp.z];
}
function stroke(a,b,color,width=1){
 ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();
}
function poly(points,fill,edge,width=1){
 ctx.beginPath();
 for(const p of points)ctx.lineTo(p[0],p[1]);
 ctx.closePath();
 if(fill){ctx.fillStyle=fill;ctx.fill()}
 if(edge){ctx.strokeStyle=edge;ctx.lineWidth=width;ctx.stroke()}
}
function base(){
 // Fade the construction grid into the page.
 const grad=ctx.createRadialGradient(cx,cy,0,cx,cy,unit*367);
 grad.addColorStop(0,palette.grid[0]);grad.addColorStop(.7,palette.grid[1]);grad.addColorStop(1,palette.grid[2]);
 ctx.save();
 for(let k=-12;k<=12;k++){
  stroke(point(-410,0,k*32),point(410,0,k*32),grad,.7);
  stroke(point(k*32,0,-410),point(k*32,0,410),grad,.7);
 }
 ctx.restore();
 ctx.save();
 ctx.fillStyle=palette.dot;
 for(let i=-8;i<=8;i++)for(let j=-8;j<=8;j++){
  const [x,y]=point(i*48,0,j*48),a=1-Math.hypot((x-cx)/unit,(y-cy)/unit*1.36)/348;
  if(a<0)continue;
  ctx.globalAlpha=a*.75;
  ctx.fillRect(x-1,y-1,2,2)
 }
 ctx.restore();
}
// Parallel signal lanes share two bends and carry packets between modules.
function link([a,b],id){
 const A=nodes[a].obj.position,B=nodes[b].obj.position;
 const active=tracing?data.steps[step].active.includes(id):selection===a||selection===b;
 const focused=tracing||selection>=0, main=a===0||b===0;
 const color=active||main?palette.trace:palette.secondaryTrace;
 const dx=B.x-A.x,dz=B.z-A.z, dist=Math.hypot(dx,dz)||1;
 const count=main?7:4;
 ctx.globalAlpha=transition*(focused&&!active?.16:1);
 for(let l=0;l<count;l++){
  const off=(l-(count-1)/2)*4.9,px=-off*dz/dist,pz=off*dx/dist;
  const x=A.x+px,z=A.z+pz;
  const bend=[];
  if(abs(dx)>abs(dz)){bend[0]=.5*(dx-Math.sign(dx)*abs(dz));bend[1]=0;bend[2]=dx-bend[0];bend[3]=dz}
  else{bend[0]=0;bend[1]=.5*(dz-Math.sign(dz)*abs(dx));bend[2]=dx;bend[3]=dz-bend[1]}
  const route=[point(x,0,z),point(x+bend[0],0,z+bend[1]),point(x+bend[2],0,z+bend[3]),point(x+dx,0,z+dz)];
  ctx.beginPath();for(const p of route)ctx.lineTo(p[0],p[1]);
  ctx.strokeStyle=color+(active?'b0':main?'65':'50');ctx.lineWidth=max(.7,unit*1.1);ctx.stroke();
  const d=route.map((p,i)=>i?Math.hypot(p[0]-route[i-1][0],p[1]-route[i-1][1]):0),total=d[1]+d[2]+d[3];
  function sample(t){
   let s=clamp(t,0,1)*total;
   for(let j=1;j<=3;j++){
    if(s<=d[j]&&d[j]>.0001)return [blend(route[j-1][0],route[j][0],s/d[j]),blend(route[j-1][1],route[j][1],s/d[j])];
    s-=d[j]
   }
   return route[3]
  }
  const t=tracing&&active?clamp(elapsed/2.36-l*.017,0,1):(time*(.24+(l%3)*.042)+l*.343+id*.165)%1;
  const head=sample(t),tail=sample(t-.063);
  ctx.shadowColor=color;ctx.shadowBlur=active?8:4;
  stroke(tail,head,color,max(1.35,unit*1.95));
  ctx.shadowBlur=0;
  stroke(sample(t-.012),head,palette.packet,max(1.6,unit*2.2));
 }
 ctx.globalAlpha=1;
}
function drawNode(n,i){
 const core=i===0, selected=selection===i||(tracing&&data.steps[step].active.some(id=>data.edges[id].includes(i)));
 const lit=selected||core,accent=lit?palette.trace:palette.secondaryTrace;
 const chip=lit?palette.active:palette.inactive;
 const r=core?63:36;
 const p=n.obj.position;
 const at=(x,y,z)=>point(p.x+x,y,p.z+z);
 const ring=(r,h,c=5)=>[[-r+c,-r],[r-c,-r],[r,-r+c],[r,r-c],[r-c,r],[-r+c,r],[-r,r-c],[-r,-r+c]].map(([x,z])=>at(x,h,z));
 const layer=(s,h,thick,top,rim,left,right)=>{
  const a=ring(s,h),b=ring(s,h-thick);
  for(let j=0;j<8;j++){
   const k=(j+1)%8;
   if(a[k][0]>a[j][0])continue;
   poly([a[j],a[k],b[k],b[j]],j%4===0?right:j%2===0?left:rim,null)
  }
  poly(a,top,rim,max(.65,unit*.95))
 };
 const normal=at(0,0,0);
 ctx.save();ctx.shadowColor=chip.shadow;ctx.shadowBlur=unit*(lit?26:15);
 poly(ring(r+7,0),palette.ground,accent+'65');ctx.restore();
 // Pads, edge contacts and vent slots.
 for(let k=-r+9;k<r-5;k+=5)for(const sign of [-1,1]){
  stroke(at(k,1,sign*(r+2)),at(k,1,sign*(r+10)),accent+'98',1.4*unit);
  stroke(at(sign*(r+2),1,k),at(sign*(r+10),1,k),accent+'98',1.4*unit)
 }
 layer(r+3,8,7,...palette.baseplate);
 const [substrateTop,substrateLeft,substrateRight]=palette.substrate;
 layer(r,13,4,substrateTop,accent+'a0',substrateLeft,substrateRight);
 const plates=core?4:2, spacing=core?16:10;
 const h=14+plates*spacing+(core?3*sin(time*1.35):1.8*sin(time*1.7+i))+(selected?9:0);
 for(let j=1;j<=plates;j++){
  const y=14+(h-14)*j/plates;
  layer(r-8,y-6,spacing-4,...chip.fins);
  const cap=j===plates;
  const g=ctx.createLinearGradient(normal[0]-r*unit,normal[1]-h*unit,normal[0]+r*unit,normal[1]);
  const [startColor,endColor]=cap?chip.cap:chip.inner;
  g.addColorStop(0,startColor);
  g.addColorStop(1,endColor);
  layer(r-1,y,6,g,...chip.casing);
  if(!cap)continue;
  poly(ring(r-6,y+.2),null,chip.outline,.8);
  for(const dx of [-1,1])for(const dz of [-1,1]){
   let [x,z]=at(dx*(r-10),y+.3,dz*(r-10));ctx.fillStyle=chip.pin;ctx.fillRect(x-unit,z-unit,2*unit,2*unit)
  }
 }
 const o=at(0,h+.5,0),X=at(1,h+.5,0),Z=at(0,h+.5,1),s=core?1.68:1;
 ctx.save();
 ctx.transform((X[0]-o[0])*s,(X[1]-o[1])*s,(Z[0]-o[0])*s,(Z[1]-o[1])*s,o[0],o[1]);
 ctx.rotate(-Math.PI/4);ctx.lineWidth=3.1;ctx.lineJoin='round';ctx.lineCap='round';ctx.strokeStyle=chip.icon;
 ctx.stroke(symbols[data.nodes[i].icon]);ctx.restore();
 n.x=o[0];n.y=(o[1]+normal[1])/2;n.r=unit*r*.80+(normal[1]-o[1])*.48;
}

function updateLabels(){
 const rects=[];
 for(let i=0;i<nodes.length;i++){
  const n=nodes[i],btn=n.button;
  const width=n.labelWidth||70, height=26;
  let x=n.x,y=n.y+(n.r+17)*(n.y<cy-64*unit&&i?-1:1);
  if(!i)y=n.y+n.r+(small?10:16);
  x=clamp(x,width/2+3,W-width/2-3);y=clamp(y,15,H-15);
  const collides=()=>i!==0&&(nodes.some(o=>o!==n&&Math.hypot(max(abs(x-o.x)-width/2,0),max(abs(y-o.y)-12,0))<o.r+3)||rects.some(r=>abs(r.x-x)<(width+r.width)*.5&&abs(r.y-y)<height));
  if(collides()) y=clamp(2*n.y-y,15,H-15);
  if(collides()){
   x=clamp(n.x+(n.x<cx?-1:1)*(n.r+9+width/2),width/2+3,W-width/2-3);
   y=clamp(n.y,15,H-15);
  }
  const hide=i!==0&&collides()||transition<.52;
  btn.classList.toggle('minor',hide);btn.style.pointerEvents=hide?'none':'auto';
  if(!hide)rects.push({x,y,width});
  btn.style.left=x.toFixed(1)+'px';btn.style.top=y.toFixed(1)+'px';
  btn.setAttribute('aria-pressed',i===selection);
 }
}
function render(){
 if(!W||!H)return;
 const tilt=.58+pitch+lookY*.045;
 rig.rotation.set(tilt,-Math.PI/4+yaw+lookX*.075,0,'XYZ');
 rig.position.y=-19;
 const fit=min(1,(H*.5-12)/(unit*(310*sin(tilt)+40)));
 rig.scale.setScalar(fit);
 scene.updateMatrixWorld(true);
 vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
 local.multiplyMatrices(vp,rig.matrixWorld);
 ctx.setTransform(ratio,0,0,ratio,0,0);
 ctx.clearRect(0,0,W,H);
 ctx.lineJoin='round';
 base();
 data.edges.forEach(link);
 const order=nodes.map((n,i)=>i).sort((a,b)=>nodes[a].obj.matrixWorld.elements[14]-nodes[b].obj.matrixWorld.elements[14]);
 for(const i of order)drawNode(nodes[i],i);
 updateLabels();
}
function resize(){
 W=$('#space').clientWidth;H=$('#space').clientHeight;cx=W/2;cy=H/2;
 small=W<520;unit=min(W/(small?681:700),H/477);
 if(!unit)return;
 ratio=min(window.devicePixelRatio||1,2,2250/W);
 canvas.width=Math.round(W*ratio);canvas.height=Math.round(H*ratio);
 Object.assign(camera,{left:-cx/unit,right:cx/unit,top:cy/unit,bottom:-cy/unit});camera.updateProjectionMatrix();
 nodes.forEach(n=>n.labelWidth=n.button.offsetWidth);render();
}

function tick(now){
 raf=0;if(!visible||document.hidden)return;
 if(now-last<1000/45-1){schedule();return}
 const dt=min((now-last)*.001,.065);last=now;
 if(playing){time+=dt;if(tracing)advance(dt)}
 lookX=blend(lookX,pointerX,.09);lookY=blend(lookY,pointerY,.09);
 const f=reduced.matches?1:1-Math.exp(-dt*11);
 yaw=blend(yaw,targetYaw,f);pitch=blend(pitch,targetPitch,f);
 render();
 if(playing||transition<1||abs(targetYaw-yaw)+abs(targetPitch-pitch)>.001)schedule();
}
function schedule(){if(!raf&&visible&&!document.hidden)raf=requestAnimationFrame(tick)}
canvas.onkeydown=e=>{
 if(!['ArrowRight','ArrowLeft','ArrowUp','ArrowDown','Home'].includes(e.key))return;
 e.preventDefault();
 if(e.key==='Home')targetYaw=targetPitch=0;
 else if(e.key==='ArrowLeft'||e.key==='ArrowRight')targetYaw+=e.key==='ArrowLeft'?-.18:.18;
 else targetPitch=clamp(targetPitch+(e.key==='ArrowUp'?-.14:.14),-.25,.70);
 schedule();
};
function nearest(x,y){
 return nodes.map((n,i)=>({i,d:Math.hypot(n.x-x,n.y-y)/max(n.r+6,19)})).sort((a,b)=>a.d-b.d).find(k=>k.d<=1)?.i??-1
}
canvas.onpointerdown=e=>{
 if(!e.isPrimary||e.button!==0)return;
 start={x:e.clientX,y:e.clientY,yaw:targetYaw,pitch:targetPitch,moved:false};
 canvas.setPointerCapture(e.pointerId)
};
canvas.onpointermove=e=>{
 if(!e.isPrimary)return;
 if(start){
  const dx=e.clientX-start.x,dy=e.clientY-start.y;
  if(Math.hypot(dx,dy)>5)start.moved=true;
  if(start.moved){targetYaw=start.yaw+dx/W*3.6;targetPitch=clamp(start.pitch+dy/H*1.25,-.25,.70);schedule()}
 }else if(e.pointerType!=='touch'){
  canvas.style.cursor=nearest(e.offsetX,e.offsetY)>=0?'pointer':'grab';
  if(!reduced.matches&&playing){pointerX=e.offsetX/cx-1;pointerY=e.offsetY/cy-1;schedule()}
 }
};
canvas.onpointerup=e=>{
 if(!e.isPrimary||!start)return;
 if(!start.moved)select(nearest(e.offsetX,e.offsetY));
 start=null;
};
canvas.onpointercancel=()=>start=null;
canvas.onpointerleave=()=>{if(!start&&playing){pointerX=pointerY=0;schedule()}};
canvas.ondblclick=()=>{targetYaw=targetPitch=0;select(-1)};

const markers=data.steps.map((frame,i)=>{
 const button=document.createElement('button');
 button.setAttribute('aria-label','Step '+(i+1)+'. '+frame.text);
 button.onclick=()=>jump(i);
 $('#steps').append(button);
 return button;
});
function sync(){
 const frame=data.steps[step];
 $('#status').textContent=tracing?'Step '+(step+1)+' / '+markers.length:selection<0?'Overview':data.nodes[selection].label;
 $('p').textContent=tracing?frame.text:selection<0?'Select a component to see its role, or press Play to follow the trace.':data.nodes[selection].detail;
 $('#play').textContent=playing?'Pause':'Play';
 markers.forEach((m,i)=>m.setAttribute('aria-current',tracing&&step===i?'true':'false'));
 nodes.forEach((n,i)=>n.button.classList.toggle('active',tracing&&frame.active.some(id=>data.edges[id].includes(i))));
 schedule();
}
function advance(dt){
 elapsed+=dt;
 if(elapsed>Math.max(3.6,data.steps[step].text.length/17)){
  elapsed=0;step=(step+1)%markers.length;sync();
 }
}
function select(i){selection=i;tracing=false;playing=false;sync()}
function jump(i){
 step=(i+markers.length)%markers.length;
 elapsed=1.2;selection=-1;tracing=true;playing=false;sync();
}
$('#play').onclick=()=>{
 if(!tracing||!playing)elapsed=0;
 selection=-1;tracing=true;playing=!playing;sync();
};
$('#prev').onclick=()=>jump(step-1);
$('#next').onclick=()=>jump(step+1);
$('#overview').onclick=()=>select(-1);
$('#reset').onclick=()=>{targetYaw=targetPitch=pointerX=pointerY=lookX=lookY=0;schedule()};
document.addEventListener('visibilitychange',schedule);
const themeObserver=new MutationObserver(updatePalette);
themeObserver.observe(root,{attributes:true,attributeFilter:['data-theme']});
prefersLight.addEventListener('change',updatePalette);
const observer = new ResizeObserver(resize);
observer.observe($('#space'));
resize();sync();

return () => {
  visible = false;
  cancelAnimationFrame(raf);
  observer.disconnect();
  themeObserver.disconnect();
  prefersLight.removeEventListener('change',updatePalette);
  document.removeEventListener('visibilitychange', schedule);
  $('#labels').replaceChildren();
  $('#steps').replaceChildren();
};
}

const embeddedScene = document.querySelector('#data').textContent;
if (embeddedScene) mountDiagram(JSON.parse(embeddedScene));
