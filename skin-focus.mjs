import {bindPoint} from './ar-face-contact.mjs?v=20261213-mirror1';
import {resolve,facing} from './skin-mesh.mjs?v=20261213-mirror2';

const descriptors={
  dark:['局部偏暗','相邻皮肤与全脸相比亮度偏低，阴影也会影响结果',12],
  shine:['反光明显','连续画面可见局部高光，出油感需自评',24],
  tone:['色调差异','亮度或色调与本次面部均值有差异',91],
  dry:['纹理明显','细节对比较强，干燥或紧绷需自评',19]
};
export const dist=(p,q)=>Math.hypot(p[0]-q[0],p[1]-q[1]);
export function uv(ref,anchor){
  const [x,y]=resolve(anchor,ref.points);
  return [(x-ref.box.x)*ref.w/ref.box.w,(y-ref.box.y)*ref.h/ref.box.h];
}
export function project(ref,frame,[x,y]){
  const a=bindPoint({x,y},frame.points,frame.triangles);
  if(!a||facing(a.ids,frame.points)*facing(a.ids,ref.points)<.065)return null;
  const p=uv(ref,a),[u,v]=p.map(Math.floor);
  return u>=0&&u<ref.w&&ref.valid[u+ref.w*v]?p:null;
}
function clusters(ref,mode,triangles){
  const {w,h,points,box,zones}=ref,rgba=ref.textures[mode];
  const [title,basis,cut]=descriptors[mode],list=[],seen=new Uint8Array(w*h);
  const alpha=i=>rgba[4*i+3];
  for(let i=0;i<seen.length;i++){
    if(seen[i]||alpha(i)<cut)continue;
    const pixels=[i];seen[i]=1;
    let x=0,y=0,mass=0,peak=0;
    for(let k=0;k<pixels.length;k++){
      const a=pixels[k],v=alpha(a);
      mass+=v;x+=(a%w)*v;y+=Math.floor(a/w)*v;peak=Math.max(peak,v);
      for(const b of [a+1,a-1,a+w,a-w]){
        if(!seen[b]&&alpha(b)>=cut&&Math.abs(b%w-a%w)<=1){pixels.push(b);seen[b]=1;}
      }
    }
    if(pixels.length<w*h*(mode==='tone'?.003:.00036)||peak<cut+12)continue;
    const cost=a=>Math.hypot(a%w-x/mass,Math.floor(a/w)-y/mass)+(1-alpha(a)/peak)*w*.05;
    const k=pixels.reduce((a,b)=>cost(a)<cost(b)?a:b);
    const center=[k%w+.5,Math.floor(k/w)+.5];
    const anchor=bindPoint({x:box.x+center[0]*box.w/w,y:box.y+center[1]*box.h/h},points,triangles);
    if(!anchor)continue;
    anchor.normal=facing(anchor.ids,points);
    list.push({id:mode+i,mode,title,basis,pixels,center,anchor,region:zones[k],mass,rgba});
  }
  return list.sort((a,b)=>b.mass-a.mass);
}
export function observations(ref,triangles){
  return Object.keys(descriptors).flatMap(mode=>clusters(ref,mode,triangles));
}
function manual(ref,mark){
  const {w,h,valid}=ref,center=uv(ref,mark.anchor),pixels=[],alpha=new Map();
  const [x,y]=center,r=w*.046;
  for(let v=Math.max(0,Math.floor(y-r));v<Math.min(h,y+r);v++)
    for(let u=Math.max(0,Math.floor(x-r));u<Math.min(w,x+r);u++){
      const i=v*w+u,t=1-Math.hypot(x-u-.5,y-v-.5)/r;
      if(!valid[i]||t<=0)continue;
      pixels.push(i);alpha.set(i,205*Math.sqrt(t));
    }
  return {...mark,id:'user-'+mark.key,center,pixels,alpha,manual:true};
}
// Aggregate by actual intersection, or by proximity of the two supported centres.
export function loci(ref,measured,records){
  const list=records.map(m=>manual(ref,m)).filter(m=>m.pixels.length);
  const groups=[],{w}=ref;
  for(const item of [...list,...measured]){
    const group=groups.find(g=>{
      if(dist(item.center,g.center)<w*.074)return true;
      const smaller=Math.min(g.mask.size,item.pixels.length);
      let count=0;
      for(const i of item.pixels)if(g.mask.has(i)&&++count>smaller*.26)return true;
      return false;
    });
    const g=group||{center:item.center,items:[],mask:new Set()};
    if(!group)groups.push(g);
    g.items.push(item);
    for(const i of item.pixels)g.mask.add(i);
  }
  return groups;
}
export function visible(groups,mode,closed){
  return groups.flatMap(g=>{
    const items=g.items.filter(a=>(mode==='overview'||mode===a.mode)&&!closed.has(a.id));
    if(!items.length)return [];
    const main=items[0],other=new Set(items.map(a=>a.title));
    const mask=new Set(items.flatMap(a=>a.pixels));
    return [{...main,items,mask,label:main.title+(other.size>1?' +'+(other.size-1):'')}];
  });
}
// Keep measured alpha and the session brush independent. One colour owns each texel.
export function composite(ref,groups,targets,mode,active,hover,stroke){
  const {w,h}=ref,rgba=new Uint8ClampedArray(4*w*h);
  const single=ref.textures[mode];
  if(single){
    rgba.set(single);
    for(const g of groups)for(const a of g.items)if(a.mode===mode)
      for(const k of a.pixels)rgba[k*4+3]=0;
    if(active)for(let i=3;i<rgba.length;i+=4)rgba[i]*=.18;
  }
  for(const g of targets){
    const emphasis=active?g===active?1.42:.23:g===hover?1.44:1;
    for(const a of g.items)for(const i of a.pixels){
      const k=i*4;
      if(rgba[k+3])continue;
      const src=a.rgba,opacity=a.manual?a.alpha.get(i):src[k+3];
      if(a.manual)rgba.set(a.tint,k);
      else {rgba[k]=src[k];rgba[k+1]=src[k+1];rgba[k+2]=src[k+2];}
      rgba[k+3]=(mode==='overview'?Math.sqrt(opacity/255)*214:opacity)*emphasis*
        (stroke&&g===active?1-stroke.erased[i]:1);
    }
  }
  return {...ref,textures:{focus:rgba}};
}
export function hit(targets,p,w){
  if(!p)return;
  const k=Math.floor(p[0])+Math.floor(p[1])*w;
  return targets.find(t=>t.mask.has(k))||targets.find(t=>dist(t.center,p)<w*.06);
}

// Brush strokes live in the captured mesh atlas. A stationary touch never paints.
export function brush(ref,target){
  const {w,h}=ref,erased=new Float32Array(w*h),tips=new Map(),radius=w*.06;
  let length=0,amount=0,moves=0;
  function touches(p){
    if(!p)return false;
    const reach=w*.029;
    for(let v=Math.floor(p[1]-reach);v<=p[1]+reach;v++)
      for(let u=Math.floor(p[0]-reach);u<=p[0]+reach;u++)
        if((u-p[0])**2+(v-p[1])**2<=reach**2&&target.mask.has(v*w+u))return true;
    return false;
  }
  return {erased,clear:()=>tips.clear(),move(id,p,now,screen=p,span=w){
    const last=tips.get(id);
    if(!touches(p)){tips.delete(id);return;}
    const d=last?dist(p,last.p):0;
    if(last&&now-last.now<=320&&(d<w*.009||dist(screen,last.screen)<span*.009))return;
    tips.set(id,{p,now,screen});
    if(!last||now-last.now>320||d>w*.145)return 'enter';
    const steps=Math.ceil(d/(radius*.4));
    for(let s=1;s<=steps;s++){
      const x=p[0]+(last.p[0]-p[0])*(1-s/steps),y=p[1]+(last.p[1]-p[1])*(1-s/steps);
      for(let v=Math.max(0,Math.floor(y-radius));v<Math.min(h,y+radius);v++)
        for(let u=Math.max(0,Math.floor(x-radius));u<Math.min(w,x+radius);u++){
          const k=v*w+u;
          if(!target.mask.has(k))continue;
          const t=Math.max(0,1-((u+.5-x)**2+(v+.5-y)**2)/(radius*radius));
          const da=(1-erased[k])*t*t*Math.min(.72,d/steps/radius*1.95);
          amount+=da;erased[k]+=da;
        }
    }
    length+=d;moves++;
    return {progress:Math.min(1,length/Math.min(w*.09,Math.max(w*.048,Math.sqrt(target.mask.size)*.68)),
      moves/3,amount/Math.min(target.mask.size*.39,w*w*.004))};
  }};
}

