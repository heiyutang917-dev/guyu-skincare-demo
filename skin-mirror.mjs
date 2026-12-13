import { sampler,quality,analysisPasses,zone,names } from './skin-analysis.mjs?v=20261213-mirror1';
import { resolve,facing,renderer } from './skin-mesh.mjs?v=20261213-mirror1';
import { bindPoint,isSkinPoint } from './ar-face-contact.mjs?v=20261213-mirror1';
import { capture,choice,consent,preference,savePhoto,storageError } from './skin-album.mjs?v=20261213-mirror1';

const labels={dry:'干燥',tight:'紧绷',oil:'出油感'};
const levels=['无','轻微','明显'];
const types=['痘痘','痘印','泛红','其他关注区域'];
const modes={raw:'原始镜面',dark:'暗沉',tone:'均匀度',shine:'油光',marks:'痘痘与痘印',dry:'干燥感'};
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const nextPaint=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const none=[];
export function createMirror(journal,triangles,oval) {
  const {screen,today,days,read,write,records}=journal, $=s=>screen.querySelector(s);
  const stage=$('#camera-stage'),controls=$('#mirror-tools'),message=$('#camera-message');
  const privacy=$('#daily-choice'),replace=$('#daily-replace'),hide=$('#layer-hide'),opacity=$('#layer-opacity');
  const events=new AbortController(),listen=(el,name,fn)=>el.addEventListener(name,fn,{signal:events.signal});
  let current,previous,lastAt,stableAt,live,ref,photo,phase='waiting',mode='raw',mute=false,hold=false;
  let status='',ticket=0,closed=false,marks=none,changed=0,notice='',noticeUntil=0,lastProbe=0,lastDate=today();
  let awaitingReturn=false,steadyOrigin,progress=0;
  const sample=sampler(),paint=renderer();
  let low=navigator.hardwareConcurrency<=4||navigator.deviceMemory<=4;
  const ui=(el,str)=>{if(el.textContent!==str)el.textContent=str;};
  function notify(text){notice=text;noticeUntil=performance.now()+3200;ui(message,text);}
  function update() {
    stage.classList.toggle('plain-camera',mute||hold);
    stage.dataset.view=mode;
    hide.setAttribute('aria-pressed',String(mute));
    ui(hide,mute?'显示标记':'隐藏标记');
    for(const b of controls.querySelectorAll('[data-layer]'))b.setAttribute('aria-pressed',String(mode===b.dataset.layer));
    opacity.disabled=mode==='raw';
    privacy.hidden=choice()!==null;
    controls.dataset.phase=phase;
  }
  function reset(lost=false) {
    ticket++;ref=photo=previous=current=live=stableAt=null;
    replace.hidden=true;phase='waiting';steadyOrigin=null;
    if(lost)awaitingReturn=true;
    update();
  }
  function onConsent(enabled) {
    if(enabled)reset();
    else {photo=null;replace.hidden=true;update();}
  }
  journal.onConsent=onConsent;
  journal.onDelete=date=>{if(!date||date===today()){photo=null;replace.hidden=true;}};
  function displayMarks(){
    const result=[];
    if(mode==='marks'){
      const seen=new Set();
      for(const [date,row] of Object.entries(records()).sort(([a],[b])=>b.localeCompare(a))){
        for(const item of row.skinObservations?.marks||[]){
          if(seen.has(item.id))continue;
          seen.add(item.id);
          result.push({...item,date,color:'#c97887',radius:5.8});
        }
      }
    }
    if(mode==='dry'){
      for(const [region,r] of Object.entries(read(today()).skinObservations?.regions||{})){
        if(r.anchor && (r.dry!=null||r.tight!=null))result.push({region,anchor:r.anchor,color:'#8bbad4',radius:7});
      }
    }
    marks=result.length?result:none;
  }
  function choose(layer) {
    mode=layer;mute=false;changed=performance.now();displayMarks();update();
    if(layer==='marks'||layer==='dry')awaitingReturn=!current;
    const btn=controls.querySelector('[data-layer="'+layer+'"]');
    btn.scrollIntoView({behavior:'smooth',inline:'center',block:'nearest'});
  }
  const bar=$('.mirror-tabs');
  bar.replaceChildren(...Object.entries(modes).map(([key,title])=>{
    const b=document.createElement('button');b.type='button';b.textContent=title;b.dataset.layer=key;
    listen(b,'click',()=>choose(key));return b;
  }));
  listen(hide,'click',()=>{mute=!mute;update();});
  listen($('#layer-retry'),'click',()=>{reset();noticeUntil=0;mute=false;update();});
  listen(privacy,'click',e=>{
    const value=e.target.dataset.allow;if(!value)return;
    if(!consent(value==='yes')){privacy.hidden=true;notify(storageError);return;}
    onConsent(value==='yes');
  });
  listen(window,'storage',e=>{if(e.key===preference||!e.key)onConsent(choice()==='on');displayMarks();});
  listen(replace,'click',async()=>{
    const row=photo;
    if(!row||row.date!==today()||!confirm('用本次原图替换今天的留影？'))return;
    try{
      if(await savePhoto(row,true,()=>!closed&&row===photo)==='saved'){replace.hidden=true;notify('今天的留影已替换');}
    }catch{notify(storageError);}
  });
  controls.hidden=false;screen.classList.add('observing');update();
  function describeRegion(key) {
    const row=ref?.summary[key];
    if(!row)return '此处有效画面不足，请调整后重新分析';
    if(mode==='dark')return row.dark?'此处有相对偏暗区域，阴影也会影响观察':'此处未见明显相对偏暗区域';
    if(mode==='shine')return row.shine?'此处反光较明显，是否有出油感？':'此处未见明显反光，可记录实际出油感';
    const signed=v=>(v>0?'+':'')+v;
    return '相对本次面部均值 · 亮度 '+signed(row.light)+' L* · 红绿差 '+signed(row.a)+' · 黄蓝差 '+signed(row.b);
  }
  function details(key,anchor,selected) {
    if(screen.querySelector('dialog[open]'))return;
    const dialog=document.createElement('dialog');dialog.className='skin-spot-dialog observe-dialog';
    dialog.innerHTML='<div class="skin-spot-sheet"><header class="spot-sheet-head"><h2></h2><button class="round-button spot-close" aria-label="关闭">×</button></header><div class="observe-body"></div></div>';
    screen.append(dialog);
    const body=dialog.querySelector('.observe-body');
    function line(s) {const p=document.createElement('p');p.textContent=s;body.append(p);return p;}
    dialog.querySelector('h2').textContent=names[key];
    dialog.querySelector('button').onclick=()=>dialog.close();
    dialog.onclose=()=>dialog.remove();
    const date=today(),data=read(date).skinObservations||{},region=data.regions?.[key]||{};
    const fields=mode==='dry'?['dry','tight']:mode==='shine'?['oil']:[];
    let save;
    function options(title,values,chosen,fn){
      const field=document.createElement('fieldset'),legend=document.createElement('legend');
      legend.textContent=title;field.append(legend);body.append(field);
      values.forEach((v,i)=>{
        const b=document.createElement('button');b.textContent=v;
        b.setAttribute('aria-pressed',String(i===chosen));
        b.onclick=()=>{
          for(const el of field.querySelectorAll('button'))el.setAttribute('aria-pressed',String(b===el));
          fn(i);save.disabled=false;
        };
        field.append(b);
      });
    }
    if(['dark','tone','shine'].includes(mode)){
      line('画面观察 · '+describeRegion(key));
      if(['forehead','nose','leftWing','rightWing'].includes(key))line('T 区 · '+describeRegion('tzone'));
      if(mode==='shine')line('反光受光源影响，不能测量皮脂分泌量');
      if(mode==='tone')line('暖色越浓，和本次平均色调差异越大');
    }
    let change;
    if(mode==='marks'){
      const id=selected?.id||date+'-'+Date.now();
      let type=(data.marks||[]).find(m=>m.id===id)?.type;
      options('自主标注',types,types.indexOf(type),i=>{type=types[i];});
      change=obs=>({...obs,marks:[...(obs.marks||[]).filter(m=>m.id!==id),{id,anchor,type,region:key}]});
      if(selected) {
        line('同一位置 · 历史标注');
        for(const [day,row] of Object.entries(records()).sort(([a],[b])=>b.localeCompare(a))){
          const item=row.skinObservations?.marks?.find(m=>m.id===id);
          if(item)line(day+' · '+item.type);
        }
        const del=document.createElement('button');del.textContent='删除 '+selected.date+' 的标注';
        del.onclick=()=>{
          if(!confirm('只删除这一天的标注？'))return;
          if(write(selected.date,o=>({...o,marks:o.marks.filter(m=>m.id!==id)}))){displayMarks();dialog.close();}
          else line('未能删除，请重试');
        };body.append(del);
      }
    }else if(fields.length){
      const values={};
      for(const field of fields)options('自评 · '+labels[field],field==='oil'?['没有','轻微','明显']:levels,region[field],i=>{values[field]=i;});
      change=obs=>({...obs,regions:{...obs.regions,[key]:{...obs.regions?.[key],...values,
        ...(mode==='dry'?{anchor}:{oilAnchor:anchor})}}});
      line('最近 7 天 · 自评');
      let count=0;
      for(const d of days()){
        const day=read(d),r=day.skinObservations?.regions?.[key];
        const notes=fields.flatMap(k=>r?.[k]!=null?[labels[k]+' '+levels[r[k]]]:[]);
        const old=day.skinSpots?.[key]||(['forehead','nose','leftWing','rightWing'].includes(key)&&day.skinSpots?.tzone);
        if(mode==='dry'&&['tight','dry'].includes(old))notes.push('原肤感 · '+labels[old]);
        if(notes.length){line(d+' · '+notes.join(' / '));count++;}
      }
      if(!count)line('这个部位还没有相关自评');
    }
    if(change){
      save=document.createElement('button');save.className='primary-btn';save.textContent='保存';save.disabled=true;
      save.onclick=()=>{
        if(!write(date,change)){line('未能保存，请检查浏览器空间');return;}
        displayMarks();dialog.close();notify('已保存 · '+names[key]);
      };body.append(save);
    }
    dialog.showModal();
  }
  function tap(x,y) {
    if(!current||mute||mode==='raw')return;
    const {points:p}=current;
    if(mode==='marks'||mode==='dry'){
      if(awaitingReturn){awaitingReturn=false;notify('已恢复本机自评标记');return;}
      const nearest=marks.filter(m=>facing(m.anchor.ids,p)*m.anchor.normal>.08)
        .map(m=>[distance(resolve(m.anchor,p),[x,y]),m]).sort(([a],[b])=>a-b)[0];
      if(nearest?.[0]<15){const m=nearest[1];details(m.region,m.anchor,m);return;}
    }
    if(!isSkinPoint({x,y},p,oval)||!live)return;
    const anchor=bindPoint({x,y},p,triangles);
    if(!anchor)return;
    const [mx,my]=resolve(anchor,live.points);
    const i=Math.floor((mx-live.box.x)*live.w/live.box.w), j=Math.floor((my-live.box.y)*live.h/live.box.h);
    if(i<0||i>=live.w||!live.valid[j*live.w+i]){notify('请点选无遮挡的皮肤区域');return;}
    anchor.normal=facing(anchor.ids,p);
    if(!ref&&mode!=='marks'&&mode!=='dry'){notify('请先完成画面观察');return;}
    const target=ref||current;
    const [u,v]=resolve(anchor,target.points);
    details(zone(u,v,target.points),anchor);
  }
  let press;
  listen(stage,'pointerdown',e=>{
    if(!e.isPrimary||e.button!==0)return;
    press={x:e.clientX,y:e.clientY,button:e.target.closest('button'),timer:setTimeout(()=>{hold=true;update();},380)};
    if(!press.button)stage.setPointerCapture(e.pointerId);
  });
  function release(e){
    if(!press)return;
    clearTimeout(press.timer);
    const r=stage.getBoundingClientRect();
    if(e.type==='pointerup'&&!hold&&!mute&&Math.hypot(e.clientX-press.x,e.clientY-press.y)<10){
      if(!press.button)tap(e.clientX-r.left,e.clientY-r.top);
    }
    press=null;hold=false;update();
  }
  listen(window,'pointerup',release);listen(window,'pointercancel',release);
  listen(stage,'contextmenu',e=>e.preventDefault());
  async function analyzeFrame(frame,metrics,id) {
    phase='scanning';progress=0;update();
    const date=today(), frozen=document.createElement('canvas');
    frozen.width=frame.source.width;frozen.height=frame.source.height;
    frozen.getContext('2d').drawImage(frame.source,0,0);
    const valid=()=>!closed&&ticket===id;
    const allowed=choice()==='on';
    try{
      await nextPaint();if(!valid())return;
      const pixels=sample({...frame,source:frozen},low?112:168);
      const passes=analysisPasses(pixels);
      let step;
      do {
        progress++;
        await nextPaint();if(!valid())return;
        step=passes.next();
      }while(!step.done);
      const result=step.value;
      if(!result.summary.left||!result.summary.right)throw new Error('mask');
      ref=result;phase='done';changed=performance.now();update();
      if(allowed&&choice()==='on'){
        try{
          const row=await capture(frozen,frame.points,frame.width,frame.height,triangles,metrics,result.summary,date);
          if(!valid()||choice()!=='on')return;
          const state=await savePhoto(row,false,valid);
          if(!valid()||choice()!=='on')return;
          if(state==='saved')notify('观察完成 · 今天的留影已保存');
          else {photo=row;ui(replace,state==='exists'?'替换今日留影':'保存今日留影');replace.hidden=false;}
        }catch{if(valid())notify(storageError);}
      }
    }catch{
      if(valid()){phase='failed';update();}
    }finally{frozen.width=0;}
  }
  function infer(frame,now) {
    if(!frame){if(current)reset(true);return;}
    const {points:p}=frame;
    if(lastDate!==today()){lastDate=today();reset();displayMarks();}
    const gap=now-lastAt, span=distance(p[33],p[263]);
    if(current&&(gap>500||distance(current.points[1],p[1])>span*.58))reset(true);
    const mix=current?Math.max(.63,1-Math.exp(-gap/34)):1;
    const smoothed=current?p.map((v,i)=>v.map((n,j)=>current.points[i][j]*(1-mix)+n*mix)):p;
    current={...frame,points:smoothed};lastAt=now;
    if(now-lastProbe<(ref?110:85)&&live)return;
    const start=performance.now();
    const dt=now-lastProbe;lastProbe=now;
    live=sample(frame,80);
    if(performance.now()-start>16||gap>100)low=true;
    if(phase!=='waiting')return;
    const check=quality(frame,live.metrics,previous);previous=p;
    const drift=steadyOrigin && distance(steadyOrigin,p[1])>span*.072;
    if(dt>360||check.hint||drift||screen.querySelector('dialog[open]')||!$('#ar-drawer').hidden){
      stableAt=steadyOrigin=null;status=check.hint||(drift?'请保持镜头稳定':'');return;
    }
    steadyOrigin??=p[1];
    stableAt??=now;
    status='保持一下，正在观察肌肤';
    if(now-stableAt>=1500)void analyzeFrame(frame,check.metrics,++ticket);
  }
  function draw(ctx,found,now) {
    if(!found&&current)reset(true);
    if(!found){ui(message,'请将脸部移到镜头中');return !mute&&!hold;}
    const manual=mode==='marks'||mode==='dry';
    const info={raw:'观察完成 · 切换图层查看，长按看原图',dark:'琥珀色 · 相对偏暗区域',tone:'暖色 · 与面部均值的差异',shine:'浅金色 · 点按面部确认出油感',
      marks:'自主标注 · 点按面部添加或回看',dry:'自评 · 点按部位记录干燥或紧绷'};
    if(ref&&mode==='dark'&&!Object.values(ref.summary).some(r=>r.dark))info.dark='未见明显相对偏暗区域';
    if(ref&&mode==='shine'&&!Object.values(ref.summary).some(r=>r.shine))info.shine='未见明显反光 · 点按记录出油感';
    const tip=manual&&awaitingReturn?'点按镜面恢复本机标记':manual?info[mode]:
      phase==='done'?info[mode]:phase==='failed'?'画面信息不足，请重新分析':phase==='scanning'?'正在分析本次画面':status;
    ui(message,now<noticeUntil?notice:tip);
    if(hold||mute||!current)return false;
    ctx.save();
    ctx.clip(current.outline);
    if(phase==='scanning'){
      const {x,y,w,h}=live.box;
      const line=y+h*progress/6;
      const gradient=ctx.createLinearGradient(x,line-25,x,line);
      gradient.addColorStop(0,'#def7e000');gradient.addColorStop(1,'#def7e0ae');
      ctx.fillStyle=gradient;ctx.fillRect(x,line-25,w,25);
    }
    ctx.globalAlpha=(+opacity.value/100)*Math.min(1,Math.max(0,(now-changed)/180));
    if(mode!=='raw'&&live&&live.metrics.blocked<.48)paint(ctx,current,ref,mode,live,low?136:224,awaitingReturn?none:marks);
    ctx.restore();
    return true;
  }
  return {infer,draw,canPoint:()=>mode==='raw'&&!mute&&!hold&&!screen.querySelector('dialog[open]'),
    stop(){
      closed=true;clearTimeout(press?.timer);events.abort();reset();
      stage.classList.remove('plain-camera');delete stage.dataset.view;screen.classList.remove('observing');
      controls.hidden=true;privacy.hidden=true;journal.onConsent=journal.onDelete=null;
      screen.querySelector('.observe-dialog')?.close();
    }};
}
