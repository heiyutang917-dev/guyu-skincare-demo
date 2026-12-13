import {names} from './skin-analysis.mjs?v=20261213-mirror2';
import {resolve,facing} from './skin-mesh.mjs?v=20261213-mirror2';
import {observations,loci,visible,composite,project,hit,brush,dist} from './skin-focus.mjs?v=20261213-mirror2';

const tzone=['nose','forehead','leftWing','rightWing'];
const level=['无','轻微','明显'];
function entries(journal,mode){
  const date=journal.today(),result=[],seen=new Set();
  for(const [day,row] of Object.entries(journal.records()).sort(([a],[b])=>b.localeCompare(a))){
    if(day!==date&&mode!=='marks')continue;
    for(const m of row.skinObservations?.marks||[]){
      if(seen.has(m.id))continue;
      seen.add(m.id);
      result.push({...m,key:m.id,date:day,title:m.type==='其他关注区域'?'自主关注':m.type+'关注',
        mode:'marks',basis:day+' · 自主标记',tint:[224,135,148]});
    }
  }
  for(const [region,r] of Object.entries(journal.read(date).skinObservations?.regions||{})){
    const fields=['dry','tight'].filter(k=>r[k]!=null);
    if(r.anchor&&fields.length&&(mode==='dry'||r.dry||r.tight))
      result.push({key:'dry'+region,region,mode:'dry',anchor:r.anchor,title:r.dry?'干燥感':r.tight?'紧绷感':'肤感自评',
        basis:'自评 · '+fields.map(k=>(k==='dry'?'干燥':'紧绷')+level[r[k]]).join(' / '),tint:[143,192,223]});
    if(r.oilAnchor&&r.oil!=null&&(mode==='shine'||r.oil))
      result.push({key:'oil'+region,region,mode:'shine',anchor:r.oilAnchor,title:'出油感'+level[r.oil],
        basis:'今日自评',tint:[251,218,139]});
  }
  return result;
}
function suggest(journal,target){
  const recent=journal.days().map(journal.read),used=new Set(),key=target.region;
  let dryDays=0;
  for(const day of recent){
    for(const period of ['am','pm'])if(day[period])used.add(day[period+'ProductId']);
    for(const s of day.mirrorCare||[])used.add(s.productId);
    const r=day.skinObservations?.regions?.[key];
    const spot=day.skinSpots?.[tzone.includes(key)?'tzone':key];
    if(r?.dry||r?.tight||['tight','dry'].includes(spot))dryDays++;
  }
  const today=journal.read(journal.today()),r=today.skinObservations?.regions?.[key];
  let aim=/保湿|舒缓/,hint='先核对肤感，沿用熟悉的基础护理';
  if(dryDays||today.feeling==='dry'){
    hint=(dryDays?'近 7 天有 '+dryDays+' 天自评干燥或紧绷':'今天自评偏干')+'，可关注保湿';
  }else if(target.items.some(a=>a.mode==='marks')){
    hint='以自评为准，记录变化，不在标记处反复揉搓';
  }else if(target.items.some(a=>a.mode==='shine')){
    if(r?.oil){aim=/控油|清爽/;hint='已自评有出油感，可关注清爽肤感';}
    else hint='光源也会产生反光，先核对出油感';
  }else if(target.items.some(a=>['dark','tone'].includes(a.mode))){
    aim=/焕亮|提亮|美白/;hint='可关注匀亮护理，换相同光线再回看';
  }
  const current=journal.selected();
  const rank=p=>Number(p.id===current)*3+Number(used.has(p.id))*2+Number(aim.test(p.effects.join('')))*4;
  const products=journal.products.filter(p=>p.area==='face'&&!window.GUYU_SKIN.profile(p).pending)
    .sort((a,b)=>rank(b)-rank(a));
  return {products,hint,used,current};
}
function element(parent,tag,content,cls){
  const node=document.createElement(tag);
  if(content)node.textContent=content;
  if(cls)node.className=cls;
  parent.append(node);return node;
}
function action(parent,name,fn,cls){
  const b=element(parent,'button',name,cls);b.type='button';b.onclick=fn;return b;
}
function aura(ctx,x,y,r,alpha,color){
  ctx.save();ctx.globalAlpha*=alpha;
  const gradient=ctx.createRadialGradient(x,y,0,x,y,r);
  gradient.addColorStop(0,color);gradient.addColorStop(1,'transparent');
  ctx.fillStyle=gradient;ctx.fillRect(x-r,y-r,2*r,2*r);ctx.restore();
}
export function createCare(journal,stage,inspect,notify){
  const panel=element(journal.screen,'aside','','care-lens');
  panel.hidden=true;panel.setAttribute('aria-label','局部护理');
  const chips=element(stage,'div','','care-pins');
  let ref,measured,groups,mode,targets=[],active,hover,since,stroke,session,texture,blocked=false;
  let undo=[],done=new Set(),finish=0,pulse,fade,ring,progress,locked=false,tip;
  function blur(){
    if(hover)texture=null;
    hover=tip=null;stroke?.clear();
  }
  function clear(){
    blur();active=stroke=session=null;texture=null;ring=null;
    panel.replaceChildren();panel.hidden=true;
  }
  function reset(){
    clear();chips.replaceChildren();ref=measured=groups=texture=fade=pulse=null;
    targets=[];finish=0;undo=[];done.clear();locked=false;
  }
  function refresh(layer,hide){
    clear();finish=0;fade=pulse=null;mode=layer;blocked=hide;
    chips.replaceChildren();targets=[];
    if(!ref||mode==='raw')return;
    if(mode==='spots')return;
    groups=loci(ref,measured,blocked?[]:entries(journal,mode));
    populate();
  }
  function populate(){
    texture=null;chips.replaceChildren();
    targets=visible(groups,mode,done);
    for(const a of targets){
      a.chip=action(chips,a.label,()=>select(a));
      a.chip.hidden=true;
      a.chip.setAttribute('aria-label',names[a.region]+' · '+a.label);
    }
    footer();
  }
  function footer(){
    if(!undo.length)return;
    panel.hidden=false;panel.className='care-lens compact';
    const completed=undo.some(u=>u.record);
    element(panel,'span',finish?(completed?'今日护理完成':'本次已跳过'):(completed?'已记录护理':'已跳过'));
    action(panel,'撤销',back,'care-back');
    if(!finish)action(panel,'结束本次',end);
    else action(panel,'回看分析',()=>{done.clear();undo=[];refresh(mode,blocked);});
  }
  function end(){
    clear();finish=performance.now();footer();
  }
  function back(){
    if(stroke){clear();footer();return;}
    const prev=undo.at(-1);
    if(!prev)return;
    if(prev.record&&!journal.undoCare(prev.record)){notify('未能撤销，请检查存储空间');return;}
    undo.pop();prev.ids.forEach(id=>done.delete(id));
    clear();finish=0;pulse=fade=null;populate();
  }
  function complete(method){
    if(!active||fade)return;
    const now=performance.now(),ids=active.items.map(a=>a.id);
    let record;
    if(method!=='skip'){
      if(!session)return;
      record={...session,method,region:active.region,location:names[active.region],anchor:active.anchor,
        observations:active.items.map(a=>({name:a.title,source:a.manual?'self':'image'}))};
      if(!journal.saveCare(record)){
        notify('未保存，请检查当日肤感和存储空间');stroke.clear();return;
      }
      pulse={anchor:active.anchor,at:now};
    }
    undo.push({ids,record});ids.forEach(id=>done.add(id));
    fade={target:active,stroke,at:now};
    clear();locked=true;
  }
  function start(product,period){
    if(!active||!product)return;
    session={date:journal.today(),period,productId:product.id,id:crypto.randomUUID()};
    stroke=brush(ref,active);texture=null;
    panel.className='care-lens compact';panel.replaceChildren();
    progress=element(panel,'span',names[active.region]+' · 轻划');
    action(panel,'手动完成',()=>complete('manual'),'care-go');
    action(panel,'撤销',back);
    action(panel,'跳过',()=>complete('skip'));
  }
  function select(a){
    if(!a||stroke||fade||finish||!targets.includes(a))return;
    clear();active=a;locked=true;
    panel.hidden=false;panel.className='care-lens';
    const head=element(panel,'div','','care-head');
    element(head,'strong',names[a.region]+' · '+a.label);
    action(head,'关闭',()=>{clear();footer();});
    const body=element(panel,'div','','care-notes');
    const actions=element(panel,'div','','care-choices');
    const shown=new Set();
    for(const item of a.items){
      if(!item.manual&&shown.has(item.mode))continue;
      shown.add(item.mode);
      const line=element(body,'div','','care-line');
      element(line,'span',(item.manual?'自评':'画面')+' · '+item.title+'　'+item.basis.replace(/^自评 · /,''));
      action(line,item.manual?'编辑':'详情',()=>{clear();inspect(item);},'care-detail');
    }
    const {products,hint,used,current}=suggest(journal,a);
    const unsafe=journal.read(journal.today()).feeling==='irritated';
    if(unsafe||!products.length){
      element(body,'p',unsafe?'今天记录了刺痛或明显泛红，暂缓护理':'暂无可核对的面部产品');
      action(actions,'跳过',()=>complete('skip'));return;
    }
    const summary=element(panel,'div','','care-summary');
    panel.insertBefore(summary,body);
    element(summary,'p',hint);
    const prod=element(summary,'div','','care-product');
    const select=element(prod,'select');select.setAttribute('aria-label','确认本次使用的产品');
    for(const p of products)element(select,'option',p.short+(current===p.id?' · 已选':used.has(p.id)?' · 用过':'')).value=p.id;
    const period=element(prod,'select');period.setAttribute('aria-label','护理时段');
    element(period,'option','晨间').value='am';element(period,'option','晚间').value='pm';
    period.value=new Date().getHours()<15?'am':'pm';
    const p=()=>products[select.selectedIndex];
    const guide=element(summary,'small'),usage=element(guide,'span');
    const link=element(guide,'a','品牌资料 ↗');link.target='_blank';link.rel='noopener';
    select.onchange=()=>{
      const serum=p().id==='spot-serum'&&p().short.includes('净白瓶');
      const cream=p().id==='cream-pro';
      usage.textContent=serum?'洁面爽肤后均匀涂开，白天配合防晒　':cream?'搭配光感水和精华时，面霜最后用　':'用法与用量以包装为准　';
      link.href=serum?'https://www.guyu.com.cn/detail/405.html':cream?'https://www.guyu.com.cn/item/8.html':p().source;
    };select.onchange();
    action(actions,'成分原理',()=>journal.openFormula(p().id,usage.textContent.trim()));
    action(actions,'跳过',()=>complete('skip'));
    action(actions,'开始护理',()=>start(p(),period.value),'care-go');
    panel.scrollTop=0;
  }
  function move(frame,id,xy,now){
    if(!stroke||!active)return;
    const point=xy&&project(ref,frame,xy);
    const change=stroke.move(id,point,now,xy,dist(frame.points[33],frame.points[263])*1.45);
    if(!change)return;
    if(change==='enter'){ring={xy,at:now};return;}
    texture=null;
    progress.textContent='轨迹 '+Math.floor(change.progress*100)+'%';
    if(change.progress>=1)complete(id===0?'touch':'gesture');
  }
  function track(frame,now){
    if(!ref||finish||fade||mode==='raw'||mode==='spots')return;
    if(stroke){
      for(const id of [8,12])move(frame,id,frame.hand?.[id],now);
      return;
    }
    if(active)return;
    const finger=frame.hand?.[8],t=finger&&hit(targets,project(ref,frame,finger),ref.w);
    if(!t)locked=false;
    if(locked)return;
    if(hover!==t){hover=t;since=now;texture=null;}
    tip=finger;
    if(t&&now-since>=500)select(t);
  }
  function draw(ctx,frame,now,opacity,live){
    const {points,width,height}=frame;
    if(fade&&now-fade.at>=440){
      fade=null;populate();
      if(!targets.length)end();
    }
    const alpha=finish?Math.max(0,1-(now-finish)/500):1;
    const glowing=finish&&undo.some(u=>u.record);
    if(glowing&&now-finish<810){
      const t=(now-finish)/810;
      aura(ctx,...points[1].slice(0,2),ref.box.w*(.3+t),Math.sin(t*Math.PI)*.32,'#ccffdc');
    }
    if(pulse&&now-pulse.at<700){
      const t=(now-pulse.at)/700;
      aura(ctx,...resolve(pulse.anchor,points),ref.box.w*(.07+.24*t),Math.sin(t*Math.PI)*.73,'#bcffd7');
    }
    if(ring&&now-ring.at<420){
      const t=(now-ring.at)/420;
      ctx.save();ctx.strokeStyle='rgba(236,255,248,'+(1-t)+')';ctx.lineWidth=1;
      ctx.beginPath();ctx.arc(...ring.xy,6+t*22,0,2*Math.PI);ctx.stroke();ctx.restore();
    }
    if(hover&&tip){
      const t=Math.min(1,(now-since)/500);
      aura(ctx,...tip,26,.55,'#ecffeb');
      ctx.save();ctx.strokeStyle='#eefff2';ctx.lineWidth=1.6;ctx.beginPath();
      ctx.arc(...tip,15,-Math.PI/2,t*2*Math.PI-Math.PI/2);ctx.stroke();ctx.restore();
    }
    const slots=[],alive=targets.filter(t=>facing(t.anchor.ids,points)*t.anchor.normal>.08);
    const enabled=new Set();
    const protect=[33,263,133,362,1,61,291,13].map(k=>points[k]);
    // Prefer one principal label per dimension before filling the remaining slots.
    const seen=new Set(),ordered=[],rest=[];
    for(const a of alive){
      (seen.has(a.mode)?rest:ordered).push(a);seen.add(a.mode);
    }
    if(active||hover)ordered.unshift(active||hover);
    ctx.save();
    for(const t of new Set([...ordered,...rest])){
      if(slots.length>=6||!alive.includes(t)||!alpha)continue;
      const [x,y]=resolve(t.anchor,points);
      if(x<0||x>width||y<0||y>height)continue;
      const mx=Math.floor((x-live.box.x)*live.w/live.box.w),my=Math.floor((y-live.box.y)*live.h/live.box.h);
      if(!live.valid[my*live.w+mx]&&t!==active&&t!==hover)continue;
      if(t.left==null||Math.abs(x-points[1][0])>8)t.left=x<points[1][0];
      const left=t.left,w=Math.min(width/2-10,20+Array.from(t.label).length*11);
      const tx=left?6:width-6-w,end=left?tx+w:tx;
      let ty;
      for(let i=0;i<height/14+3;i++){
        const yy=Math.max(26,Math.min(height-26,y+(i%2?1:-1)*Math.ceil(i/2)*32));
        if(slots.some(s=>s.left===left&&Math.abs(s.y-yy)<31))continue;
        if(protect.some(([a,b])=>a>=tx-10&&a<=tx+w+10&&Math.abs(b-yy)<25))continue;
        if(x>tx-5&&x<tx+w+5&&Math.abs(y-yy)<19)continue;
        if(slots.some(s=>s.x>tx-4&&s.x<tx+w+4&&Math.abs(s.v-yy)<20))continue;
        ty=yy;break;
      }
      if(ty==null)continue;
      slots.push({left,y:ty,x,v:y});
      const fadeOut=t===fade?.target?1-(now-fade.at)/440:1;
      const strength=alpha*opacity*fadeOut*(active && active!==t ? .3 : 1);
      enabled.add(t);
      t.chip.style.cssText='width:'+w+'px;opacity:'+strength+';transform:translate3d('+tx+'px,'+(ty-14)+'px,0)';
      t.chip.classList.toggle('lit',t===hover||t===active);
      ctx.globalAlpha=strength;ctx.lineWidth=.8;ctx.strokeStyle='#fffef2';ctx.fillStyle='#fffef4';
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo((end+x)*.5,ty);ctx.lineTo(end,ty);ctx.stroke();
      ctx.beginPath();ctx.arc(x,y,2.6,0,Math.PI*2);ctx.fill();
      if(t===active||t===hover)aura(ctx,x,y,18, .54+.23*Math.cos(now/250),'#fffedd');
    }
    for(const t of targets)if(t.chip.hidden===enabled.has(t))t.chip.hidden=!enabled.has(t);
    ctx.restore();return alpha;
  }
  return {reset,refresh,track,draw,blur,move,
    load(result,triangles){reset();ref=result;measured=observations(ref,triangles);},
    layer(now){
      if(!texture||fade){
        texture=composite(ref,groups,targets,mode,active,hover,stroke);
        if(fade){
          const f=Math.max(0,1-(now-fade.at)/440);
          for(const i of fade.target.mask)texture.textures.focus[4*i+3]*=f*(1-(fade.stroke?.erased[i]||0));
        }
      }
      return texture;
    },
    tap(frame,xy){
      if(stroke||finish||fade)return true;
      const t=hit(targets,project(ref,frame,xy),ref.w);
      if(t)select(t);
      return !!t;
    },
    get count(){return targets.length;},
    get caring(){return !!stroke;},
    get opacity(){return finish?Math.max(0,1-(performance.now()-finish)/500):1;},
    get hint(){return finish?(undo.some(u=>u.record)?'今日护理完成':'已返回自然镜面'):stroke?'轻划即可，无需反复涂抹':active?'请确认本次产品和时段':'';},
    stop(){reset();chips.remove();panel.remove();}
  };
}
