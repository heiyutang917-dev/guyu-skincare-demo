// Inverse rasterization. Triangles index the same vertices in the captured and live mesh.
import { bounds, surfaceMask } from './skin-analysis.mjs?v=20261213-mirror2';
export function resolve({ids,weights},p) {
  return [0,1].map(axis=>ids.reduce((v,id,j)=>v+p[id][axis]*weights[j],0));
}
export function facing([ia,ib,ic],p) {
  const a=p[ia],b=p[ib],c=p[ic];
  const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2];
  const u=c[0]-a[0],v=c[1]-a[1],w=c[2]-a[2];
  const area=x*v-y*u;
  return area/(Math.hypot(area,y*w-z*v,z*u-x*w)||1);
}
export function warp(out,w,h,box,points,triangles,ref,mode,live) {
  const tex=ref.textures[mode], sx=w/box.w,sy=h/box.h;
  const uv=ref.points.map(p=>[(p[0]-ref.box.x)*ref.w/ref.box.w,(p[1]-ref.box.y)*ref.h/ref.box.h]);
  const xy=points.map(p=>[(p[0]-box.x)*sx,(p[1]-box.y)*sy]);
  const maskUV=live?.points.map(p=>[(p[0]-live.box.x)*live.w/live.box.w,(p[1]-live.box.y)*live.h/live.box.h]);
  const depth=new Float32Array(w*h).fill(-Infinity);
  for(const ids of triangles) {
    if(facing(ids,points)*facing(ids,ref.points)<.065)continue;
    const [i,j,k]=ids;
    const [x,y]=xy[i],[bx,by]=xy[j],[cx,cy]=xy[k];
    const u=bx-x,v=by-y,r=cx-x,s=cy-y,det=u*s-v*r;
    if(Math.abs(det)<.01)continue;
    const x0=Math.max(0,Math.floor(Math.min(x,bx,cx))), x1=Math.min(w,Math.ceil(Math.max(x,bx,cx)));
    const y0=Math.max(0,Math.floor(Math.min(y,by,cy))), y1=Math.min(h,Math.ceil(Math.max(y,by,cy)));
    for(let b=y0;b<y1;b++)for(let a=x0;a<x1;a++) {
      const dx=a+.5-x,dy=b+.5-y;
      const beta=(dx*s-dy*r)/det,gamma=(u*dy-v*dx)/det,alpha=1-beta-gamma;
      if(Math.min(alpha,beta,gamma)<-1e-5)continue;
      const t=b*w+a,z=alpha*points[i][2]+beta*points[j][2]+gamma*points[k][2];
      if(z<=depth[t])continue;
      depth[t]=z;
      const l=Math.floor(alpha*uv[i][0]+beta*uv[j][0]+gamma*uv[k][0]);
      const m=Math.floor(alpha*uv[i][1]+beta*uv[j][1]+gamma*uv[k][1]);
      const q=4*(m*ref.w+l);
      if(l<0||l>=ref.w||m<0||m>=ref.h||!tex[q+3]){out[t*4+3]=0;continue;}
      if(live){
        const ax=Math.floor(alpha*maskUV[i][0]+beta*maskUV[j][0]+gamma*maskUV[k][0]);
        const ay=Math.floor(alpha*maskUV[i][1]+beta*maskUV[j][1]+gamma*maskUV[k][1]);
        if(ax<0||ay<0||ax>=live.w||ay>=live.h||!live.valid[ay*live.w+ax]){out[t*4+3]=0;continue;}
      }
      for(let c=0;c<4;c++)out[t*4+c]=tex[q+c];
    }
  }
}

export function renderer() {
  const canvas=document.createElement('canvas'),g=canvas.getContext('2d');
  const mask=document.createElement('canvas'),mc=mask.getContext('2d');
  let last,layer,reference,box,signature;
  return (ctx,frame,ref,mode,live,detail,marks)=>{
    const {points,oval,triangles,hand}=frame;
    if(!ref?.textures[mode]&&!marks.length)return;
    if(last!==points||mode!==layer||ref!==reference||signature!==marks) {
      last=points;layer=mode;reference=ref;signature=marks;
      box=bounds(points,oval);
      const w=detail,h=Math.max(1,Math.min(detail*2,Math.round(box.h*w/box.w)));
      if(canvas.width!==w||canvas.height!==h){canvas.width=mask.width=w;canvas.height=mask.height=h;}
      g.resetTransform();g.clearRect(0,0,w,h);
      if(ref?.textures[mode]){
        const pixels=g.createImageData(w,h);
        warp(pixels.data,w,h,box,points,triangles,ref,mode,live);
        g.putImageData(pixels,0,0);
      }
      const sx=w/box.w,sy=h/box.h;
      g.setTransform(sx,0,0,sy,-box.x*sx,-box.y*sy);
      for(const {anchor,color,radius} of marks){
        const [x,y]=resolve(anchor,points);
        if(facing(anchor.ids,points)*anchor.normal<.08)continue;
        g.beginPath();g.arc(x,y,radius,0,Math.PI*2);
        g.fillStyle=color;g.fill();g.lineWidth=1.5;g.strokeStyle='white';g.stroke();
      }
      mc.resetTransform();mc.clearRect(0,0,w,h);
      mc.setTransform(sx,0,0,sy,-box.x*sx,-box.y*sy);
      surfaceMask(mc,points,oval,hand);
      g.resetTransform();g.globalCompositeOperation='destination-in';g.drawImage(mask,0,0);
      g.globalCompositeOperation='source-over';
    }
    ctx.drawImage(canvas,box.x,box.y,box.w,box.h);
  };
}
