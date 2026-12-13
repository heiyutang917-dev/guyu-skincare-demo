import { bindPoint } from './ar-face-contact.mjs?v=20261213-mirror1';
import { resolve } from './skin-mesh.mjs?v=20261213-mirror2';

export const preference='guyu-mirror-daily-v1';
export function choice() {
  try { return localStorage.getItem(preference); } catch { return 'off'; }
}
export function consent(yes) {
  try {localStorage.setItem(preference,yes?'on':'off');return true;}catch{return false;}
}
const skipKey='guyu-mirror-skip-date';
export const storageError='留影未完成，请检查浏览器存储权限和剩余空间';
function transaction(mode,fn) {
  return new Promise((accept,reject)=>{
    const request=indexedDB.open('guyu-private-mirror-v1',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('daily',{keyPath:'date'});
    let blocked=false;
    request.onblocked=request.onerror=()=>{blocked=true;reject(new Error(storageError));};
    request.onsuccess=()=>{
      const db=request.result;
      if(blocked){db.close();return;}
      try {
        const tx=db.transaction('daily',mode);
        let result;
        tx.oncomplete=()=>accept(result);
        tx.onabort=()=>reject(tx.error);
        fn(tx.objectStore('daily'),v=>{result=v;});
      }catch(error){reject(error);}finally{db.close();}
    };
  });
}
export function readPhotos(key) {
  return transaction('readonly',(store,done)=>{
    const req=key?store.get(key):store.getAllKeys();
    req.onsuccess=()=>done(req.result);
  });
}
export function savePhoto(row,replace=false,stillAllowed=()=>true) {
  return transaction('readwrite',(store,done)=>{
    const check=store.getKey(row.date);
    check.onsuccess=()=>{
      if(choice()!=='on'||!stillAllowed())return done('skipped');
      if(check.result&&!replace)return done('exists');
      if(!replace&&localStorage.getItem(skipKey)===row.date)return done('skipped');
      store.put(row);done('saved');
    };
  });
}
async function remove(date,today) {
  if(!date||date===today)localStorage.setItem(skipKey,today);
  await transaction('readwrite',store=>date?store.delete(date):store.clear());
}
export function capture(source,points,width,height,triangles,metrics,summary,date) {
  // Encode only the exact, unpainted inference crop, before the next frame.
  const time=new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
  const mesh=points.slice(0,468).map(([x,y,z])=>[x*source.width/width,y*source.height/height,z*source.width/width]);
  return new Promise((ok,fail)=>source.toBlob(blob=>blob?
    ok({blob,mesh,time,date,metrics,summary,triangles}):fail(new Error(storageError)),'image/png'));
}

export function conditionsDiffer(a,b) {
  return ['light','tilt','yaw','pitch','roll'].some((k,i)=>Math.abs(a[k]-b[k])>[8,7,.16,.15,.16][i])
    || Math.max(a.sharp,b.sharp)>1.55*Math.min(a.sharp,b.sharp);
}
function align(row,anchor) {
  const p=row.mesh, a=p[263],b=p[33],cx=(a[0]+b[0])/2,cy=(a[1]+b[1])/2;
  const center=anchor?resolve(anchor,p):[cx,cy];
  const scale=(anchor?680:253)/Math.hypot(b[0]-a[0],b[1]-a[1]);
  return new DOMMatrix().translate(270,anchor?315:232).rotate(-Math.atan2(b[1]-a[1],b[0]-a[0])*180/Math.PI)
    .scale(scale).translate(-center[0],-center[1]);
}
async function picture(row) {
  const img=new Image(),url=URL.createObjectURL(row.blob);
  try {img.src=url;await img.decode();return img;} finally{URL.revokeObjectURL(url);}
}
export function openAlbum({screen,today,describe,onConsent,onDelete}) {
  const dialog=document.createElement('dialog');
  dialog.className='skin-spot-dialog mirror-album';
  dialog.innerHTML=`<div class="skin-spot-sheet">
    <header class="spot-sheet-head"><h2>历史对比</h2><button class="round-button spot-close" aria-label="关闭">×</button></header>
    <label class="daily-switch"><input type="checkbox">每日留影</label>
    <p>同意后每天首次观察成功自动保存一张原图，仅存本机浏览器，可关闭及删除，清除网站数据会丢失照片</p>
    <p role="status"></p>
    <div class="album-body" hidden>
      <div class="pair"><select aria-label="较早照片"></select><select aria-label="对照照片"></select></div>
      <p class="difference"></p>
      <div class="photo-frame"><canvas width="540" height="630" aria-label="点击面部放大，再点还原"></canvas>
        <input aria-label="左右滑动对比" type="range" value="50" min="0" max="100"></div>
      <p class="zoom-help"></p>
      <div class="pair notes"></div>
      <button class="erase-all">删除全部照片</button>
    </div></div>`;
  screen.append(dialog);
  const $=s=>dialog.querySelector(s), [left,right]=dialog.querySelectorAll('select');
  const status=$('[role=status]'), check=$('input'), canvas=$('canvas'), ctx=canvas.getContext('2d'), range=$('[type=range]');
  check.checked=choice()==='on';
  check.onchange=()=>{
    if(!consent(check.checked)){status.textContent=storageError;check.checked=choice()==='on';return;}
    onConsent(check.checked);
  };
  let photos=[],images=[],anchor=null,version=0;
  function paint(){
    if(!images.length)return;
    const split=540*range.value/100;
    ctx.fillStyle='#e6eee6';ctx.fillRect(0,0,540,630);
    photos.forEach((row,i)=>{
      ctx.save();
      if(photos.length===2){
        ctx.beginPath();ctx.rect(i?split:0,0,i?540-split:split,630);ctx.clip();
      }
      ctx.setTransform(align(row,anchor));
      ctx.translate(images[i].naturalWidth,0);ctx.scale(-1,1);
      ctx.drawImage(images[i],0,0);ctx.restore();
    });
    if(photos.length===2){ctx.fillStyle='white';ctx.fillRect(split-1,0,2,630);}
    $('.zoom-help').textContent=anchor?'轻点还原全脸':(photos.length===2?'左右拖动对比 · ':'')+'点按面部放大';
  }
  range.oninput=paint;
  function slide(e) {
    const r=canvas.getBoundingClientRect();
    range.value=(e.clientX-r.left)*100/r.width;paint();
  }
  let start;
  canvas.onpointerdown=e=>{start=e.clientX;canvas.setPointerCapture(e.pointerId);};
  canvas.onpointercancel=()=>{start=null;};
  canvas.onpointermove=e=>{
    if(photos.length===2 && canvas.hasPointerCapture(e.pointerId) && (start===null||Math.abs(e.clientX-start)>5)){
      start=null;slide(e);
    }
  };
  canvas.onpointerup=e=>{
    if(!images.length||start===null)return;
    if(anchor){anchor=null;paint();return;}
    const r=canvas.getBoundingClientRect(),x=(e.clientX-r.left)*540/r.width,y=(e.clientY-r.top)*630/r.height;
    const row=photos[+(photos.length===2&&x>540*range.value/100)];
    const point=new DOMPoint(x,y).matrixTransform(align(row,null).inverse());
    anchor=bindPoint(point,row.mesh,row.triangles);
    if(anchor)paint();
    else $('.zoom-help').textContent='请点按面部范围内的位置';
  };
  async function erase(date) {
    if(!confirm(date?'删除 '+date+' 的留影？':'删除全部本机留影？此操作无法撤销'))return;
    try{await remove(date,today());onDelete(date);await refresh();}
    catch{status.textContent='未能删除，请重试';}
  }
  $('.erase-all').onclick=()=>erase();
  function note(row) {
    const box=document.createElement('div'),m=row.metrics;
    const text=document.createElement('p');
    text.textContent=[row.date+' '+row.time,'亮度 L* '+Math.round(m.light)+' · 左右差 '+Math.abs(m.tilt).toFixed(1),
      '清晰度指标 '+m.sharp.toFixed(1)+' · 正脸通过',...describe(row.date)].join('\n');
    const btn=document.createElement('button');btn.textContent='删除这张';btn.onclick=()=>erase(row.date);
    box.append(text,btn);return box;
  }
  async function load() {
    const id=++version;anchor=null;photos=[];images=[];
    $('.album-body').hidden=true;
    try{
      const rows=await Promise.all([...new Set([left.value,right.value])].map(readPhotos));
      const loaded=await Promise.all(rows.map(picture));
      if(id!==version||!dialog.open)return;
      photos=rows;images=loaded;
      $('.album-body').hidden=false;
      range.hidden=rows.length===1;
      $('.difference').textContent=rows.length===2?
        (conditionsDiffer(rows[0].metrics,rows[1].metrics)?'拍摄条件存在差异，仅供观察参考':''):
        (left.options.length>1?'请选择两个不同日期':'还需另一天的留影才能对比');
      $('.notes').replaceChildren(...rows.map(note));
      range.value=50;paint();
    }catch{status.textContent='无法读取留影，请关闭后重试';$('.erase-all').hidden=false;dialog.querySelector('.skin-spot-sheet').append($('.erase-all'));}
  }
  left.onchange=right.onchange=load;
  async function refresh() {
    ++version;photos=[];images=[];ctx.clearRect(0,0,540,630);
    $('.album-body').hidden=true;
    try{
      const dates=(await readPhotos()).reverse();
      if(!dialog.open)return;
      status.textContent=dates.length?'':'还没有留影，开启后完成一次镜头观察即可保存';
      if(!dates.length)return;
      for(const select of [left,right])select.replaceChildren(...dates.map(date=>new Option(date===today()?'今天 '+date:date,date)));
      left.value=dates[1]||dates[0];right.value=dates[0];right.hidden=dates.length===1;
      await load();
    }catch{status.textContent=storageError;}
  }
  $('.spot-close').onclick=()=>dialog.close();
  dialog.onclose=()=>{version++;photos=[];images=[];canvas.width=0;dialog.remove();};
  dialog.showModal();void refresh();
}
