import {choice,transaction,skipKey} from './skin-album.mjs?v=20261214-report1';
import {names} from './skin-analysis.mjs?v=20261213-mirror2';
import {resolve} from './skin-mesh.mjs?v=20261213-mirror2';
import {searchCity,locate,forecast} from './skin-weather.mjs?v=20261214-report1';

const stores=['reports','daily'];
const escape=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const unique=list=>[...new Set(list.filter(Boolean))];
const duration=m=>[m>=60?Math.floor(m/60)+' 小时':'',m%60||!m?m%60+' 分钟':''].filter(Boolean).join(' ');
const label=date=>date.replace(/^(\d+)-0?(\d+)-0?(\d+)$/,'$1年$2月$3日');
const header=({date,time,captureId,capturedAt,summary})=>({date,time,captureId,capturedAt,summary});
const keyOf=row=>row?.captureId || (row?'legacy:'+row.time:null);
const photoAllowed=row=>row && (choice()==='on'||row.once);
const recent=(latest,date)=>latest?.date===date;
function areas(summary,mode){
  return Object.keys(summary||{}).filter(k=>k!=='tzone' && names[k] && summary[k][mode]>0)
    .sort((a,b)=>summary[b][mode]-summary[a][mode]).map(k=>names[k]);
}
function observations(summary){
  const out=[];
  for(const mode of ['dark','shine']){
    const parts=areas(summary,mode);
    if(parts.length)out.push(parts[0]+(mode==='dark'?'相对偏暗':'有反光'));
  }
  return out.length?out:[Object.values(summary||{}).some(r=>r.pixels)?'未见明显偏暗或反光':'已保留原图'];
}

// One transaction reads a consistent pair. Old images may lack both the ID and mask.
function pair(date){
  return transaction('readonly',(reports,done,tx)=>{
    const meta=reports.get(date),image=tx.objectStore('daily').get(date);
    image.onsuccess=()=>done({saved:meta.result,image:image.result});
  },stores);
}
export async function lookup(date,latest){
  const {saved,image}=await pair(date).catch(()=>({}));
  const fresh=recent(latest,date);
  const standalone=!saved && photoAllowed(image);
  const report=fresh?header(latest):saved || (standalone?header(image):null);
  const matched=report && keyOf(report)===keyOf(image);
  const row=matched&&(fresh||report.linked!==false)&&photoAllowed(image)?image:null;
  return {report,row,saved,image,preview:report?observations(report.summary).join(' · '):''};
}

// The report store never contains a photo, landmarks, coordinates, raw masks or a free-form note.
function writeReport(meta,photo,expected,remove=false){
  return transaction('readwrite',(reports,done,tx)=>{
    const daily=tx.objectStore('daily'), prev=reports.get(meta.date), image=daily.get(meta.date);
    image.onsuccess=()=>{
      if(prev.result?.revision!==expected.saved?.revision || keyOf(image.result)!==keyOf(expected.image)){
        done(false);return;
      }
      if(remove){
        reports.delete(meta.date);
        if(image.result && keyOf(image.result)===keyOf(meta)) daily.delete(meta.date);
      }else{
        if(photo){
          if(photo.captureId!==meta.captureId || photo.date!==meta.date) {done(false);return;}
          daily.put({...photo,once:true});
        }
        reports.put(meta);
      }
      done(true);
    };
  },stores);
}

function context(env){
  const {date,record,manual,imported,diary,goal}=env;
  const care=record(date), life=manual(date)||{};
  const health=window.GUYU_HEALTH.effectiveImport(life,imported(date)||{});
  const times=['sleepMinutes','activityMinutes'].flatMap((field,i)=>{
    const n=health[field]??life[field];
    return Number.isFinite(n)?[{field,label:i?'活动':'睡眠',minutes:n,source:health[field]!=null?'健康导入':'手动记录'}]:[];
  });
  const uses=diary.uses(date).map(u=>({label:u.label,names:u.names,ids:u.items.map(p=>p.id)}));
  const tags=window.GUYU_DIARY.tags(care,life);
  const self=care.skinObservations||{}, points=[];
  for(const [region,r] of Object.entries(self.regions||{})){
    if(!names[region])continue;
    for(const field of ['dry','tight','oil']){
      if(![0,1,2].includes(r[field]))continue;
      points.push({region,field,level:r[field],anchor:field==='oil'?r.oilAnchor:r.anchor});
    }
  }
  for(const mark of self.marks||[])points.push({field:'mark',region:mark.region,type:mark.type,anchor:mark.anchor});
  for(const [region,field] of Object.entries(care.skinSpots||{}))points.push({region,field});
  // Local day choices can guide advice, but camera contrast is never a self-rating.
  const feeling=tags.some(t=>t.startsWith('泛红刺痛'))?'irritated':
    tags.some(t=>t.startsWith('干燥紧绷')&&!t.endsWith('无'))?'dry':care.feeling;
  const rules=window.GUYU_HEALTH.adviceFor({day:date,manual:{...life,feeling},care:{...care,feeling},health,goalMinutes:goal});
  return {times,uses,tags,points,rules};
}
function ideas(model,env){
  const {summary,weather}=model, {rules,uses}=model.context;
  const candidates=[];
  const push=(action,reason,url)=>candidates.push({action,reason,url});
  for(const r of rules){
    if(r.id==='baseline')continue;
    push(r.action,r.fact+' · '+r.boundary,r.url);
    if(r.id==='irritated')return candidates;
  }
  if(weather?.uv>=3)push('中午外出时尽量走阴凉处，搭配遮阳帽和防晒',
    weather.city+' 当地紫外线峰值预报 '+weather.uv+'，并非当前读数',
    'https://www.who.int/news-room/questions-and-answers/item/radiation-the-ultraviolet-(uv)-index');
  const dark=areas(summary,'dark'),shine=areas(summary,'shine');
  if(shine.length)push('先确认'+shine[0]+'是否有出油感，再决定是否调整清洁习惯','画面有局部反光，光源也会影响观察，不能凭反光判断皮脂量');
  if(dark.length)push('下次在相同光线下对照'+dark[0]+'的明暗','本次画面局部相对偏暗，阴影和拍摄角度也可能造成差异');
  const p=uses.flatMap(u=>u.ids).map(env.productById).find(p=>p?.use && !window.GUYU_SKIN.profile(p).pending);
  if(p)push(p.short+' · '+p.use.split(/[。；]/)[0],'当天已记录该产品，使用方式来自产品库',p.source);
  if(!candidates.length&&rules.length)push(rules[0].action,rules[0].boundary,rules[0].url);
  return candidates;
}
function metrics(model){
  const {summary,context:c}=model;
  const zones=Object.entries(summary||{}).filter(([k,r])=>k!=='tzone'&&names[k]&&r.pixels>0).map(([,r])=>r);
  // Count each valid sample once. Never count the T-zone aggregate twice.
  const parts=mode=>{
    if(!zones.length||!zones.every(r=>Number.isFinite(r[mode])))return '无摘要';
    const pct=100*zones.reduce((s,r)=>s+r[mode],0)/zones.reduce((s,r)=>s+r.pixels,0);
    return pct>0&&pct<.1?'<0.1%':Number(pct.toFixed(1))+'%';
  };
  const dry=c.tags.find(t=>t.startsWith('干燥紧绷'));
  const marks=unique(c.points.filter(m=>m.field==='mark').map(m=>m.type));
  return [
    ['dark','局部偏暗',parts('dark'),'偏暗采样点占比 · 仅比较同一画面'],
    ['shine','油光表现',parts('shine'),'反光采样点占比 · 不代表实际出油量'],
    ['dry','干燥感',dry?.split(' · ')[1] || (dry?'有记录':'未自评'),'用户自评 · 仅显示已标记的干燥或紧绷位置'],
    ['mark','关注位置',marks[0]||'未标记','自主标注 · '+(marks.join('、')||'当天没有标注')],
    ['oil','出油感',c.points.some(m=>m.field==='oil')?'有记录':'未自评','用户自评 · 油光与出油感分开记录']
  ];
}
function pointList(model,mode){
  return model.context.points.filter(m=>m.field===mode || (mode==='dry' && m.field==='tight'));
}
async function decode(blob){
  const img=new Image(),url=URL.createObjectURL(blob);
  try{img.src=url;await img.decode();return img;}finally{URL.revokeObjectURL(url);}
}
async function mountImage(root,photo,model,signal){
  const button=root.querySelector('.rp-picture'),hint=root.querySelector('.rp-hint');
  const canvas=button?.querySelector('canvas'), toggles=[...root.querySelectorAll('[data-view]')];
  let base,mask,held=false,mode='';
  const setHint=message=>{hint.textContent=message;};
  function draw(){
    const cfg=metrics(model).find(x=>x[0]===mode);
    for(const b of toggles)b.setAttribute('aria-pressed',String(b.dataset.view===mode));
    setHint(cfg?.[3] || (photo?.layers?'图像占比按有效采样点计算 · 长按看原图':photo?'仅有原图和摘要，详细图层不可用':'未关联同次留影，仅展示摘要'));
    if(!base || !canvas){
      if(!canvas&&cfg)setHint(cfg[3]+' · 无关联照片');
      return;
    }
    const w=canvas.width,h=canvas.height,ctx=canvas.getContext('2d');
    // The source is raw. The stored box and all mesh coordinates are already in mirror space.
    ctx.save();ctx.translate(w,0);ctx.scale(-1,1);ctx.drawImage(base,0,0,w,h);ctx.restore();
    if(!mode || held)return;
    if(!mask){setHint('没有保存本次遮罩，详细图层不可用');return;}
    const {tile,rgba,g}=mask, [x,y,bw,bh]=photo.layers.box;
    const output=g.createImageData(tile.width,tile.height);
    const imageLayer=mode==='dark'||mode==='shine';
    if(imageLayer){
      let found=false;
      for(let i=0;i<rgba.length;i+=4){
        if(!rgba[i+2])continue;
        const a=rgba[i+(mode==='shine'?1:0)];
        if(!a)continue;
        found=true;
        output.data.set(mode==='dark'?[215,137+28*a/198,45,a]:[255,229,146,a],i);
      }
      if(!found)setHint('本次未见明显'+(mode==='dark'?'相对偏暗区域':'反光区域'));
    }
    g.putImageData(output,0,0);
    if(!imageLayer){
      const texts=[];
      for(const p of pointList(model,mode)){
        const region=names[p.region]||'';
        texts.push(region+(p.type||({dry:'干燥',tight:'紧绷',oil:'出油感'})[p.field]||'')+(['无','轻微','明显'][p.level]||''));
        const a=p.anchor;
        if(!a?.weights || !a?.ids?.every(i=>photo.mesh?.[i]) || !photo.triangles?.some(t=>t.every(id=>a.ids.includes(id))))continue;
        const [px,py]=resolve(a,photo.mesh),u=(px-x)*tile.width/bw,v=(py-y)*tile.height/bh;
        if(u<0||u>=tile.width||v<0||v>=tile.height||!rgba[(Math.floor(v)*tile.width+Math.floor(u))*4+2])continue;
        g.beginPath();g.arc(u,v,tile.width*.028,0,Math.PI*2);
        g.fillStyle=mode==='dry'?'#8bc6df':mode==='oil'?'#efcd80':'#d39198';
        g.fill();g.strokeStyle='white';g.stroke();
      }
      if(texts.length)setHint('自评 · '+unique(texts).join('、'));
      const pixels=g.getImageData(0,0,tile.width,tile.height);
      for(let i=0;i<rgba.length;i+=4)if(!rgba[i+2])pixels.data[i+3]=0;
      g.putImageData(pixels,0,0);
      if(!pixels.data.some((v,i)=>i%4===3&&v))setHint((texts.length?hint.textContent+' · ':'')+'无可定位的自评点');
    }
    ctx.drawImage(tile,x,y,bw,bh);
  }
  toggles.forEach(b=>b.onclick=()=>{mode=mode===b.dataset.view?'':b.dataset.view;draw();});
  draw();
  if(!canvas)return;
  try{
    base=await decode(photo.blob);
    if(signal.aborted)return;
    canvas.width=base.naturalWidth;canvas.height=base.naturalHeight;
    draw();
    let timer,pressed=false;
    button.onpointerdown=e=>{
      button.setPointerCapture(e.pointerId);pressed=false;
      timer=setTimeout(()=>{pressed=held=true;draw();},260);
    };
    button.onpointerup=button.onpointercancel=()=>{clearTimeout(timer);held=false;draw();};
    button.oncontextmenu=e=>e.preventDefault();
    button.onclick=()=>{if(!pressed){mode='';draw();}pressed=false;};
    signal.addEventListener('abort',()=>{clearTimeout(timer);canvas.width=0;},{once:true});
    if(photo.layers?.mask){
      const png=await decode(photo.layers.mask);
      if(signal.aborted)return;
      const tile=document.createElement('canvas');tile.width=png.naturalWidth;tile.height=png.naturalHeight;
      const g=tile.getContext('2d',{willReadFrequently:true});
      g.drawImage(png,0,0);
      mask={tile,g,rgba:g.getImageData(0,0,tile.width,tile.height).data};
      draw();
    }
  }catch{setHint('原图或图层无法读取，仍可查看摘要');}
}
const credit='<small class="rp-credit">来源 · <a target="_blank" rel="noopener noreferrer" href="https://open-meteo.com/">Open-Meteo</a> / <a href="https://www.geonames.org/" target="_blank" rel="noopener noreferrer">GeoNames</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a></small>';
function weatherCard(weather,allow){
  const values=weather?'<p>'+escape(weather.city)+'</p><div class="rp-conditions">'+
    [['室外气温',weather.temperature+'°C'],['相对湿度',weather.humidity+'%'],['紫外线峰值预报',weather.uv]]
      .map(([name,v])=>'<div><small>'+name+'</small><b>'+escape(v)+'</b></div>').join('')+
    '</div><small>'+escape(weather.time.replace('T',' ')+' · '+weather.timezone)+'</small>':'';
  if(!allow&&!values)return '';
  return '<section><h2>当地环境</h2>'+values+(allow?
    '<details class="rp-places"><summary>'+(values?'更换城市':'开启当地环境')+'</summary>'+
    '<small>仅向天气服务发送搜索词或约 0.1° 的位置，不发送照片或健康记录</small>'+
    '<form><input type="search" required maxlength="50" placeholder="输入城市" aria-label="城市"><button>搜索</button></form>'+
    '<button id="rp-locate">使用当前位置</button><div class="rp-options"></div><small role="status"></small></details>':'')+credit+'</section>';
}
function bindWeather(host,signal,apply){
  const form=host.querySelector('form');
  if(!form)return;
  const location=host.querySelector('#rp-locate'),list=host.querySelector('.rp-options'),status=host.querySelector('[role="status"]');
  let version=0;
  async function load(fn){
    const id=++version;
    status.textContent='正在查询';
    list.replaceChildren();
    try{
      const data=await fn();
      if(signal.aborted||id!==version)return;
      status.textContent='';
      if(!Array.isArray(data)){apply(data);return;}
      for(const city of data){
        const option=document.createElement('button');
        option.textContent=city.city;
        option.onclick=()=>load(()=>forecast(city,signal));
        list.append(option);
      }
    }catch(e){if(!signal.aborted&&id===version)status.textContent=e.message;}
  }
  location.onclick=()=>load(async()=>forecast(await locate(),signal));
  form.onsubmit=e=>{e.preventDefault();load(()=>searchCity(form.querySelector('input').value,signal));};
}
function lifeCard({times,uses,tags}){
  const items=times.map(t=>[t.label+' · '+t.source,duration(t.minutes)])
    .concat(uses.map(u=>[u.label,u.names]),tags.length?[['肤感自评',tags.join('、')]]:[]);
  return items.length?'<section><h2>生活与护理</h2>'+items.map(([k,v])=>'<div class="rp-pair"><span>'+escape(k)+'</span><span>'+escape(v)+'</span></div>').join('')+'</section>':'';
}
function adviceCard(model,env,ai){
  const {advice,source}=model;
  const products=unique(model.context.uses.flatMap(u=>u.ids)).map(env.productById).filter(Boolean);
  return '<section><h2>护理建议</h2><small>'+escape(source)+'</small>'+
    advice.map(a=>'<p>'+escape(a.action)+'</p>').join('')+
    products.map(p=>'<div class="rp-product"><img alt="" src="'+escape(p.image)+'">'+escape(p.short)+'</div>').join('')+
    '<details><summary>建议依据</summary>'+advice.map(a=>'<p>'+escape(a.reason)+
      (/^https:\/\//.test(a.url)?' <a href="'+escape(a.url)+'" target="_blank" rel="noopener noreferrer">资料</a>':'')+'</p>').join('')+'</details>'+
    (ai?'<button id="rp-ai">请 AI 帮我选重点</button>':'')+'</section>';
}
function overview(model,photo){
  return '<div class="rp-hero"><div class="rp-story"><div><small>'+escape(label(model.date))+'<br>'+escape(model.time||'')+'</small>'+
    '<h2>'+observations(model.summary).map(escape).join('<br>')+'</h2></div>'+
    (photo?.blob?'<button class="rp-picture" aria-label="查看原图"><canvas></canvas></button>':'')+'</div>'+
    '<div class="rp-dials">'+metrics(model).map(([mode,name,v])=>'<button data-view="'+mode+'"><b>'+escape(v)+'</b>'+name+'</button>').join('')+
    '</div><small class="rp-hint" aria-live="polite"></small></div>';
}
// Drafts live only while the matching capture is reachable in this tab.
const drafts=new WeakMap();
export function mount(env){
  const {host,date,assistant}=env;
  let latest=env.latest;
  let page,closed=false,writing=false;
  const find=s=>host.querySelector(s);
  async function show(stored=false,notice=''){
    const pair=await lookup(date,latest);
    if(closed)return;
    const {image,saved}=pair;
    // A previously authorized capture can be revisited after a reload.
    // Do not merge it with a different saved report, even on the same day.
    if(!recent(latest,date)&&date===env.today()&&photoAllowed(image)&&image.captureId&&
      (!saved||saved.captureId===image.captureId&&saved.linked!==false)&&!stored)latest=image;
    const live=recent(latest,date);
    const match=!!(live&&saved&&saved.captureId===latest.captureId);
    const fresh=live&&!stored;
    const older=saved||(photoAllowed(image)?header(image):null);
    const entry=fresh?header(latest):older;
    if(!entry){
      host.innerHTML='<section>这一天没有已保存的报告</section><button class="rp-main" data-journey="mirror">打开知肤镜</button>';
      return;
    }
    const sameImage=keyOf(entry)===keyOf(image);
    const photo=fresh?latest:(sameImage&&photoAllowed(image)&&entry.linked!==false?image:null);
    const model={...entry,context:entry.context||context(env)};
    if(entry.context)model.context={...entry.context,points:photo?.reportPoints||entry.context.points};
    
    if(fresh)model.weather=drafts.get(latest)?.weather || (match?saved.weather:null);
    const candidates=()=>ideas(model,env);
    function local(){
      model.advice=candidates().slice(0,2);
      model.source=fresh?'本机规则':'本机规则 · 按当日日记回顾';
    }
    if(!model.advice)local();
    if(fresh&&match&&saved.source?.startsWith('AI')&&JSON.stringify(saved.context.tags)===JSON.stringify(model.context.tags)&&
      saved.advice.every(a=>candidates().some(b=>a.action===b.action&&a.reason===b.reason))){
      model.advice=saved.advice;model.source=saved.source;
    }
    let savePhoto=Boolean(fresh&&(sameImage&&photoAllowed(image)||choice()==='on'&&!image));
    const past=date!==env.today();
    const useAI=fresh&&assistant.provider()&&model.context.uses.some(u=>u.ids.length)&&candidates().length>1;
    function paint(){
      page?.abort();
      page=new AbortController();
      const {signal}=page;
      const withImage=!!photo?.blob && fresh;
      const deleteAllowed=!fresh||match||(!saved&&sameImage);
      const primary=past?'查看护理日记':'记录本次护理';
      host.innerHTML=overview(model,photo)+weatherCard(model.weather,fresh&&!past)+lifeCard(model.context)+adviceCard(model,env,useAI)+
        '<div class="rp-controls">'+
        (fresh?'<small>报告仅保存在本机，含摘要、当日记录与建议</small>'+
          (withImage?'<label><input type="checkbox" id="rp-consent" '+(savePhoto?'checked':'')+'>关联保存本次照片、面部网格和图层</label>'+(choice()==='on'?'<small>每日留影已单独开启，取消关联不会删除原留影</small>':''):'')+
          '<button id="rp-save">'+(saved?'更新本机报告':'保存报告')+'</button>':'')+
        '<div id="rp-status" role="status">'+escape(notice)+'</div>'+
        (live&&older&&(!sameImage||!!saved)?'<button id="rp-switch">'+(fresh?'查看已保存版本':'返回本次分析')+'</button>':'')+
        (deleteAllowed?'<button id="rp-delete">删除'+(saved?'报告':'留影')+'</button>':'')+
        '</div><button class="rp-main">'+primary+'</button>';
      void mountImage(host,photo,model,signal);
      const message=s=>{if(!signal.aborted)find('#rp-status').textContent=s;};
      bindWeather(host,signal,weather=>{
        if(date!==env.today())return message('日期已变化，请重新分析');
        model.weather=weather;
        drafts.set(latest,{weather});local();paint();
      });
      if(withImage)find('#rp-consent').onchange=e=>{savePhoto=e.target.checked;};
      if(live&&older&&(!sameImage||!!saved))find('#rp-switch').onclick=()=>{if(!writing){host.scrollTop=0;void show(!stored);}};
      find('.rp-main').onclick=()=>past?env.diary.view(date):env.navigate('today');
      if(useAI)find('#rp-ai').onclick=async e=>{
        const button=e.currentTarget;
        const options=candidates().slice(0,5);
        const product=model.context.uses.flatMap(u=>u.ids)[0];
        const query='从以下建议中优先选择一到两条，只回复序号，用逗号隔开\n'+options.map((a,i)=>(i+1)+' '+a.action).join('\n');
        if(!confirm('向已连接的 AI 发送产品编号与以下候选建议，可能涉及肤感和生活情况，不发送照片、位置或原始记录\n'+query))return;
        button.disabled=true;button.textContent='正在筛选';
        const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
        signal.addEventListener('abort',()=>controller.abort(),{once:true});
        try{
          const answer=String(await assistant.rankReport(product,query,controller.signal)).trim();
          if(signal.aborted)return;
          if(!/^[1-5](?:[,，、] *[1-5])?$/.test(answer))throw Error();
          const selected=unique(answer.match(/\d/g)).map(i=>options[i-1]);
          if(!selected.every(Boolean))throw Error();
          model.advice=selected;model.source='AI 筛选 · 本机规则';paint();
        }catch{if(!signal.aborted){button.disabled=false;button.textContent='暂用本机规则，重试 AI';}}
        finally{clearTimeout(timer);}
      };
      async function commit(remove){
        if(writing)return;
        const linked=!remove&&withImage&&savePhoto;
        if(remove&&!confirm('删除本机报告及与它同次的留影和图层？护理日记会保留'))return;
        if(!remove&&(saved||linked&&image&&!sameImage)&&
          !confirm('确认保存此次报告'+(saved?'并替换已存报告':'')+(linked&&image&&!sameImage?'和当天留影':'')+'？'))return;
        writing=true;
        try{
          const meta={...model,linked:!!linked,revision:crypto.randomUUID(),context:{...model.context,
            points:model.context.points.map(({region,field,level,type})=>({region,field,level,type}))}};
          const row=linked?{...photo,reportPoints:model.context.points}:null;
          if(!await writeReport(meta,row,pair,remove))return message('本机记录已变化，请重新打开报告');
          if(remove){
            if(sameImage)try{localStorage.setItem(skipKey,date);}catch{}
            if(live&&keyOf(latest)===keyOf(entry)){env.clearCapture(date);latest=null;}
            if(!closed)env.diary.view(date);
          }else if(!closed)await show(true,'已保存到本机');
        }catch{message('保存或删除未完成，请检查浏览器存储权限和空间');}
        finally{writing=false;}
      }
      if(fresh)find('#rp-save').onclick=()=>commit(false);
      if(deleteAllowed)find('#rp-delete').onclick=()=>commit(true);
    }
    paint();
  }
  host.scrollTop=0;
  show().catch(error=>{console.error(error);if(!closed)host.textContent='报告读取失败，请返回后重试';});
  return ()=>{closed=true;page?.abort();host.replaceChildren();};
}

