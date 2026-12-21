import type { ViewerScene } from "../../../server/render-html.js";

import { Scene, Group, OrthographicCamera, Matrix4, Vector3 } from "three";
import { mountLayeredDiagram } from "./layered-view.js";
type Point = [x: number, y: number];
type SpacePoint = [x: number, y: number, depth: number];
type StackScene = Extract<ViewerScene, {layout: 'stack'}>;
type StackStep = StackScene['steps'][number];
type FaceColors = {top?: string; front?: string; side?: string; edge?: string; w?: number};
type StackFrame = {cell: number[][]; base: number[]; slot: number[]; tag: string[]; rows: Record<number,string[][]>; text: string[]};
type Drag = {x: number; y: number; yaw: number; pitch: number; moved: boolean};

declare global {
  interface Window {
    mountSchematicsDiagram: typeof mountDiagram;
  }
}

function mountDiagram(data: ViewerScene, container = document.querySelector('main')!, autoplay = true) {
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => container.querySelector<T>(selector)!;

const canvas=$<HTMLCanvasElement>('#space canvas'), ctx=canvas.getContext('2d')!;
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const prefersLight=matchMedia('(prefers-color-scheme: light)');
const root=document.documentElement;
$('h1').textContent=data.title;
if (document.querySelector('#data')) document.title=data.title;
const view = $<HTMLSelectElement>('#view');
const viewControl = $('#view-control');
const stackData = 'layout' in data ? data : undefined;
const presentation = 'presentation' in data ? data.presentation : undefined;
const layered = presentation && mountLayeredDiagram($('#layered'), data, presentation, select);
$('#space').classList.toggle('stack-stage',!!stackData);
viewControl.hidden = !layered;
view.value = presentation?.view ?? 'isometric';
function applyView(){
 const showLayers = view.value === 'layered';
 $('#space').hidden = $('#reset').hidden = showLayers;
 $('#layered').hidden = !showLayers;
 $('footer').firstChild!.textContent = showLayers ? 'Select a component to inspect it' : 'Drag to rotate · Select a component to inspect it';
}
applyView();
let W=0,H=0,cx=0,cy=0,small=false,unit=0,ratio=1,raf=0,last=0,time=0,elapsed=0;
let start: Drag | null = null;
let yaw=0,pitch=0,targetYaw=0,targetPitch=0,lookX=0,lookY=0,pointerX=0,pointerY=0;
let step=0,playing=autoplay&&!reduced.matches,tracing=true,selection=-1;
let visible=true;
const transition=1;
const {sin,abs,min,max} = Math;
const v=()=>new Vector3();
const clamp=(n: number,a: number,b: number)=>min(b,max(a,n));
const blend=(a: number,b: number,t: number)=>a+(b-a)*t;
const scene=new Scene(), rig=new Group(), camera=new OrthographicCamera(-1,1,1,-1,1,4000);
scene.add(rig); camera.position.z=1050;camera.updateMatrixWorld();
const vp=new Matrix4(), local=new Matrix4(), tmp=v();

const nodes=data.nodes.map((item,i)=>{
 const angle=(i-1)*Math.PI*2/(data.nodes.length-1);
 const x=data.nodes.length===2?(i?135:-135):i?-242*Math.cos(angle):0;
 const z=i?-250*sin(angle):0;
 const p: [number, number, number]=[(x+z)*Math.SQRT1_2,0,(z-x)*Math.SQRT1_2];
 const obj=new Group(); obj.position.set(...p); rig.add(obj);
 const button=document.createElement('button');
 button.className='node';if(!i&&!stackData)button.dataset.core='';
 button.textContent=item.label;
 button.onclick=()=>select(i);
 $('#labels').append(button);
 return {obj,button,x:0,y:0,r:0,labelWidth:0, keep:undefined as {x: number;y: number;r: number} | undefined,pin:undefined as SpacePoint | undefined};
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
  },
  stack:{
   module:{top:'#233341',side:'#101920',front:'#18242d',edge:'#8fb2c8a0'},
   lit:{top:'#116358',side:'#0c2b27',front:'#123c36',edge:'#7affe8'},
   panel:{top:'#0f1c24',side:'#0a1319',front:'#0c171e',edge:'#30424e'},
   panelLit:{top:'#102a28',side:'#0a1319',front:'#0c171e',edge:'#4fd6b080'},
   strip:{top:'#13212a',side:'#0b141a',front:'#0e1920',edge:'#30424e'},
   deck:'#9fcaff0a', deckEdge:'#9fcaff1e', emptyTop:'#ffffff07', emptyEdge:'#9fcaff30',
   icon:'#d8ecf7', iconLit:'#a2ffe2', chip:'#2a3c49', text:'#8fb2c8', strong:'#dbe8ef', faint:'#8fb2c8b0',
   rule:'#ffffff30', onColor:'#06211b', hot:'#eafff8', shade:'#000000', cellEdge:'#00000050', idle:'#9fcaff26',
   colors:{amber:'#ffc95c',teal:'#2ed3a6',coral:'#ff6b5a',blue:'#6fb3ff',violet:'#b493ff',slate:'#4b5d69'}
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
  },
  stack:{
   module:{top:'#e4eef0',side:'#9fb8c0',front:'#bfd2d7',edge:'#577f9c90'},
   lit:{top:'#c4ece0',side:'#6fb0a2',front:'#98d0c2',edge:'#1f8a73'},
   panel:{top:'#d3e2e5',side:'#9fb6be',front:'#b5c9ce',edge:'#8aa7b0'},
   panelLit:{top:'#cfe9e1',side:'#9fb6be',front:'#b5c9ce',edge:'#34786b'},
   strip:{top:'#c9dadf',side:'#9fb6be',front:'#b3c7cd',edge:'#8aa7b0'},
   deck:'#325e9e0c', deckEdge:'#325e9e2a', emptyTop:'#ffffff70', emptyEdge:'#40606e50',
   icon:'#1c3d59', iconLit:'#075044', chip:'#b9ccd3', text:'#40606e', strong:'#172c35', faint:'#40606ec0',
   rule:'#40606e50', onColor:'#ffffff', hot:'#f6fffc', shade:'#203238', cellEdge:'#20323870', idle:'#325e9e38',
   colors:{amber:'#d9940f',teal:'#139a78',coral:'#d64a3a',blue:'#3a78d0',violet:'#7a58d0',slate:'#7f96a3'}
  }
 }
} as const;
const readPalette=()=>palettes[root.dataset.theme === 'light' || root.dataset.theme === 'dark'
 ? root.dataset.theme : prefersLight.matches ? 'light' : 'dark'];
let palette=readPalette();
function updatePalette(){
 const next=readPalette();
 if(next===palette)return;
 palette=next;
 stack?.paintLegend();
 layered?.draw();
 schedule();
}
const symbolPaths: Record<string,string>={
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
symbolPaths.Scheduler=symbolPaths.Synthesis=symbolPaths.Orchestrator;
symbolPaths.Code=symbolPaths.Build;symbolPaths.Verify=symbolPaths.Test;
const symbols = Object.fromEntries(Object.entries(symbolPaths).map(([key,path])=>[key,new Path2D(path)]));
function mountStack(data: StackScene) {
// Plan coordinates: x runs along the columns, z toward the viewer and y up. A fixed
// turn of the floor plan shows the stack from the side, so it reads as a solid.
const ST=data.stack;
const NL=ST.layers.length, NC=ST.columns, GRP=ST.group, NLANE=ST.lanes.length, NSLOT=ST.slots;
const ANG=.34, CA=Math.cos(ANG), SA=sin(ANG);
const plan=(x: number,z: number): Point=>{const X=x*CA+z*SA,Z=-x*SA+z*CA;return [(X+Z)*Math.SQRT1_2,(Z-X)*Math.SQRT1_2]};
const wp=(x: number,y: number,z: number)=>{const [a,b]=plan(x,z);return point(a,y,b)};
const tmp2=v();
const camZ=(x: number,y: number,z: number)=>{const [a,b]=plan(x,z);tmp2.set(a,y,b).applyMatrix4(rig.matrixWorld);return tmp2.z};
const SS=()=>unit*rig.scale.x;
// Storeys, columns and lanes.
const LS=NL>1?min(62,186/(NL-1)):0, LY=(k: number)=>26+k*LS, TOPY=LY(max(NL-1,0))+12;
const PITCH=min(22,252/(NC+(Math.ceil(NC/GRP)-1)*.7)), CW=PITCH*.73;
const XP=(p: number)=>-75+p*PITCH+Math.floor(p/GRP)*PITCH*.7, XC=(p: number)=>XP(p)+CW/2, XEND=XP(NC-1)+CW+12;
const LANE=(38-(NLANE-1)*6)/(NLANE||1), laneZ=(j: number)=>[-86+j*(LANE+6),-86+j*(LANE+6)+LANE];
const ZQ=-21, ZT=[24,36], ZMID=-67;
// The slot panel sits in front of the columns; floor components fill the sides in order.
const PCOLS=min(NSLOT,NSLOT>18?8:6), PROWS=Math.ceil(NSLOT/(PCOLS||1)), PG=28;
const PX=max(40,XEND-PCOLS*PG/2-10), PZ=122+PROWS*PG/2;
const RX=max(XEND+76,150);
const SPOTS={
 left:[[-318,150],[-226,150],[-318,-30],[-226,-30],[-318,60],[-226,60]],
 right:[[RX,34],[RX,150],[RX,-60],[RX+90,34]],
 front:NSLOT?[[-130,40],[-40,150]]:[[-130,40],[-40,150],[70,150],[180,150]]
};
const AT: Point[]=[], taken={left:0,right:0,front:0};
const byPlace=(p: string)=>data.nodes.findIndex(n=>n.place===p&&n.layer===undefined);
data.nodes.forEach((n,i)=>{
 if(n.place==='left'||n.place==='right'||n.place==='front')AT[i]=SPOTS[n.place][taken[n.place]++] as Point;
 else if(n.place==='pool')AT[i]=[PX,PZ];
});
const STACK=byPlace('stack'), CELLS=byPlace('cells');
// A table's columns are as wide as their longest entry over the whole scene.
const TCOL: {w: number[];half: number}[]=[];
data.nodes.forEach((n,i)=>{
 if(n.kind!=='table')return;
 const all=[n.header||[],...data.steps.flatMap(f=>(f.rows&&f.rows[i])||[])],w: number[]=[];
 all.forEach(r=>r.forEach((t,c)=>{w[c]=max(w[c]||0,t.length*4.9+7)}));
 const tot=w.reduce((a,b)=>a+(b||0),0)||54;
 TCOL[i]={w:w.map(x=>x||7),half:max(34,tot/2+7)};
});
const layerNode=(k: number)=>data.nodes.findIndex(n=>n.place==='stack'&&n.layer===k+1);

// Fold the paint of every step into a full picture, so any step can be drawn on its own.
function paintInto(s: StackFrame,list: StackStep['paint']){
 for(const q of list){
  if(q.cells){const [a,b]=q.layers?[q.layers[0]-1,q.layers[1]-1]:[0,NL-1];for(let k=a;k<=b;k++)for(let p=q.cells[0];p<=q.cells[1];p++)s.cell[k][p]=q.state}
  if(q.base)for(let p=q.base[0];p<=q.base[1];p++)s.base[p]=q.state;
  if(q.slots)q.slots.forEach((b,j)=>{s.slot[b]=q.state;s.tag[b]=q.state>=0&&q.tags?q.tags[j]:''});
 }
}
const SK=(()=>{
 const s: StackFrame={cell:Array.from({length:NL},()=>Array(NC).fill(-1)),base:Array(NC).fill(-1),slot:Array(NSLOT).fill(-1),tag:Array(NSLOT).fill(''),rows:{},text:[]};
 paintInto(s,ST.start);
 const out=[structuredClone(s)];
 for(const f of data.steps){
  paintInto(s,f.paint);Object.assign(s.rows,f.rows);if(f.say)s.text.push(f.say);
  out.push(structuredClone(s));
 }
 return out;
})();

// Progress through the playing step's animation; a paused or chosen step shows its end.
const skA=()=>tracing&&playing?clamp((elapsed-.15)/2.7,0,1):1;
const litNode=(i: number)=>i>=0&&(tracing?data.steps[step].active.some(id=>data.edges[id].includes(i)):selection===i);
const SP=()=>palette.stack;
const hexa=(c: string,a: number)=>c.slice(0,7)+Math.round(clamp(a,0,1)*255).toString(16).padStart(2,'0');
const mix=(c: string,d: string,t: number)=>'#'+[1,3,5].map(j=>Math.round(blend(parseInt(c.slice(j,j+2),16),parseInt(d.slice(j,j+2),16),t)).toString(16).padStart(2,'0')).join('');
const stateColor=(s: number)=>SP().colors[ST.states[s].color];
const solid=(c: string)=>({top:c,front:mix(c,SP().shade,.35),side:mix(c,SP().shade,.55),edge:SP().cellEdge});

// Scale and centre everything that is drawn for the current tilt.
const FIT: SpacePoint[]=[];
{
 for(const x of [-165,XEND])for(const y of [0,TOPY+10])for(const z of [-96,ZT[1]+12])FIT.push([x,y,z]);
 data.nodes.forEach((n,i)=>{if(AT[i]){const r=n.place==='pool'?PCOLS*PG/2+8:n.kind==='table'?TCOL[i].half+6:30;FIT.push([AT[i][0]-r,0,AT[i][1]-r],[AT[i][0]+r,0,AT[i][1]+r],[AT[i][0],30,AT[i][1]+r],[AT[i][0],-26,AT[i][1]+r])}});
}
function stackFit(tilt: number){
 let x0=1e9,x1=-1e9,u0=1e9,u1=-1e9;
 for(const [x,y,z] of FIT){const X=x*CA+z*SA,Z=-x*SA+z*CA,u=y*Math.cos(tilt)-Z*sin(tilt);x0=min(x0,X);x1=max(x1,X);u0=min(u0,u);u1=max(u1,u)}
 const room=legend?legend.offsetHeight+4:0;
 // Leave room at the sides for half of the widest floor label, so a component at the edge
 // can still have its label next to it on a narrow screen.
 const side=max(6,...nodes.map((n,i)=>['left','right','front'].includes(data.nodes[i].place)?(n.labelWidth||70)/2-18:0));
 const fit=min(1.05,((H-room)*.5-10)/(unit*(u1-u0)*.5),(W*.5-side)/(unit*(x1-x0)*.5));
 return {fit,ox:-fit*(x0+x1)/2,oy:-fit*(u0+u1)/2+room/2/unit};
}

// A box with the faces that point at the camera.
function box(x0: number,x1: number,y0: number,y1: number,z0: number,z1: number,c: FaceColors,alpha=1){
 const mx=(x0+x1)/2,my=(y0+y1)/2,mz=(z0+z1)/2,cz=camZ(mx,my,mz);
 const F: [SpacePoint, SpacePoint, SpacePoint, SpacePoint, string | undefined, SpacePoint][]=[
  [[x0,y1,z0],[x1,y1,z0],[x1,y1,z1],[x0,y1,z1],c.top,[mx,y1,mz]],
  [[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1],c.front,[mx,my,z1]],
  [[x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0],c.front,[mx,my,z0]],
  [[x1,y0,z0],[x1,y0,z1],[x1,y1,z1],[x1,y1,z0],c.side,[x1,my,mz]],
  [[x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0],c.side,[x0,my,mz]]];
 ctx.globalAlpha=alpha;
 for(const [a,b,d,e,col,m] of F){if(!col||camZ(...m)<=cz+1e-6)continue;poly([a,b,d,e].map(q=>wp(...q)),col,c.edge??null,c.w||.8)}
 ctx.globalAlpha=1;
}
// Draw in a plane at height y: x right, z toward the viewer, one unit per scene unit.
function onTop(x: number,y: number,z: number,fn: () => void){
 const o=wp(x,y,z),X1=wp(x+1,y,z),Z1=wp(x,y,z+1);
 ctx.save();ctx.transform(X1[0]-o[0],X1[1]-o[1],Z1[0]-o[0],Z1[1]-o[1],o[0],o[1]);fn();ctx.restore();
}
const mono=(px: number,weight=600)=>`${weight} ${px}px ui-monospace,Menlo,monospace`;

function stackFloor(){
 const g=ctx.createRadialGradient(cx,cy,0,cx,cy,unit*440);
 g.addColorStop(0,palette.grid[0]);g.addColorStop(.75,palette.grid[1]);g.addColorStop(1,palette.grid[2]);
 for(let x=-384;x<=448;x+=32)stroke(wp(x,0,-130),wp(x,0,234),g,.6);
 for(let z=-130;z<=234;z+=32)stroke(wp(-384,0,z),wp(448,0,z),g,.6);
}

// Where links meet each component.
function port(i: number): SpacePoint {
 const n=data.nodes[i];
 if(n.place==='stack')return n.layer?[-165,LY(n.layer-1)+6,-61]:[-130,LY(0)+6,-30];
 if(n.place==='cells')return [XC(Math.floor(NC/2)),TOPY,ZMID];
 const [x,z]=AT[i];
 return [x,n.place==='pool'?6:n.kind==='module'?16:5,z];
}
function curve(A: SpacePoint,B: SpacePoint,M: SpacePoint){
 return (t: number)=>{const u=1-t;return wp(u*u*A[0]+2*u*t*M[0]+t*t*B[0],u*u*A[1]+2*u*t*M[1]+t*t*B[1],u*u*A[2]+2*u*t*M[2]+t*t*B[2])};
}
const arc=(A: SpacePoint,B: SpacePoint,lift: number)=>curve(A,B,[(A[0]+B[0])/2,max(A[1],B[1])+lift,(A[2]+B[2])/2]);
function trace(f: (t: number) => SpacePoint,on: boolean,blocked: boolean,id: number){
 const N=28,pts=Array.from({length:N+1},(_,j)=>f(j/N)),s=SS(),P=SP(),col=palette.trace;
 const end=blocked?N/2:N;
 ctx.lineCap='round';
 ctx.beginPath();for(const p of pts)ctx.lineTo(p[0],p[1]);
 ctx.strokeStyle=on?hexa(col,.24):P.idle;ctx.lineWidth=max(1,1.2*s);ctx.setLineDash(on?[]:[3*s,4*s]);ctx.stroke();ctx.setLineDash([]);
 if(!on)return;
 ctx.beginPath();for(let j=0;j<=end;j++)ctx.lineTo(pts[j][0],pts[j][1]);
 ctx.strokeStyle=hexa(blocked?P.colors.coral:col,.85);ctx.lineWidth=max(1.4,2*s);ctx.stroke();
 for(let k=0;k<3;k++){
  let t=playing?((time*.55+k/3+id*.13)%1):(k+1)/4;if(blocked)t*=.5;
  const p=f(t);ctx.shadowColor=col;ctx.shadowBlur=8*s;ctx.beginPath();ctx.arc(p[0],p[1],max(1.8,2.6*s),0,Math.PI*2);ctx.fillStyle=palette.packet;ctx.fill();ctx.shadowBlur=0;
 }
 if(blocked){const [px,py]=pts[N/2],r=6*s;ctx.strokeStyle=P.colors.coral;ctx.lineWidth=max(2,2.6*s);
  ctx.beginPath();ctx.moveTo(px-r,py-r);ctx.lineTo(px+r,py+r);ctx.moveTo(px+r,py-r);ctx.lineTo(px-r,py+r);ctx.stroke()}
}

function setAnchor(i: number,x: number,h: number,z: number,r: number,b=0){
 if(i<0)return;
 const top=wp(x,h,z),bot=wp(x,b,z);
 nodes[i].x=top[0];nodes[i].y=(top[1]+bot[1])/2;nodes[i].r=r*SS()*.8+(bot[1]-top[1])*.5;
}
function drawModule(i: number){
 const n=data.nodes[i],[x,z]=AT[i],on=litNode(i),h=16,r=22,P=SP();
 box(x-r,x+r,0,h,z-r,z+r,on?P.lit:P.module);
 onTop(x,h+.2,z,()=>{ctx.scale(.62,.62);ctx.lineWidth=3;ctx.lineJoin=ctx.lineCap='round';ctx.strokeStyle=on?P.iconLit:P.icon;ctx.stroke(symbols[n.icon]||symbols.Plan)});
 setAnchor(i,x,h,z,r);
}
function drawNote(i: number){
 const [x,z]=AT[i],on=litNode(i),P=SP();
 box(x-28,x+28,0,4,z-20,z+20,on?P.lit:P.module);
 onTop(x,4.2,z,()=>{ctx.fillStyle=on?P.iconLit:P.text;for(let j=0;j<5;j++){const w=j===4?24:j===2?30:40;ctx.globalAlpha=j<2?.55:.9;ctx.fillRect(-21,-13+j*6,w,2.2)}ctx.globalAlpha=1});
 setAnchor(i,x,4,z,26);
}
function drawTable(i: number,S: StackFrame){
 const n=data.nodes[i],[x,z]=AT[i],on=litNode(i),P=SP(),rows=S.rows[i]||[];
 const d=max(36,(30+rows.length*10)/2);
 const T=TCOL[i],hw=T.half,x0=-hw+7,cx: number[]=[];T.w.reduce((a,b,c)=>(cx[c]=a,a+b),x0);
 box(x-hw,x+hw,0,4,z-d,z+d,on?P.lit:P.module);
 onTop(x,4.2,z,()=>{
  ctx.font=mono(8);ctx.textBaseline='middle';ctx.textAlign='left';
  const y0=-d+8,at=(c: number)=>cx[c]!==undefined?cx[c]:x0;
  if(n.header){ctx.fillStyle=on?P.iconLit:P.text;n.header.forEach((t,c)=>ctx.fillText(t,at(c),y0));ctx.fillStyle=P.rule;ctx.fillRect(x0,y0+5,2*hw-14,.7)}
  if(!rows.length){ctx.fillStyle=P.faint;ctx.fillText('empty',x0,y0+14)}
  rows.forEach((r,j)=>{ctx.fillStyle=on?P.iconLit:P.strong;r.forEach((t,c)=>ctx.fillText(t,at(c),y0+14+j*10))});
 });
 setAnchor(i,x,4,z,hw+2);
}
function drawPool(i: number,S: StackFrame,Pv: StackFrame){
 const on=litNode(i),a=skA(),P=SP(),t=22;
 const x0=PX-(PCOLS-1)*PG/2,z0=PZ-(PROWS-1)*PG/2;
 box(x0-t/2-6,x0+(PCOLS-1)*PG+t/2+6,0,2,z0-t/2-6,z0+(PROWS-1)*PG+t/2+6,on?P.panelLit:P.panel);
 for(let b=0;b<NSLOT;b++){
  const s=a<.5?Pv.slot[b]:S.slot[b],tag=a<.5?Pv.tag[b]:S.tag[b],bx=x0+(b%PCOLS)*PG,bz=z0+Math.floor(b/PCOLS)*PG;
  const st=s>=0?ST.states[s]:null,col=st&&stateColor(s),h=st&&!st.outline?7:2.5;
  if(st&&!st.outline&&col)box(bx-t/2,bx+t/2,2,2+h,bz-t/2,bz+t/2,solid(col));
  else box(bx-t/2,bx+t/2,2,2+h,bz-t/2,bz+t/2,{top:col?hexa(col,.12):P.emptyTop,edge:col||P.emptyEdge,w:col?1.1:.7});
  onTop(bx,2+h+.2,bz,()=>{ctx.font=mono(8);ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle=st&&!st.outline?P.onColor:col||P.faint;ctx.fillText(tag||String(b),0,.5)});
 }
 setAnchor(i,PX,4,PZ,PCOLS*PG/2*.75);
}

// One storey: the layer's block on the left and a strip per lane along the columns.
function fillAt(k: number,f: Partial<StackStep>,a: number){
 if(!f.fill)return 1;
 const order=f.fill==='up'?k:NL-1-k;
 return clamp(a*(NL+.6)-order-.3,0,1);
}
// Columns whose cells in layer k (or any layer) change at the current step.
const moved=(k?: number)=>{const A=SK[step],B=SK[step+1],out: number[]=[];for(let p=0;p<NC;p++)if(k===undefined?A.cell.some((r,l)=>r[p]!==B.cell[l][p]):A.cell[k][p]!==B.cell[k][p])out.push(p);return out};
function drawLayer(k: number,S: StackFrame,Pv: StackFrame){
 const f: Partial<StackStep>=tracing?data.steps[step]:{},a=skA(),y=LY(k),s=SS(),P=SP(),ln=layerNode(k);
 const lk=fillAt(k,f,a),busy=tracing&&playing&&f.fill&&moved(k).length>0&&lk>0&&lk<1;
 const on=busy||litNode(ln)||litNode(STACK);
 box(-165,-95,y,y+12,-92,-30,on?P.lit:P.module);
 onTop(-130,y+12.2,-61,()=>{
  ctx.textAlign='center';ctx.textBaseline='middle';
  // A layer with its own component shows that component's label here instead.
  if(ln<0){ctx.font=mono(9);ctx.fillStyle=on?P.iconLit:P.text;ctx.fillText(ST.layers[k],0,-14,64)}
  const names=ST.lanes.filter(Boolean);
  names.forEach((t,j)=>{const dx=(j-(names.length-1)/2)*22;ctx.fillStyle=busy?P.iconLit:P.chip;ctx.fillRect(dx-9,-2,18,16);ctx.fillStyle=busy?P.onColor:P.strong;ctx.font=mono(8,700);ctx.fillText(t,dx,6.5)});
 });
 const cellsOn=litNode(CELLS);
 box(-90,XEND,y-2,y,-89,-45,{...P.strip,edge:cellsOn?palette.trace:P.strip.edge});
 box(-90,XEND,y,y+1.5,-38,-4,{top:P.deck,edge:P.deckEdge});
 const pulse=tracing&&f.pulse;
 for(let p=0;p<NC;p++){
  const now=S.cell[k][p],was=Pv.cell[k][p],x0=XP(p),x1=x0+CW;
  let shown=now,grow=1;
  if(now!==was){if(f.fill){if(lk<1)grow=lk}else if(a<.5)shown=was}
  const rd=pulse&&p>=pulse[0]&&p<=pulse[1],glow=rd?.5+.5*sin(time*5-p*.5):0;
  for(let j=0;j<NLANE;j++){
   const [z0,z1]=laneZ(j),meta=shown>=0?ST.states[shown]:null;
   if(grow<1||!meta||meta.outline){
    const edge=meta&&grow>=1?hexa(stateColor(shown),.75):P.emptyEdge;
    box(x0,x1,y,y+1.2,z0,z1,{top:meta&&grow>=1?hexa(stateColor(shown),.1):P.emptyTop,edge,w:meta?.9:.6});
    if(grow>=1)continue;
    const into=now>=0&&!ST.states[now].outline,out=was>=0&&!ST.states[was].outline;
    const hgt=into?6*grow:out?6*(1-grow):0,col=into?P.hot:out?stateColor(was):null;
    if(col&&hgt>.3)box(x0,x1,y,y+hgt,z0,z1,{top:col,front:mix(col,P.shade,.35),side:mix(col,P.shade,.55),edge:P.cellEdge});
    continue;
   }
   let col: string=stateColor(shown);
   if(rd)col=mix(col,P.hot,glow*.5);
   box(x0,x1,y,y+6,z0,z1,{top:col,front:mix(col,P.shade,j?.3:.42),side:mix(col,P.shade,.55),edge:P.cellEdge});
  }
 }
 // Dots on the deck for the columns being worked on, and lines to what one column reads.
 const dots=new Set<number>();
 if(tracing&&f.focus)for(let p=f.focus[0];p<=f.focus[1];p++)dots.add(p);
 if(busy)for(const p of moved(k))dots.add(p);
 for(const q of dots){
  const d=wp(XC(q),y+4,ZQ);
  if(pulse&&f.focus&&f.focus[0]===f.focus[1])for(let p=pulse[0];p<=pulse[1];p++)stroke(d,wp(XC(p),y+6,laneZ(0)[0]/2+laneZ(0)[1]/2),hexa(palette.trace,.16+.24*a),max(.7,.9*s));
  if(busy&&moved(k).includes(q))stroke(d,wp(XC(q),y+3,blend(ZQ,laneZ(NLANE-1)[1],lk)),hexa(P.hot,.85),max(1,1.4*s));
  ctx.shadowColor=palette.trace;ctx.shadowBlur=10*s;ctx.beginPath();ctx.arc(d[0],d[1],max(2,2.8*s),0,Math.PI*2);ctx.fillStyle=palette.packet;ctx.fill();ctx.shadowBlur=0;
 }
 if(k===NL-1){
  setAnchor(STACK,-130,y+12,-61,30);
  // Clicks take the whole stack; labels only keep clear of its top block.
  if(STACK>=0){const t=wp(-130,y+12,-61),u=wp(-130,y,-61);nodes[STACK].keep={x:t[0],y:(t[1]+u[1])/2,r:30*s*.8+(u[1]-t[1])*.5}}
  const e=wp(XEND+10,y+4,ZMID);if(CELLS>=0){nodes[CELLS].x=e[0];nodes[CELLS].y=e[1];nodes[CELLS].r=10*s}
 }
 if(ln>=0){setAnchor(ln,-130,y+12,-61,24,y);nodes[ln].pin=wp(-130,y+12,ST.lanes.some(Boolean)?-75:-61)}
}

// The floor row: a chip under each column, grouped.
function drawBase(S: StackFrame,Pv: StackFrame){
 const a=skA(),s=SS(),P=SP();
 for(let p=0;p<NC;p++){
  const st=tracing&&a<.4?Pv.base[p]:S.base[p],x0=XP(p),meta=st>=0?ST.states[st]:null;
  if(meta&&!meta.outline)box(x0,x0+CW,0,4,ZT[0],ZT[1],solid(stateColor(st)));
  else box(x0,x0+CW,0,1,ZT[0],ZT[1],{top:meta?hexa(stateColor(st),.12):P.emptyTop,edge:meta?stateColor(st):P.emptyEdge,w:.6});
 }
 if(ST.groupLabel&&s>.5)for(let g=0;g*GRP<NC;g++){
  const last=min(NC-1,g*GRP+GRP-1),[px,py]=wp((XP(g*GRP)+XP(last)+CW)/2,0,ZT[1]+10);
  ctx.font=mono(max(10,9.5*s),500);ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle=P.faint;ctx.fillText(ST.groupLabel+' '+g,px,py);
 }
}
// Light rising into the stack, moving through it while it fills, or leaving the top.
function drawBeams(){
 if(!tracing)return;
 const f=data.steps[step],a=skA(),s=SS(),P=SP();
 const go=(p: number,y0: number,y1: number)=>{if(abs(y1-y0)<.5)return;ctx.shadowColor=palette.trace;ctx.shadowBlur=10*s;stroke(wp(XC(p),y0,ZQ),wp(XC(p),y1,ZQ),hexa(P.hot,.85),max(1.6,2.4*s));ctx.shadowBlur=0};
 const feed=(p: number)=>stroke(wp(XC(p),4,ZT[0]),wp(XC(p),2,ZQ),hexa(palette.trace,.55),max(1,1.4*s));
 if(f.enter)for(let p=f.enter[0];p<=f.enter[1];p++){feed(p);go(p,2,blend(2,LY(0)+2,a))}
 if(f.fill){
  const cols=moved();
  const span=(LY(NL-1)-LY(0)+8)*clamp(a*(NL+.6)/(max(NL,1)-.4)-.1,0,1);
  for(const p of cols){
   if(f.fill==='up'){feed(p);go(p,2,LY(0)+span)}
   else go(p,TOPY+8,TOPY+8-span);
  }
 }
 if(f.exit!==undefined)go(f.exit,LY(NL-1)+2,TOPY+12*a);
}

function stackDraw(){
 const S=SK[step+1],Pv=tracing&&playing?SK[step]:S;
 const f: Pick<StackStep,'active'|'blocked'> & Partial<StackStep>=tracing?data.steps[step]:{active:[],blocked:[]};
 const inStack=(i: number)=>['stack','cells'].includes(data.nodes[i].place);
 const air: Array<() => void>=[],ground: Array<() => void>=[];
 data.edges.forEach(([a,b],id)=>{
  const on=tracing?f.active.includes(id):selection===a||selection===b,blocked=tracing&&f.blocked.includes(id);
  const A=data.nodes[a],B=data.nodes[b];
  if(inStack(a)&&inStack(b)){
   // A move inside the stack is shown by its cells, except between two layers' blocks.
   if(!(A.layer&&B.layer))return;
   const P1=port(a),P2=port(b);air.push(()=>trace(curve(P1,P2,[-200,(P1[1]+P2[1])/2,-61]),on,blocked,id));return;
  }
  let P1=port(a),P2=port(b),lift=clamp(Math.hypot(P1[0]-P2[0],P1[2]-P2[2])*.22,18,60),late=false;
  if(on&&inStack(a)&&f.exit!==undefined){P1=[XC(f.exit),TOPY+12,ZQ];lift=40;late=true}
  if(on&&inStack(b)&&!inStack(a)){const into=f.enter?f.enter[0]:f.fill==='up'?moved()[0]:undefined;if(into!==undefined)P2=[XC(into)-CW,2,ZT[0]+6]}
  (late?air:ground).push(()=>trace(arc(P1,P2,lift),on,blocked,id));
 });
 ground.forEach(fn=>fn());
 const items: [number, () => void][]=[];
 data.nodes.forEach((n,i)=>{
  if(!AT[i])return;
  const [x,z]=AT[i];
  items.push([camZ(x,8,z),()=>n.place==='pool'?drawPool(i,S,Pv):n.kind==='table'?drawTable(i,S):n.kind==='note'?drawNote(i):drawModule(i)]);
 });
 items.push([camZ((XP(0)+XEND)/2,2,30),()=>drawBase(S,Pv)]);
 for(let k=0;k<NL;k++)items.push([camZ(20,LY(k)+6,-40),()=>drawLayer(k,S,Pv)]);
 items.sort((p,q)=>p[0]-q[0]).forEach(([,fn])=>fn());
 drawBeams();
 air.forEach(fn=>fn());
 drawTranscript(S);
}
// The text said so far, under the transcript component.
function drawTranscript(S: StackFrame){
 const ti=ST.transcript;if(!(ti>=0)||!S.text.length)return;
 const o=nodes[ti],s=SS(),newest=tracing&&data.steps[step].say,P=SP();
 ctx.font=`500 ${max(11,13*s)}px system-ui,sans-serif`;ctx.textBaseline='top';ctx.textAlign='left';
 const words=S.text,w=words.map(t=>ctx.measureText(t+' ').width),tot=w.reduce((q,r)=>q+r,0);
 let x0=clamp(o.x-tot/2,8,max(8,W-tot-8));const y0=min(H-18,o.y+o.r+30);
 words.forEach((t,j)=>{ctx.fillStyle=newest&&j===words.length-1?palette.trace:P.strong;ctx.fillText(t,x0,y0);x0+=w[j]});
}
// A key to the cell colours, below the drawing.
const swatches: HTMLElement[]=[];
const legend=document.createElement('div');
{
 legend.className='legend';
 legend.style.cssText='position:absolute;left:0;bottom:0;display:flex;flex-wrap:wrap;gap:4px 12px;font:11px/1.3 system-ui,sans-serif;color:var(--muted);pointer-events:none;max-width:100%';
 for(const st of ST.states){
  const item=document.createElement('span'),sw=document.createElement('i');
  sw.dataset.color=st.color;if(st.outline)sw.dataset.outline='';
  sw.style.cssText='display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:5px;vertical-align:-1px';
  item.append(sw,st.label);legend.append(item);swatches.push(sw);
 }
 $('#labels').append(legend);
}
function paintLegend(){
 for(const sw of swatches){
  const c=SP().colors[sw.dataset.color as keyof ReturnType<typeof SP>['colors']];
  sw.style.background='outline' in sw.dataset?'transparent':c;sw.style.border='1.5px solid '+c;
 }
}

return {fit:stackFit, draw:stackDraw, floor:stackFloor, legend, paintLegend};
}
const stack = stackData && mountStack(stackData);

function point(x: number,y: number,z: number): SpacePoint {
 tmp.set(x,y,z).applyMatrix4(local);
 return [cx*(tmp.x+1),cy*(1-tmp.y),tmp.z];
}
function stroke(a: Point | SpacePoint,b: Point | SpacePoint,color: string | CanvasGradient,width=1){
 ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();
}
function poly(points: SpacePoint[],fill: string | CanvasGradient | null,edge: string | null,width=1){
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
function link([a,b]: number[],id: number){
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
  const bend: number[]=[];
  if(abs(dx)>abs(dz)){bend[0]=.5*(dx-Math.sign(dx)*abs(dz));bend[1]=0;bend[2]=dx-bend[0];bend[3]=dz}
  else{bend[0]=0;bend[1]=.5*(dz-Math.sign(dz)*abs(dx));bend[2]=dx;bend[3]=dz-bend[1]}
  const route=[point(x,0,z),point(x+bend[0],0,z+bend[1]),point(x+bend[2],0,z+bend[3]),point(x+dx,0,z+dz)];
  ctx.beginPath();for(const p of route)ctx.lineTo(p[0],p[1]);
  ctx.strokeStyle=color+(active?'b0':main?'65':'50');ctx.lineWidth=max(.7,unit*1.1);ctx.stroke();
  const d=route.map((p,i)=>i?Math.hypot(p[0]-route[i-1][0],p[1]-route[i-1][1]):0),total=d[1]+d[2]+d[3];
  function sample(t: number): Point | SpacePoint {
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
function drawNode(n: (typeof nodes)[number],i: number){
 const core=i===0, selected=selection===i||(tracing&&data.steps[step].active.some(id=>data.edges[id].includes(i)));
 const lit=selected||core,accent=lit?palette.trace:palette.secondaryTrace;
 const chip=lit?palette.active:palette.inactive;
 const r=core?63:36;
 const p=n.obj.position;
 const at=(x: number,y: number,z: number)=>point(p.x+x,y,p.z+z);
 const ring=(r: number,h: number,c=5)=>[[-r+c,-r],[r-c,-r],[r,-r+c],[r,r-c],[r-c,r],[-r+c,r],[-r,r-c],[-r,-r+c]].map(([x,z])=>at(x,h,z));
 const layer=(s: number,h: number,thick: number,top: string | CanvasGradient,rim: string,left: string,right: string)=>{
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
 const [plateTop,plateRim,plateLeft,plateRight]=palette.baseplate;
 layer(r+3,8,7,plateTop,plateRim,plateLeft,plateRight);
 const [substrateTop,substrateLeft,substrateRight]=palette.substrate;
 layer(r,13,4,substrateTop,accent+'a0',substrateLeft,substrateRight);
 const plates=core?4:2, spacing=core?16:10;
 const h=14+plates*spacing+(core?3*sin(time*1.35):1.8*sin(time*1.7+i))+(selected?9:0);
 for(let j=1;j<=plates;j++){
  const y=14+(h-14)*j/plates;
  const [finTop,finRim,finLeft,finRight]=chip.fins;
  layer(r-8,y-6,spacing-4,finTop,finRim,finLeft,finRight);
  const cap=j===plates;
  const g=ctx.createLinearGradient(normal[0]-r*unit,normal[1]-h*unit,normal[0]+r*unit,normal[1]);
  const [startColor,endColor]=cap?chip.cap:chip.inner;
  g.addColorStop(0,startColor);
  g.addColorStop(1,endColor);
  const [casingRim,casingLeft,casingRight]=chip.casing;
  layer(r-1,y,6,g,casingRim,casingLeft,casingRight);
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

const near=(d: number,h: number)=>{
 const out: Point[]=[];
 for(let dy=-2*d;dy<=2*d;dy+=d/3)for(let dx=-2*h;dx<=2*h;dx+=h/2)if(abs(dy)>=d*.6||abs(dx)>=h+d)out.push([dx,dy]);
 return out.sort((a,b)=>Math.hypot(a[0]*.5,a[1])-Math.hypot(b[0]*.5,b[1]));
};
function updateLabels(){
 const rects: {x:number;y:number;width:number}[]=[],LB=H-15-(stack?stack.legend.offsetHeight+4:0);
 // A layered scene places the labels pinned to its layer blocks first.
 const order=nodes.map((n,i)=>i);if(stack)order.sort((a,b)=>Number(!!nodes[b].pin)-Number(!!nodes[a].pin));
 for(const i of order){
  const n=nodes[i],btn=n.button,core=!i&&!stack,pin=stack&&n.pin;
  const width=n.labelWidth||70, height=26;
  let x=n.x,y=n.y+(n.r+17)*(n.y<cy-64*unit&&!core?-1:1);
  if(core)y=n.y+n.r+(small?10:16);
  x=clamp(x,width/2+3,W-width/2-3);y=clamp(y,15,LB);
  // A component can keep a smaller area for labels to avoid than the one that takes clicks.
  const collides=()=>!core&&!pin&&(nodes.some(o=>{const q=o.keep||o;return o!==n&&Math.hypot(max(abs(x-q.x)-width/2,0),max(abs(y-q.y)-12,0))<q.r+3})||rects.some(r=>abs(r.x-x)<(width+r.width)*.5&&abs(r.y-y)<height));
  let crowded=false;
  if(pin){x=pin[0];y=pin[1]}
  else if(stack){
   // Try below, above, beside and shifted sideways, then the nearest other free place that
   // sits closer to this component than to any other, so the label can't be misread.
   const d=n.r+17,sx=n.r+9+width/2,h=width/2,tries=[[0,d],[0,-d],[-sx,0],[sx,0],[-h,d],[h,d],[-h,-d],[h,-d]];
   // With no free place, a component still keeps a visible label and its tap target: it
   // goes where it covers the least of the other labels without covering a component.
   const own=()=>nodes.every(o=>o===n||Math.hypot(x-o.x,y-o.y)>Math.hypot(x-n.x,y-n.y));
   const hits=()=>nodes.some(o=>{const q=o.keep||o;return o!==n&&Math.hypot(max(abs(x-q.x)-width/2,0),max(abs(y-q.y)-12,0))<q.r+3});
   const cover=()=>rects.reduce((a,r)=>a+max(0,(width+r.width)*.5-abs(r.x-x))*max(0,height-abs(r.y-y)),0);
   const spots=[...tries,...near(d,h)];
   let best: Point | null=null,least=1e9;
   for(const [k,[dx,dy]] of spots.entries()){
    x=clamp(n.x+dx,width/2+3,W-width/2-3);y=clamp(n.y+dy,15,LB);
    if(!collides()&&(k<tries.length||own())){best=null;least=-1;break}
    if(!hits()&&own()&&cover()<least){least=cover();best=[x,y]}
   }
   if(least>=0){[x,y]=best||[clamp(n.x,width/2+3,W-width/2-3),clamp(n.y+d,15,LB)];crowded=!!best}
  }
  else{
   if(collides()) y=clamp(2*n.y-y,15,LB);
   if(collides()){
    x=clamp(n.x+(n.x<cx?-1:1)*(n.r+9+width/2),width/2+3,W-width/2-3);
    y=clamp(n.y,15,LB);
   }
  }
  const hide=!core&&!crowded&&collides()||transition<.52;
  btn.classList.toggle('minor',hide);btn.style.pointerEvents=hide?'none':'auto';
  if(!hide)rects.push({x,y,width});
  btn.style.left=x.toFixed(1)+'px';btn.style.top=y.toFixed(1)+'px';
  btn.setAttribute('aria-pressed',String(i===selection));
 }
}
function render(){
 if($('#space').hidden||!W||!H)return;
 const tilt=.58+pitch+lookY*.045;
 rig.rotation.set(tilt,-Math.PI/4+yaw+lookX*.075,0,'XYZ');
 const fit=stack?.fit(tilt);
 rig.position.set(fit?.ox??0,fit?.oy??-19,0);
 rig.scale.setScalar(fit?.fit??min(1,(H*.5-12)/(unit*(310*sin(tilt)+40))));
 scene.updateMatrixWorld(true);
 vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
 local.multiplyMatrices(vp,rig.matrixWorld);
 ctx.setTransform(ratio,0,0,ratio,0,0);
 ctx.clearRect(0,0,W,H);
 ctx.lineJoin='round';
 if(stack){stack.floor();stack.draw()}else{
  base();
  data.edges.forEach(link);
  const order=nodes.map((n,i)=>i).sort((a,b)=>nodes[a].obj.matrixWorld.elements[14]-nodes[b].obj.matrixWorld.elements[14]);
  for(const i of order)drawNode(nodes[i],i);
 }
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

function tick(now: number){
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
function nearest(x: number,y: number){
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

const stepPicker=$<HTMLSelectElement>('#step-picker'), componentPicker=$<HTMLSelectElement>('#component-picker');
stepPicker.replaceChildren(new Option('Choose a step',''), ...data.steps.map((_,i)=>new Option('Step '+(i+1),String(i))));
componentPicker.replaceChildren(
 new Option('Choose a component',''),
 ...data.nodes.map((node,i)=>new Option(node.label,String(i)))
);
stepPicker.onchange=()=>jump(Number(stepPicker.value));
componentPicker.onchange=()=>select(componentPicker.value===''?-1:Number(componentPicker.value));
const markers=data.steps.map((frame,i)=>{
 const button=document.createElement('button');
 button.setAttribute('aria-label','Step '+(i+1)+'. '+frame.text);
 button.onclick=()=>jump(i);
 $('#steps').append(button);
 return button;
});
function sync(){
 const frame=data.steps[step];
 const phase='phase' in frame && frame.phase ? ' · '+frame.phase : '';
 $('#status').textContent=tracing?'Step '+(step+1)+' / '+markers.length+phase:selection<0?'Overview':data.nodes[selection].label;
 $('p').textContent=tracing?frame.text:selection<0?'Select a component to see its role, or press Play to follow the trace.':data.nodes[selection].detail;
 $('#play').textContent=playing?'Pause':'Play';
 stepPicker.value=tracing?String(step):'';
 componentPicker.value=selection<0?'':String(selection);
 markers.forEach((m,i)=>m.setAttribute('aria-current',tracing&&step===i?'true':'false'));
 nodes.forEach((n,i)=>n.button.classList.toggle('active',tracing&&frame.active.some(id=>data.edges[id].includes(i))));
 layered?.sync(frame.active,tracing,selection);
 schedule();
}
function advance(dt: number){
 elapsed+=dt;
 const readTime=data.steps[step].text.length/17;
 if(elapsed>(stack?Math.max(5.5,2+readTime):Math.max(3.6,readTime))){
  elapsed=0;step=(step+1)%markers.length;sync();
 }
}
function select(i: number){selection=i;tracing=false;playing=false;sync()}
function jump(i: number){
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
view.onchange=()=>{applyView();resize();sync()};
document.addEventListener('visibilitychange',schedule);
const themeObserver=new MutationObserver(updatePalette);
themeObserver.observe(root,{attributes:true,attributeFilter:['data-theme']});
prefersLight.addEventListener('change',updatePalette);
const observer = new ResizeObserver(resize);
observer.observe($('#space'));
resize();stack?.paintLegend();sync();

return () => {
  visible = false;
  cancelAnimationFrame(raf);
  observer.disconnect();
  themeObserver.disconnect();
  prefersLight.removeEventListener('change',updatePalette);
  document.removeEventListener('visibilitychange', schedule);
  layered?.dispose();
  $('#labels').replaceChildren();
  $('#steps').replaceChildren();
  stepPicker.replaceChildren();
  componentPicker.replaceChildren();
};
}

window.mountSchematicsDiagram = mountDiagram;
const embeddedScene = document.querySelector('#data')?.textContent;
if (embeddedScene) mountDiagram(JSON.parse(embeddedScene));
