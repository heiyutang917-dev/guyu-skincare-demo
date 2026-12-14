(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const labels = {comfortable:'状态平稳', dry:'干燥紧绷', oil:'容易出油', dull:'肤色暗沉', irritated:'泛红刺痛', acne:'痘痘困扰'};
  const levels = ['无','轻微','一般','明显','非常明显'];
  const steps = ['今天的护理','今天的肌肤感觉如何？','昨晚睡了多久？','今天活动了多久？','今日护理日记'];
  const periods = {am:'晨间', pm:'夜间'};
  const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  const day = key => new Date(key+'T12:00:00');
  const dateLabel = key => day(key).toLocaleDateString('zh-CN',{year:'numeric',month:'long',day:'numeric'});
  const duration = m => [m>=60 ? Math.floor(m/60)+'小时' : '', m%60 || !m ? (m%60)+'分钟' : ''].join('');
  const inclusive = (lo,hi) => Array.from({length:hi-lo+1},(_,i)=>lo+i);
  const backIcon = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>';
  const rated = k => k==='dry' || k==='dull';
  const valid = n => Number.isInteger(n) && n>=0 && n<=4;

  // Only choices confirmed by the user enter the diary. Camera metrics are never read here.
  function feelings(r, life) {
    const saved = Array.isArray(r.diaryFeelings);
    const set = new Set(saved ? r.diaryFeelings : [r.feeling,life?.feeling]);
    const scores = {};
    for (const k of ['dry','dull']) if (valid(r[k])) {
      scores[k] = r[k];
      if (r[k]>0) set.add(k);
    }
    if (!saved) {
      for (const f of Object.values(r.skinSpots || {})) set.add(f==='tight'?'dry':f);
      for (const region of Object.values(r.skinObservations?.regions || {})) {
        for (const field of ['dry','tight','oil']) {
          const v = region[field];
          if (v!==1 && v!==2) continue;
          const k = field==='oil'?'oil':'dry';
          set.add(k);
          if (k==='dry' && !valid(r.dry)) scores.dry = Math.max(scores.dry||0, v===1?1:3);
        }
      }
      for (const m of r.skinObservations?.marks || []) {
        if (m.type==='痘痘') set.add('acne');
        if (m.type==='泛红') set.add('irritated');
      }
    }
    const selected = Object.keys(labels).filter(k=>set.has(k));
    if (selected.length>1 && selected[0]==='comfortable') selected.shift();
    return { selected, scores };
  }
  function tags(r, life) {
    const {selected,scores} = feelings(r,life);
    const keys = [...new Set([...selected,...Object.keys(scores)])];
    return keys.map(k=>labels[k]+(valid(scores[k])?' · '+levels[scores[k]]:''));
  }

  // Native scrolling supplies momentum on touch devices. Read the actual offset at commit,
  // even if the user taps Next while the picker is coasting.
  function wheel(parent, name, unit, min, max, initial, changed) {
    const col = document.createElement('div');
    col.className = 'd-col';
    col.innerHTML = '<div class="d-wheel" tabindex="0" role="spinbutton" aria-label="'+name+'"></div><span>'+unit+'</span>';
    parent.append(col);
    const list = col.firstChild;
    let items, current, limit, timer, frame, height;
    const read = () => Math.max(min,Math.min(limit,min+Math.round(list.scrollTop/height)));
    function paint() {
      frame = 0;
      const pos = list.scrollTop/height;
      const next = read();
      for (let i=Math.max(0,Math.floor(pos)-3); i<=Math.min(items.length-1,Math.ceil(pos)+3); i++) {
        const distance = Math.abs(i-pos);
        items[i].style.opacity = String(Math.max(.09,1-distance*.38));
        items[i].style.fontSize = Math.max(18,32-distance*6)+'px';
      }
      list.setAttribute('aria-valuenow',next);
      list.setAttribute('aria-valuetext',next+unit);
      if (current!==next) { current=next; changed(); }
    }
    function move(n) {
      list.scrollTop = (Math.min(limit,Math.max(min,n))-min)*height;
      paint();
    }
    function reset(high,n) {
      clearTimeout(timer);
      limit=high;
      list.innerHTML = inclusive(min,limit).map(i=>'<div aria-hidden="true">'+(unit==='分钟'?String(i).padStart(2,'0'):i)+'</div>').join('');
      items=Array.from(list.children);
      height=items[0].offsetHeight;
      list.setAttribute('aria-valuemin',min);
      list.setAttribute('aria-valuemax',limit);
      current=Math.min(limit,n);
      move(current);
    }
    reset(max,initial);
    list.addEventListener('scroll',()=>{
      if (!frame) frame=requestAnimationFrame(paint);
      clearTimeout(timer);
      timer=setTimeout(()=>{if(list.isConnected && Math.abs(list.scrollTop-(read()-min)*height)>.5) move(read());},175);
    },{passive:true});
    list.onclick = e=>{const i=items.indexOf(e.target); if(i>=0)move(min+i);};
    list.onkeydown = e=>{
      const n={ArrowDown:read()+1,ArrowUp:read()-1,Home:min,End:limit,PageDown:read()+5,PageUp:read()-5}[e.key];
      if(n!==undefined){e.preventDefault();move(n);}
    };
    return {read,move,reset,limit:()=>limit};
  }

  function create({today,dateKey,record,manual,imported,goal,products,activeProduct,commitState,navigate,refresh,range,scan,reportAt}) {
    const body=$('flow-body'), head=$('flow-head'), next=$('flow-next'), msg=$('flow-message');
    const product = id => products.find(p=>p.id===id);
    const shift = (key,delta)=>{const d=day(key);d.setDate(d.getDate()+delta);return dateKey(d);};
    const source = key=>window.GUYU_HEALTH.effectiveImport(manual(key),imported(key));
    const data = key=>({...manual(key),...source(key)});
    const drafts = new Map();
    let key=today(), step=0, single=false, origin='growth', pending=false, draft, sub='', readTime, lock=0;
    let photoURL, photoVersion=0;
    function uses(k) {
      const r=record(k);
      return Object.keys(periods).filter(p=>r[p]).map(p=>{
        const ids = [...new Set([r[p+'ProductId'],...(r.mirrorCare||[]).filter(x=>x.period===p).map(x=>x.productId)])];
        const items=ids.map(product).filter(Boolean);
        return {period:p,label:periods[p],items,names:items.map(p=>p.short).join('、') || '已护理'};
      });
    }
    const tagsAt = k=>tags(record(k),manual(k));
    const reportDates=new Set();
    const hasData = (k,includeReport=true)=>!!((includeReport && reportDates.has(k)) || uses(k).length || tagsAt(k).length || Object.keys(manual(k)).length || Object.keys(imported(k)).length ||
      record(k).skinObservations?.marks?.length || Object.keys(record(k).skinObservations?.regions||{}).length);
    function resetPhoto() {
      photoVersion++;
      if(photoURL) URL.revokeObjectURL(photoURL);
      photoURL=null;
    }
    async function photo(host,k,edit) {
      resetPhoto();
      const version=photoVersion, slot=host.querySelector('.d-photo-slot');
      if(!slot)return;
      const offer=()=>{
        if(edit && k===today()) slot.innerHTML='<button class="rp-entry" data-journey="mirror">打开知肤镜</button>';
      };
      try {
        const {report,row,preview}=await reportAt(k);
        if(version!==photoVersion || !slot.isConnected)return;
        if(!report) {
          reportDates.delete(k);
          offer();
        } else {
          reportDates.add(k);
          host.querySelector('.d-empty')?.remove();
          const start=host.querySelector('[data-start]');
          if(start)start.textContent='补充记录';
          $('diary-dates').querySelectorAll('[data-day="'+k+'"] i').forEach(i=>i.classList.add('marked'));
          if(edit){
            const btn=document.createElement('button');
            btn.className='rp-preview';
            btn.dataset.journey='report';
            btn.innerHTML='<span><strong>'+(k===today()?'今日':'当日')+'知肤报告</strong>　'+escape(report.time||'')+
              '<small>'+escape(preview)+'</small><span>查看报告</span></span>';
            slot.append(btn);
          }
        }
        if(row?.blob && (edit?report:localStorage.getItem('guyu-mirror-daily-v1')==='on')) {
          const img=new Image();img.alt='当天知肤镜留影';img.className='d-photo';
          img.src=photoURL=URL.createObjectURL(row.blob);
          (slot.querySelector('.rp-preview')||slot).append(img);
          host.querySelector('.d-empty')?.remove();
        }
      } catch { if(version===photoVersion)offer(); }
    }
    function describe(host,edit) {
      const r=record(key), life=data(key), rows=uses(key), list=tagsAt(key);
      const card=(i,text,cls='',part='')=>edit ?
        '<button class="d-row '+cls+'" data-edit="'+i+'" data-period="'+part+'">'+text+'</button>' :
        '<div class="d-row '+cls+'">'+text+'</div>';
      const extras=[];
      if (life.sleepMinutes!=null) extras.push(card(2,'<span>睡眠</span><strong>'+duration(life.sleepMinutes)+'</strong>'));
      if (life.activityMinutes!=null) extras.push(card(3,'<span>活动</span><strong>'+duration(life.activityMinutes)+'</strong>'));
      const local=feelings(r,life);
      const primary=['irritated','dry','comfortable'].find(k=>local.selected.includes(k) && local.scores[k]!==0);
      const advice=window.GUYU_HEALTH.adviceFor({day:key,manual:{...manual(key),feeling:primary},health:source(key),care:{...r,feeling:primary},goalMinutes:goal()})[0];
      const regionNotes=[];
      for (const [region,row] of Object.entries(r.skinObservations?.regions||{})) {
        const regionName=window.GUYU_SKIN_SPOTS.regions[region] || ({forehead:'额头',nose:'鼻部',leftWing:'左鼻翼',rightWing:'右鼻翼',chin:'下巴'})[region];
        const cleared=Object.entries({dry:'干燥',tight:'紧绷',oil:'出油'}).filter(([k])=>row[k]===0).map(([,v])=>v);
        if(regionName && cleared.length)regionNotes.push(regionName+'无'+cleared.join('、'));
      }
      for(const mark of r.skinObservations?.marks||[]) if(['痘印','其他关注区域'].includes(mark.type)) regionNotes.push(mark.type);
      if(!list.length) list.push(...new Set(regionNotes));
      const content=rows.map(({period,label,items,names})=>card(0,'<span>'+label+'</span>'+
        items.map(p=>'<img src="'+escape(p.image)+'" alt="">').join('')+'<strong>'+escape(names)+'</strong>','d-use',period)).join('')+
        (list.length?card(1,'<span>肤感</span><div class="d-tags">'+list.map(t=>'<span>'+t+'</span>').join('')+'</div>','d-feel'):'')+
        (extras.length?'<div class="d-times">'+extras.join('')+'</div>':'')+
        (life.hrvSDNNMs!=null?'<div class="d-row"><span>心率变异性</span>'+life.hrvSDNNMs+' 毫秒</div>':'')+
        (life.note?card(3,'<span>备注</span><span data-user-copy>'+escape(life.note)+'</span>'):'');
      const any=hasData(key,false);
      host.innerHTML='<div class="d-photo-slot"></div>'+
        (any?'<div class="d-sheet">'+content+'</div><p class="d-advice">'+escape(advice.action)+'</p>':
        '<div class="d-empty"><svg width="88" height="88" viewBox="0 0 88 88" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M43 78Q40 44 65 21M44 60Q16 57 14 31Q40 30 44 60M47 49Q35 17 76 10Q75 44 47 49" /></svg><h2>这一天还没记下什么</h2></div>')+
        (edit?'<button class="diary-primary" data-start>'+(any?'补充记录':'开始记录')+'</button>':'');
      photo(host,key,edit);
    }
    function overview(reset=false,restore=null) {
      if(restore && window.GUYU_LIFESTYLE.validDate(restore,today()))key=restore;
      else if(reset)key=today();
      const dates=$('diary-dates');
      const start=shift(key,-((day(key).getDay()+6)%7));
      const canNext=shift(start,7)<=today(), canPrev=start>'1900-01-01';
      dates.innerHTML='<div class="d-date-line"><button data-calendar>'+dateLabel(key)+'</button>'+
        (key===today()?'':'<button data-day="'+today()+'">今天</button>')+
        '<button aria-label="上一周" data-week="-1" '+(!canPrev?'disabled':'')+'>'+backIcon+'</button><button aria-label="下一周" data-week="1" '+(!canNext?'disabled':'')+'>'+backIcon+'</button></div>'+
        '<div class="d-weeks">'+[...(canPrev?[-1]:[]),0,...(canNext?[1]:[])].map(w=>'<div class="d-week">'+
        [...'一二三四五六日'].map((weekday,i)=>{
          const k=shift(start,w*7+i);
          return '<button data-day="'+k+'" aria-pressed="'+(k===key)+'" aria-label="'+dateLabel(k)+'" '+(k>today()?'disabled':'')+'><span>'+weekday+'</span>'+day(k).getDate()+'<i class="'+(hasData(k)?'marked':'')+'"></i></button>';
        }).join('')+'</div>').join('')+'</div>';
      const track=dates.lastChild, center=canPrev?1:0;
      track.scrollLeft=center*track.clientWidth;
      let id;
      track.onscroll=()=>{
        clearTimeout(id);
        id=setTimeout(()=>{
          if(!track.isConnected || !track.clientWidth) return;
          const delta=Math.round(track.scrollLeft/track.clientWidth)-center;
          if(delta) week(delta);
        },150);
      };
      describe($('diary-day'),true);
    }
    function week(n) {
      const k=shift(key,n*7);
      key=k>today()?today():k<'1900-01-01'?'1900-01-01':k;
      overview();
    }
    function view(k) {key=k;navigate('growth');}
    $('page-growth').addEventListener('click',e=>{
      const btn=e.target.closest('button');
      if(!btn)return;
      const d=btn.dataset;
      if(d.day){key=d.day;overview();}
      else if(d.week) week(+d.week);
      else if('calendar' in d) calendar(overview);
      else if('start' in d) open(key,0,false);
      else if('edit' in d) open(key,+d.edit,true,d.period);
    });

    function calendar(done) {
      const dialog=document.createElement('dialog');
      dialog.className='d-calendar diary';
      dialog.setAttribute('aria-label','选择记录日期');
      dialog.innerHTML='<div class="d-picker"></div><div class="d-date-line"><button>取消</button><button>今天</button><button>确定</button></div>';
      document.body.append(dialog);
      dialog.onclose=()=>dialog.remove();
      dialog.showModal();
      const box=dialog.firstChild, d=day(key), end=day(today());
      const year=wheel(box,'年份','年',1900,end.getFullYear(),d.getFullYear(),sync);
      const month=wheel(box,'月份','月',1,12,d.getMonth()+1,sync);
      const date=wheel(box,'日期','日',1,31,d.getDate(),()=>{});
      function sync(){
        const y=year.read(), maxMonth=y===end.getFullYear()?end.getMonth()+1:12;
        if(month.limit()!==maxMonth)month.reset(maxMonth,month.read());
        const m=month.read(), maxDate=y===end.getFullYear() && m===end.getMonth()+1 ? end.getDate() : new Date(y,m,0).getDate();
        if(date.limit()!==maxDate)date.reset(maxDate,date.read());
      }
      sync();
      const [cancel,now,ok]=dialog.querySelectorAll('button');
      cancel.onclick=()=>dialog.close();
      function choose(k){dialog.close();key=k;done();}
      now.onclick=()=>choose(today());
      ok.onclick=()=>{sync();choose(dateKey(new Date(year.read(),month.read()-1,date.read(),12)));};
    }
    function loadDraft(period) {
      const life=data(key);
      if(!drafts.has(key)) drafts.set(key,{
        period:new Date().getHours()<15?'am':'pm', choices:{},
        ...feelings(record(key),life), sleepMinutes:life.sleepMinutes??480,
        activityMinutes:life.activityMinutes??0, note:life.note||''
      });
      draft=drafts.get(key);
      if(period) draft.period=period;
    }
    function open(k,i,only,period) {
      key=k;step=i;single=only;pending=true;
      loadDraft(period);
      navigate('today');
    }
    function enter(previous) {
      origin=['mirror','growth','trends'].includes(previous)?previous:'growth';
      if(!pending) {
        key=today();step=0;single=false;
        const latest=['mirror','report'].includes(previous) && record(key).mirrorCare?.at(-1);
        loadDraft(latest && periods[latest.period] ? latest.period : undefined);
      }
      pending=false;sub='';draw();
    }
    function leave(){
      document.querySelector('.d-calendar')?.close();
      resetPhoto();
      body.replaceChildren();
      readTime=null;
    }
    function currentProduct(){
      return product(draft.choices[draft.period] || record(key)[draft.period+'ProductId']) || activeProduct();
    }
    function careView(){
      const part=draft.period, p=currentProduct(), r=record(key), completed=r[part];
      const linked=r.mirrorCare?.filter(x=>x.period===part)||[];
      const state=completed?(linked.length?'已关联知肤镜护理':'已记录'):'待记录';
      return '<div class="d-segment d-period">'+Object.keys(periods).map(k=>'<button data-part="'+k+'" aria-pressed="'+(k===part)+'">'+periods[k]+'护理</button>').join('')+'</div>'+
        '<div class="d-product"><img src="'+escape(p.image)+'" alt=""><strong>'+escape(p.short)+'</strong><span>'+state+'</span>'+
        '<button data-action="products">更换产品</button></div>'+
        (completed?'<button class="d-undo" data-action="undo">撤销'+periods[part]+'护理</button>':'')+
        (r.feeling==='irritated'?'<p class="d-warning">已记录泛红刺痛，请暂停引起不适的产品</p>':'');
    }
    function pick(id) {
      if (!product(id)) return;
      draft.choices[draft.period]=id;
      sub='';draw(-1);
    }
    function feelingView() {
      const selected=draft.selected;
      const adjustable=selected.filter(rated);
      if(!adjustable.includes(draft.focus)) draft.focus=adjustable[0];
      const f=draft.focus;
      const value=draft.scores[f];
      return '<div class="d-options">'+Object.entries(labels).map(([k,label])=>
        '<button data-feel="'+k+'" aria-pressed="'+selected.includes(k)+'">'+label+'</button>').join('')+'</div>'+
        (f?'<div class="d-severity"><div>'+adjustable.map(k=>'<button data-rate="'+k+'" aria-pressed="'+(f===k)+'">'+labels[k]+'</button>').join('')+
        '<output id="d-level">'+(levels[value]??'选择程度')+'</output></div>'+
        '<input aria-label="'+labels[f]+'程度" type="range" min="0" max="4" step="1" value="'+(value??0)+'" aria-valuetext="'+(levels[value]??'未选择')+'">'+
        '<div class="d-scale">'+levels.map((l,i)=>'<button data-level="'+i+'">'+l+'</button>').join('')+'</div></div>':'')+
        (selected.includes('irritated')?'<p class="d-warning">暂停引起不适的产品，若持续或加重请咨询皮肤科医生</p>':'');
    }
    function toggleFeeling(k) {
      draft.feelingsEdited=true;
      if(draft.selected.includes(k)) {
        draft.selected=draft.selected.filter(x=>x!==k);
        delete draft.scores[k];
      } else if(k==='comfortable') {
        draft.selected=[k];draft.scores={};
      } else {
        draft.selected=draft.selected.filter(x=>x!=='comfortable').concat(k);
        if(rated(k)) draft.focus=k;
      }
      skinControls();
    }
    function skinControls(){
      const el=$('d-input');
      el.innerHTML=feelingView();
      const input=el.querySelector('input');
      if(input) input.oninput=()=>{
        const v=+input.value;
        draft.feelingsEdited=true;
        draft.scores[draft.focus]=v;
        $('d-level').textContent=levels[v];
        input.setAttribute('aria-valuetext',levels[v]);
      };
    }
    function timeView(){
      const activity=step===3, field=activity?'activityMinutes':'sleepMinutes';
      const value=draft[field];
      const el=$('d-input');
      el.innerHTML='<div class="d-picker"></div>'+
        (activity?'<div class="d-quick">'+[0,15,30,60].map(n=>'<button data-min="'+n+'">'+n+' 分钟</button>').join('')+'</div>':'')+
        '<p class="d-context">'+(source(key)[field]!=null?'健康导入 · '+duration(source(key)[field]):activity?'':'按醒来日期记录')+'</p>'+
        (activity?'<details class="d-note"><summary>备注</summary><textarea rows="2" maxlength="300" aria-label="活动备注" data-user-copy></textarea></details>':'');
      const box=el.firstChild;
      const hours=wheel(box,'小时','小时',0,24,Math.floor(value/60),sync);
      const minutes=wheel(box,'分钟','分钟',0,59,value%60,sync);
      function sync(){
        if(!el.isConnected)return;
        const limit=hours.read()===24?0:59;
        if(minutes.limit()!==limit) minutes.reset(limit,minutes.read());
        draft[field]=Math.min(1440,hours.read()*60+minutes.read());
        el.querySelectorAll('[data-min]').forEach(btn=>btn.setAttribute('aria-pressed',String(+btn.dataset.min===draft[field])));
      }
      sync();readTime=sync;
      if(activity) {
        el.querySelectorAll('[data-min]').forEach(btn=>btn.onclick=()=>{
          const n=+btn.dataset.min;
          hours.move(Math.floor(n/60)); minutes.move(n%60);sync();
        });
        const note=el.querySelector('textarea');
        note.value=draft.note;
        note.oninput=()=>{draft.note=note.value;draft.noteDirty=true;};
      }
    }
    function draw(dir=1){
      readTime=null;msg.textContent='';resetPhoto();
      const summary=step===4;
      const title=sub?'更换产品':(key===today()?steps[step]:['当天的护理','当天的肌肤感觉如何？','醒来前睡了多久？','当天活动了多久？','护理日记'][step]);
      const segments=single?[0,4]:[0,1,2,3,4];
      head.innerHTML='<button data-action="back" aria-label="返回">'+backIcon+'</button><div class="d-progress" aria-label="第 '+(single?(summary?2:1):step+1)+' 步，共 '+segments.length+' 步">'+
        segments.map(i=>'<i class="'+(i<=step?'filled':'')+'"></i>').join('')+'</div>'+
        (summary||sub?'<span></span>':'<button data-action="skip">'+(single?'取消':'跳过')+'</button>');
      body.scrollTop=0;
      body.dataset.step=sub||step;
      body.innerHTML='<div class="d-stage"><h1 id="flow-title" tabindex="-1">'+title+'</h1>'+
        (sub?'':summary?'<div class="d-stamp">'+dateLabel(key)+'</div>':'<button data-action="date" class="d-stamp">'+dateLabel(key)+'</button>')+
        '<div id="d-input"></div></div>';
      const el=$('d-input');
      if(sub){
        el.innerHTML='<button data-action="scan">扫描产品二维码</button><div class="d-products">'+products.map(p=>'<button data-pick="'+escape(p.id)+'" aria-pressed="'+(p.id===currentProduct().id)+'"><img alt="" src="'+escape(p.image)+'">'+escape(p.short)+'</button>').join('')+'</div>';
      } else if(step===0) el.innerHTML=careView();
      else if(step===1) skinControls();
      else if(step<4) timeView();
      else describe(el,false);
      next.parentElement.hidden=!!sub;
      next.textContent=summary?'完成':step===0?(record(key)[draft.period]?(draft.choices[draft.period]?'更新本次护理':'下一步'):'记录本次护理'):single?'保存修改':step===3?'完成记录':'下一步';
      $('flow-title').focus({preventScroll:true});
      if(!matchMedia('(prefers-reduced-motion: reduce)').matches) body.firstChild.animate?.([
        {opacity:0,transform:'translateX('+dir*20+'px)'},{opacity:1,transform:'translateX(0)'}
      ],{duration:240,easing:'ease-out'});
    }

    function saveCare(undo=false) {
      const p=draft.period, field=p+'ProductId', id=currentProduct().id;
      if(!undo && record(key)[p] && !draft.choices[p]) return true;
      if(!undo && !record(key)[p] && record(key).feeling==='irritated') {
        msg.textContent='请先暂停可疑产品，可跳过本步记录肤感';return false;
      }
      if(undo && !confirm('撤销本次护理及关联的知肤镜护理记录？肤感与照片将保留')) return false;
      const saved=commitState(current=>{
        const day=current.records[key]||{};
        const link=day[p] && day[field]===id ? day[p+'MirrorOwner'] : null;
        const change=undo?{[p]:false,[field]:null,[p+'MirrorOwner']:null,mirrorCare:day.mirrorCare?.filter(m=>m.period!==p)}:
          {[p]:true,[field]:id,[p+'MirrorOwner']:link,careRecordedOnce:true};
        return {...current,records:{...current.records,[key]:{...day,...change}}};
      });
      if(!saved) msg.textContent='未能保存，请检查浏览器存储空间';
      return saved;
    }
    function saveFeeling() {
      // Walking through an unchanged step must not rewrite an older self-report.
      if(!draft.feelingsEdited) return true;
      const previous=feelings(record(key),manual(key));
      if(!draft.selected.length && !previous.selected.length &&
         !Object.keys(draft.scores).length && !Object.keys(previous.scores).length) return true;
      const list=draft.selected;
      const primary=['irritated','dry','comfortable'].find(k=>list.includes(k) && draft.scores[k]!==0);
      return commitState(current=>{
        const row={...current.records[key],diaryFeelings:[...list]};
        if(primary) row.feeling=primary; else delete row.feeling;
        for(const k of ['dry','dull']){
          if(valid(draft.scores[k])) row[k]=draft.scores[k]; else delete row[k];
        }
        const lifestyle={...current.lifestyle};
        // Preserve unrelated sleep, activity and note fields on legacy records.
        if(lifestyle[key]?.feeling) {
          const old={...lifestyle[key]};
          if(primary) old.feeling=primary; else delete old.feeling;
          if(window.GUYU_LIFESTYLE.normalize(old)) lifestyle[key]=old; else delete lifestyle[key];
        }
        return {...current,lifestyle,records:{...current.records,[key]:row}};
      });
    }
    function saveTime() {
      const field=step===2?'sleepMinutes':'activityMinutes';
      const editNote=step===3 && draft.noteDirty;
      const value=draft[field], changed=data(key)[field]!==value;
      if(!editNote && !changed) return true;
      return commitState(current=>{
        const row={...current.lifestyle?.[key],source:'manual',updatedAt:new Date().toISOString()};
        if(changed){
          row[field]=value;
          row.overrides={...row.overrides,[field]:imported(key)[field]!=null};
        }
        if(editNote) {
          if(draft.note.trim())row.note=draft.note.trim(); else delete row.note;
        }
        return {...current,lifestyle:{...current.lifestyle,[key]:row}};
      });
    }
    function advance(skip) {
      if(performance.now()<lock)return;
      lock=performance.now()+275;
      readTime?.();
      if(step===4 || (skip && single)) {
        drafts.clear();
        navigate('growth');return;
      }
      if(!skip){
        const ok=step===0?saveCare():step===1?saveFeeling():saveTime();
        if(!ok){ if(!msg.textContent)msg.textContent='未能保存，请检查浏览器存储空间';return; }
        if(step===0) delete draft.choices[draft.period];
        if(step===1) draft.feelingsEdited=false;
        if(step===3) draft.noteDirty=false;
        refresh();
      }
      if(single) draft.editStep=step;
      step=single?4:step+1;
      draw();
    }
    function back(){
      readTime?.();
      if(sub)sub='';
      else if(single && step===4) step=draft.editStep;
      else if(single || !step){navigate(origin);return;}
      else step--;
      draw(-1);
    }
    $('page-today').addEventListener('click',event=>{
      const btn=event.target.closest('button');
      if(!btn)return;
      const d=btn.dataset;
      if(btn===next)advance(false);
      else if(d.action==='skip')advance(true);
      else if(d.action==='back')back();
      else if(d.action==='date'){readTime?.(); calendar(()=>{loadDraft();draw();});}
      else if(d.action==='products'){sub='products';draw();}
      else if(d.action==='scan')scan();
      else if(d.action==='undo'){
        if(saveCare(true)){delete draft.choices[draft.period];refresh();draw();}
      }
      else if(d.pick)pick(d.pick);
      else if(d.part){draft.period=d.part;draw();}
      else if(d.feel)toggleFeeling(d.feel);
      else if(d.rate){draft.focus=d.rate;skinControls();}
      else if(d.level!=null){draft.feelingsEdited=true;draft.scores[draft.focus]=+d.level;skinControls();}
    });
    function charts(){
      const n=range(), days=inclusive(1-n,0).map(i=>shift(today(),i));
      const used=days.filter(k=>uses(k).length).length;
      const count=days.filter(k=>Object.keys(manual(k)).length).length;
      const bars=(label,fn,caption,scale=0)=>{
        const series=days.map(fn), values=series.filter(Number.isFinite);
        if(!values.length)return '';
        const max=Math.max(1,scale,...values);
        return '<div class="d-series"><div><span>'+label+'</span><strong>'+caption(values)+'</strong></div>'+
          '<div class="d-bars" role="img" aria-label="'+label+'，记录 '+values.length+' 天">'+series.map((v,i)=>
          '<div title="'+days[i]+' '+(v??'')+'">'+(v==null?'':'<i style="height:'+v/max*100+'%"></i>')+'</div>').join('')+'</div>'+
          '<div class="d-axis"><span>'+days[0].slice(5)+'</span><span>记录 '+values.length+' 天</span><span>'+days.at(-1).slice(5)+'</span></div></div>';
      };
      const total=a=>a.reduce((x,y)=>x+y,0);
      const cards=[
        bars('平均睡眠',k=>data(k).sleepMinutes,a=>duration(Math.round(total(a)/a.length))),
        bars('活动合计',k=>data(k).activityMinutes,a=>duration(total(a))),
        ...['dry','dull'].map(field=>bars(labels[field]+'自评',k=>valid(record(k)[field])?record(k)[field]:undefined,a=>'最近 · '+levels[a.at(-1)],4))
      ];
      const frequencies=Object.keys(labels).map(f=>{
        const daysWith=days.filter(k=>{
          const {selected,scores}=feelings(record(k),manual(k));
          return selected.includes(f) && scores[f]!==0;
        }).length;
        return daysWith?'<span>'+labels[f]+' '+daysWith+' 天</span>':'';
      }).join('');
      $('diary-charts').innerHTML='<p>护理 '+used+' / '+n+' 天　生活记录 '+count+' 天</p>'+
        (frequencies?'<div class="d-tags">'+frequencies+'</div>':'')+cards.join('')+
        (cards.some(Boolean)?'<p>空白日期不计入统计，手动修订优先于导入值</p>':'');
    }
    window.addEventListener('storage',e=>{
      if(e.key==='guyu-mirror-daily-v1' || e.key===null){
        resetPhoto();
        document.querySelectorAll('.d-photo').forEach(img=>img.remove());
        if($('page-growth').classList.contains('active'))overview();
      }
    });
    function redraw(){
      charts();
      if($('page-growth').classList.contains('active'))overview();
      if(!$('page-today').classList.contains('active')) drafts.clear();
    }
    return {date:()=>key,open,enter,leave,resetPhoto,overview,view,pick,uses,hasData,refresh:redraw};
  }
  window.GUYU_DIARY={create,tags};
})();
