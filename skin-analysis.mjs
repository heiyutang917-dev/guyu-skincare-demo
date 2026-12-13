// All coordinates use the displayed mirror (CSS pixels). The input canvas is unmirrored.
export const names = { forehead:'额头', left:'左脸颊', right:'右脸颊', nose:'鼻部',
  leftWing:'左鼻翼', rightWing:'右鼻翼', chin:'下巴', tzone:'T 区' };
const tZone = ['forehead','nose','leftWing','rightWing'];
const holes = [
  [33,246,161,160,159,158,157,173,133,155,154,153,145,144,163,7],
  [263,466,388,387,386,385,384,398,362,382,381,380,374,373,390,249],
  [70,63,105,66,107,55,65,52,53,46], [300,293,334,296,336,285,295,282,283,276],
  [61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146],
  [98,97,2,326,327,294,278,360,440,344,438,19,218,115,220,131,48,64]
];
const clamp = (x,a=0,b=1) => Math.max(a,Math.min(b,x));
const dist = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
const avg = a => a.reduce((s,v)=>s+v,0)/(a.length||1);
function quantile(a,p) {
  const sorted = a.slice().sort((x,y)=>x-y);
  return sorted[Math.floor(p*(sorted.length-1))] || 0;
}
export function bounds(points,oval) {
  const xs = oval.map(i=>points[i][0]), ys = oval.map(i=>points[i][1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x,y,w:Math.max(...xs)-x,h:Math.max(...ys)-y };
}
export function zone(x,y,p) {
  // Follow the midline and eye axis, including roll.
  const dx=p[33][0]-p[263][0], dy=p[33][1]-p[263][1];
  const u=dx/(dx*dx+dy*dy), v=dy/(dx*dx+dy*dy);
  const across=(x-p[1][0])*u+(y-p[1][1])*v;
  const below=i=>(y-p[i][1])*u-(x-p[i][0])*v;
  const side=across<0?'left':'right';
  if (below(9)<0) return 'forehead';
  if (below(17)>-.04 && Math.abs(across)<.47) return 'chin';
  if (below(2)<.025 && Math.abs(across)<.22) {
    if (below(195)>0 && Math.abs(across)>.09) return side+'Wing';
    if (Math.abs(across)<.13) return 'nose';
  }
  return side;
}
export function surfaceMask(ctx,p,oval,hand) {
  function path(ids,scale=1,points=p) {
    const cx=avg(ids.map(i=>points[i][0])), cy=avg(ids.map(i=>points[i][1]));
    ctx.beginPath();
    for(const i of ids) ctx.lineTo(cx+(points[i][0]-cx)*scale,cy+(points[i][1]-cy)*scale);
    ctx.closePath();
  }
  ctx.fillStyle='#fff';
  path(oval,.935); ctx.fill();
  ctx.globalCompositeOperation='destination-out';
  ctx.lineWidth=dist(p[33],p[263])*.042;
  ctx.lineJoin='round';
  holes.forEach((ids,i)=>{path(ids,i<2?1.32:1.14);ctx.fill();ctx.stroke();});
  if (hand?.length===21) {
    path([0,1,5,9,13,17],1.15,hand);ctx.fill();
    ctx.lineWidth=dist(p[33],p[263])*.14;ctx.lineCap='round';
    for (const start of [1,5,9,13,17]) {
      ctx.beginPath();
      for(let i=start;i<start+4;i++)ctx.lineTo(...hand[i]);
      ctx.stroke();
    }
  }
  ctx.globalCompositeOperation='source-over';
}
const linear = Array.from({length:256},(_,i)=>i<=10?i/3294.6:((i/255+.055)/1.055)**2.4);
const labF = n=>n>.008856?Math.cbrt(n):7.787*n+16/116;
function lab(r,g,b) {
  r=linear[r];g=linear[g];b=linear[b];
  const y=labF(.212673*r+.715152*g+.072175*b);
  return [116*y-16,500*(labF((.412456*r+.357576*g+.180438*b)/.95047)-y),
    200*(y-labF((.019334*r+.119192*g+.950304*b)/1.08883))];
}
export function sampler() {
  const image=document.createElement('canvas'), mask=document.createElement('canvas');
  const ctx=image.getContext('2d',{willReadFrequently:true}), mc=mask.getContext('2d',{willReadFrequently:true});
  return ({source,points,oval,hand,width,height},size)=>{
    const box=bounds(points,oval), w=size, h=Math.round(size*clamp(box.h/box.w,.6,2));
    if(image.width!==w || image.height!==h){image.width=mask.width=w;image.height=mask.height=h;}
    const sx=w/box.w, sy=h/box.h;
    ctx.setTransform(-sx,0,0,sy,(width-box.x)*sx,-box.y*sy);
    ctx.drawImage(source,0,0,width,height);
    mc.resetTransform();mc.clearRect(0,0,w,h);
    mc.setTransform(sx,0,0,sy,-box.x*sx,-box.y*sy);
    surfaceMask(mc,points,oval);
    let original=0;
    if(hand?.length===21) {
      const alpha=mc.getImageData(0,0,w,h).data;
      for(let i=3;i<alpha.length;i+=4)if(alpha[i]>240)original++;
      mc.resetTransform();mc.clearRect(0,0,w,h);
      mc.setTransform(sx,0,0,sy,-box.x*sx,-box.y*sy);
      surfaceMask(mc,points,oval,hand);
    }
    const data=ctx.getImageData(0,0,w,h).data, alpha=mc.getImageData(0,0,w,h).data;
    const n=w*h, valid=new Uint8Array(n), L=new Float32Array(n), A=L.slice(), B=L.slice();
    const ls=[],as=[],bs=[], edges=[];
    let clipped=0;
    for(let i=0;i<n;i++) {
      const j=i*4;
      if(alpha[j+3]<241) continue;
      [L[i],A[i],B[i]]=lab(data[j],data[j+1],data[j+2]);
      ls.push(L[i]);as.push(A[i]);bs.push(B[i]);
      if(L[i]>97 || L[i]<3)clipped++;
      valid[i]=1;
    }
    const mid=quantile(ls,.5), a=quantile(as,.5), b=quantile(bs,.5);
    const sides=[[],[]], zones=new Array(n);
    let good=0;
    for(let i=0;i<n;i++) {
      if(!valid[i])continue;
      const x=i%w, y=Math.floor(i/w);
      if(x>0 && y>0 && x<w-1 && y<h-1 && valid[i-1]&&valid[i+1]&&valid[i-w]&&valid[i+w])
        edges.push(Math.abs(4*L[i]-L[i-1]-L[i+1]-L[i-w]-L[i+w]));
      // Reject strong local outliers relative to this frame, including hair and clothing.
      const delta=Math.hypot(A[i]-a,B[i]-b);
      if(L[i]<mid-26 || delta>24 || (delta>16 && L[i]<mid-7) || L[i]<5 || L[i]>99) {
        valid[i]=0; continue;
      }
      good++;
      const key=zones[i]=zone(box.x+(x+.5)/sx,box.y+(y+.5)/sy,points);
      if(key==='left'||key==='right')sides[+(key==='right')].push(L[i]);
    }
    const tilt=quantile(sides[1],.5)-quantile(sides[0],.5);
    const metrics={light:mid,tilt,sharp:quantile(edges,.9),clipped:clipped/(ls.length||1),
      blocked:1-good/(original||ls.length||1),hand:original?1-ls.length/original:0};
    return {box,w,h,valid,L,A,B,zones,metrics,points};
  };
}
export function quality(frame,metrics,previous) {
  const {points:p,width,height,oval,source}=frame, {x,y,w,h}=bounds(p,oval);
  const eyes=dist(p[33],p[263]);
  const yaw=(p[33][2]-p[263][2])/eyes, pitch=(p[10][2]-p[152][2])/h;
  const roll=Math.atan2(p[33][1]-p[263][1],p[33][0]-p[263][0]);
  const {light,sharp,tilt,blocked,hand,clipped}=metrics;
  const motion=previous?Math.max(...[10,1,152,33,263].map(i=>dist(previous[i],p[i])/eyes)):0;
  let hint='';
  if(x<2 || y<2 || x+w>width-2 || y+h>height-2)hint='请让整张脸进入镜头';
  else if(w/width>.92 || h/height>.92)hint='请稍微退后一点';
  else if(Math.max(w/width,h/height)<.39 || w*source.width/width<95)hint='请稍微靠近一点';
  else if(Math.abs(yaw)>.32 || Math.abs(pitch)>.32 || Math.abs(roll)>.22)hint='请保持正脸';
  else if(light<21)hint='光线偏暗，请面向光源';
  else if(light>91 || clipped>.09)hint='光线太强，请避开直射光';
  else if(blocked>.19 || hand>.025)hint='请移开面部遮挡';
  else if(Math.abs(tilt)>12)hint='光线不均匀，请调整位置';
  else if(motion>.033)hint='请保持镜头稳定';
  else if(sharp<1.5)hint='画面模糊，请擦拭镜头或重新对焦';
  return {hint,motion,metrics:{...metrics,yaw,pitch,roll}};
}

// Mask-normalized box filter via summed area tables, so eyes/background never enter the average.
function smooth(field,valid,w,r) {
  const h=field.length/w, stride=w+1;
  const sums=new Float64Array(stride*(h+1)), counts=new Int32Array(sums.length);
  const out=new Float32Array(field.length);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++) {
    const i=y*w+x,j=(y+1)*stride+x+1;
    sums[j]=sums[j-1]+sums[j-stride]-sums[j-stride-1]+(valid[i]?field[i]:0);
    counts[j]=counts[j-1]+counts[j-stride]-counts[j-stride-1]+valid[i];
  }
  for(let i=0;i<field.length;i++)if(valid[i]){
    const x=i%w,y=Math.floor(i/w),l=Math.max(0,x-r),t=Math.max(0,y-r)*stride;
    const b=Math.min(h,y+r+1)*stride,rr=Math.min(w,x+r+1);
    const sum=a=>a[b+rr]-a[b+l]-a[t+rr]+a[t+l];
    out[i]=sum(sums)/Math.max(1,sum(counts));
  }
  return out;
}
function components(field,w,min) {
  const seen=new Uint8Array(field.length);
  for(let i=0;i<field.length;i++)if(!seen[i]&&field[i]>0) {
    const q=[i];seen[i]=1;
    for(let j=0;j<q.length;j++)for(const k of [q[j]+1,q[j]-1,q[j]+w,q[j]-w]){
      if(field[k]>0&&!seen[k]){seen[k]=1;q.push(k);}
    }
    if(q.length<min)for(const k of q)field[k]=0;
  }
}
// Yield after completed passes. On the camera path this returns control to tracking.
export function* analysisPasses(sample,probes=[]) {
  const {valid,w,h,L,A,B,zones,metrics}=sample;
  const n=w*h, corrected=new Float32Array(n);
  for(let i=0;i<n;i++) if(valid[i]) corrected[i]=L[i]-metrics.tilt*(i%w/w-.5)*1.75;
  const local=smooth(corrected,valid,w,Math.round(w*.094)), fine=smooth(corrected,valid,w,2);
  yield '局部亮度';
  const a=smooth(A,valid,w,4),b=smooth(B,valid,w,4), light=smooth(corrected,valid,w,5);
  const mean=f=>avg(Array.from(f).filter((_,i)=>valid[i]));
  const base=mean(corrected),a0=mean(A),b0=mean(B);
  yield '区域色调';
  // Compare equivalent neighbourhoods only during the steady capture interval.
  const history=probes.map(p=>({...p,base:smooth(p.L,p.valid,p.w,Math.round(p.w*.094))}));
  const dark=new Float32Array(n),shine=dark.slice(),grain=dark.slice(),tone=new Uint8ClampedArray(4*n);
  const detail=dark.slice(),interior=valid.slice();
  for(let i=0;i<n;i++)if(valid[i]){
    if([1,-1,w,-w,2,-2,2*w,-2*w].some(d=>!valid[i+d]))interior[i]=0;
    else detail[i]=Math.min(6,Math.abs(L[i]-fine[i]));
  }
  const contrast=smooth(detail,interior,w,3),background=smooth(detail,interior,w,Math.round(w*.095));
  const noise=mean(detail);
  const summary={};
  for(let i=0;i<n;i++)if(valid[i]){
    const key=zones[i], shadow=key.endsWith('Wing')||key==='nose'||Math.abs(i%w/w-.5)>.37;
    const dl=light[i]-base, da=a[i]-a0, db=b[i]-b0;
    const diff=Math.hypot(dl*.6,da,db);
    if(interior[i]){
      // One-sided gradients and deep creases are poor evidence of a local minimum.
      const r=Math.round(w*.045);
      const ring=[-r,r,-r*w,r*w].map(d=>i+d).filter(j=>interior[j]);
      const darker=ring.filter(j=>fine[j]<fine[i]-1.5).length;
      if(ring.length>=3&&darker<=1&&base-fine[i]<19)
        dark[i]=clamp(Math.min((local[i]-fine[i]-(shadow?6:2.4)-darker)/6,(base-fine[i]-1.5)/7));
      // Visible fine detail only. No interpretation as dryness or flaking.
      grain[i]=clamp(Math.min(contrast[i]-Math.max(1.9,noise*1.65),contrast[i]-background[i]-.65)/1.6);
      const highlight=clamp(Math.min((fine[i]-local[i]-3.6)/7,(fine[i]-base-5)/9));
      if(highlight&&history.every(p=>{
        const k=Math.floor((i%w+.5)*p.w/w)+Math.floor((Math.floor(i/w)+.5)*p.h/h)*p.w;
        return [k,k-1,k+1,k+p.w,k-p.w].some(j=>p.valid[j]&&p.L[j]-p.base[j]>2.2&&p.L[j]>p.metrics.light+2);
      }))shine[i]=highlight;
    }
    tone.set([222+da*3,173+dl*3-da*4,149+dl*3-db*5,clamp(diff/10)*155],4*i);
  }
  yield '像素差异';
  components(dark,w,Math.ceil(n*.00065));components(shine,w,Math.ceil(n*.00038));
  components(grain,w,Math.ceil(n*.001));
  const darkSoft=smooth(dark,valid,w,2),grainSoft=smooth(grain,valid,w,2),gold=smooth(shine,valid,w,1);
  yield '连通区域';
  const textures={tone,dark:new Uint8ClampedArray(n*4),shine:new Uint8ClampedArray(n*4),dry:new Uint8ClampedArray(n*4)};
  for(let i=0;i<n;i++)if(valid[i]){
    textures.dark.set([215,137+darkSoft[i]*28,45,darkSoft[i]*198],4*i);
    textures.shine.set([255,229,146,Math.sqrt(gold[i])*205],4*i);
    textures.dry.set([149,201,228,grainSoft[i]*175],4*i);
    for(const key of tZone.includes(zones[i])?[zones[i],'tzone']:[zones[i]]){
      const row=summary[key]??={pixels:0,light:0,a:0,b:0,dark:0,shine:0};
      row.pixels++;row.light+=corrected[i]-base;row.a+=A[i]-a0;row.b+=B[i]-b0;
      if(dark[i])row.dark++;if(shine[i])row.shine++;
      row.texture=(row.texture||0)+(grain[i]>0?1:0);
    }
  }
  for(const row of Object.values(summary))for(const key of ['light','a','b'])row[key]=+(row[key]/row.pixels).toFixed(1);
  return {textures,summary,...sample};
}

export function analyze(sample) {
  const passes=analysisPasses(sample);
  let step;
  do {step=passes.next();} while(!step.done);
  return step.value;
}
