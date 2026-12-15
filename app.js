(() => {
  'use strict';

  const STORE = 'guyu-growth-map-v1';
  const CATALOG = window.GUYU_CATALOG || { checkedAt: '未加载', directory: '', products: [] };
  const products = CATALOG.products;
  const $ = (id) => document.getElementById(id);
  const pad = (n) => String(n).padStart(2, '0');
  const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const dayAt = (offset) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + offset); return d; };
  const today = () => dateKey(new Date());
  const dateLabel = (d) => `${d.getMonth() + 1}月${d.getDate()}日`;
  const observation = window.GUYU_CARE_OBSERVATION;
  let state = { records: {} };
  let mirrorStream = null;
  let scanStream = null;
  let scanTimer = null;
  let arSession = null;
  let arLoadController = null;
  let arModule = null;
  const inWeChat = /MicroMessenger/i.test(navigator.userAgent);
  const mobileMirror = inWeChat || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  // Start hands only after the face session is ready, unless paused in this tab.
  let warmTimer, warmJob, preferHands = true;
  function prepareMirror(retry = '') {
    const controller = new AbortController();
    const { signal } = controller;
    const latest = new Map();
    const job = {controller, latest, notify:null};
    function update(info) {
      if (signal.aborted) return;
      if (info.phase !== 'unpack' || !latest.has(info.label)) latest.set(info.label, info);
      job.notify?.(info);
    }
    const suffix = retry ? '&retry=' + encodeURIComponent(retry) : '';
    // Start the binaries in parallel with the analysis and rendering modules.
    job.assets = import('./ar-loader.mjs?v=20261215-wx1' + suffix).then(loader =>
      loader.prepareFaceAssets({signal, onLoad:update, retry}));
    job.module = arModule ? Promise.resolve(arModule) : import('./ar-mirror.mjs?v=20261215-wx1' + suffix);
    job.ready = Promise.all([job.module, job.assets]);
    job.ready.then(() => {
      if (warmJob === job) {
        // Release unpacked arrays if the user stays on the drawing.
        warmTimer = setTimeout(cancelWarmup, 30000);
      }
    }, () => {
      if (warmJob === job) cancelWarmup();
    });
    return job;
  }
  function cancelWarmup() {
    clearTimeout(warmTimer);
    warmJob?.controller.abort();
    warmJob = null;
  }
  function scheduleMirrorWarmup() {
    if (!mobileMirror || !window.isSecureContext || !navigator.mediaDevices?.getUserMedia ||
        navigator.connection?.saveData || /2g/.test(navigator.connection?.effectiveType || '') ||
        /NetType\/(?:2G|3G)/i.test(navigator.userAgent)) return;
    clearTimeout(warmTimer);
    warmTimer = setTimeout(() => {
      if (activeTab === 'mirror' && !document.hidden && !warmJob && !arLoadController && !mirrorStream) {
        warmJob = prepareMirror();
      }
    }, 350);
  }

  let cameraRun = 0;
  let selectedStep = 0;
  let activeTab = 'welcome';
  let previousFocus = null;
  let routeReady = false;
  let catalogFamily = 'all';
  const stage = $('camera-stage');
  const handToggle = $('camera-hand');
  const overlay = document.createElement('canvas');
  overlay.className = 'ar-overlay'; overlay.setAttribute('aria-hidden', 'true'); stage.append(overlay);
  const skin = new window.GUYU_SKIN.SkinExperience({
    panel: document.querySelector('.mirror-panel'), stage,
    onStep: (step) => { selectedStep = step; renderStep(); }
  });
  const spots = window.GUYU_SKIN_SPOTS.create({
    screen: $('page-mirror'),
    getDays: () => recentDays(7).reverse().map(day => ({ key: dateKey(day), label: dateLabel(day) })),
    readDay: record,
    writeFeeling: updateSkinSpot,
    productName: id => productById(id)?.short
  });
  document.querySelector('.camera-top').insertAdjacentHTML('afterend','<div class="ar-loading" id="ar-loading" hidden><div><span id="ar-load-label" role="status">准备面部识别</span><button type="button" id="ar-retry" hidden>重试识别</button></div><progress id="ar-load-progress" max="1" aria-label="识别资源下载进度"></progress></div>');
  $('ar-retry').addEventListener('click', () => {
    if (!mirrorStream) { toggleMirror(); return; }
    if (arSession?.retryFace && stage.classList.contains('ar-ready')) {
      $('ar-retry').hidden = true;
      void arSession.retryFace();
      return;
    }
    arSession?.stop(); arSession = null; arLoadController?.abort();
    stage.classList.remove('ar-ready'); spots.moveMarkers({});
    startTracking(++cameraRun, String(Date.now()));
  });
  $('page-products').insertAdjacentHTML('afterbegin', '<div class="journey-bar"><button type="button" data-journey="welcome">← 首页</button><span class="journey-progress">01 <i></i> 02 <i></i> 03</span></div>');
  $('page-mirror').insertAdjacentHTML('afterbegin', '<div class="journey-bar"><button type="button" data-journey="products">← 产品</button><span class="journey-progress">第 2 步 / 共 3 步</span><button type="button" data-journey="today">去记录 →</button></div>');
  $('page-mirror').querySelector('.mirror-layout').insertAdjacentHTML('afterend', '<div class="journey-actions"><button type="button" class="primary-btn" data-journey="today">下一步，记录感受 ↗</button><button type="button" class="journey-link" data-journey="products">更换产品</button></div>');
  $('page-products').querySelector('h1').textContent = '今天，用哪一款？';
  $('page-products').querySelector('.page-heading p').innerHTML = '选择手边的产品，一起看看它如何起作用。<span class="catalog-size">已收录 <strong id="catalog-total">16</strong> 款谷雨产品</span>';

  // Dedicated task screens keep camera and conversation separate from the journal
  $('page-mirror').insertAdjacentHTML('afterbegin', '<div class="focus-header"><button type="button" class="round-button" data-focus-back aria-label="返回">‹</button><h1 id="ar-screen-title">知肤镜</h1></div>');
  $('page-mirror').querySelector('.focus-header').insertAdjacentHTML('beforeend','<button type="button" id="album-open">历史对比</button>');
  const arDrawer = document.createElement('div'); arDrawer.id = 'ar-drawer'; arDrawer.className = 'ar-drawer'; arDrawer.hidden = true;
  arDrawer.innerHTML = '<div class="ar-sheet" role="dialog" aria-modal="true" aria-label="配方原理" tabindex="-1"><div class="spot-principle-product"><p>当前产品 · <strong class="journey-product"></strong></p><button type="button" data-journey="products">换产品</button></div><button type="button" class="round-button ar-sheet-close" id="ar-close-principle" aria-label="关闭原理讲解">×</button></div>';
  $('page-mirror').append(arDrawer); arDrawer.firstElementChild.append(document.querySelector('.mirror-panel'));
  const labDetails = document.createElement('details'); labDetails.className = 'ar-source-details'; labDetails.innerHTML = '<summary>查看更多品牌资料</summary>';
  arDrawer.firstElementChild.append(labDetails); labDetails.append($('lab-section'));
  $('page-mirror').insertAdjacentHTML('beforeend', '<div class="ar-task-actions"><button type="button" class="secondary-btn" id="ar-open-principle">看配方原理</button><button type="button" id="mirror-primary" class="primary-btn" data-journey="today">记护理产品 <span>→</span></button></div>');
  let formulaPreview=null;
  function closePrinciple(restore = true) {
    arDrawer.hidden=true;skin.pause();
    if(formulaPreview){
      formulaPreview=null;selectedStep=0;renderStep();renderLab();
    }
    if(restore)$('ar-open-principle').focus();
  }
  function openPrinciple() { arDrawer.hidden = false; arDrawer.querySelector('.ar-sheet').focus(); }
  $('ar-open-principle').addEventListener('click', openPrinciple);
  $('mirror-to-growth')?.addEventListener('click',()=>showTab('trends'));
  $('ar-close-principle').addEventListener('click', () => closePrinciple());
  arDrawer.addEventListener('click', event => { if (event.target === arDrawer) closePrinciple(); });
  document.addEventListener('keydown', event => {
    if (arDrawer.hidden) return;
    if (event.key === 'Escape') { event.preventDefault(); closePrinciple(); }
    if (event.key === 'Tab') {
      const nodes = [...arDrawer.querySelectorAll('button,a,summary,[tabindex="0"]')].filter(node => node.getClientRects().length);
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === arDrawer.firstElementChild)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  });

  // The drag gesture has an ordinary button alternative for touch and keyboard access.
  const slideTrack = $('slide-entry');
  const slideThumb = $('slide-thumb');
  let slideDrag = null;
  let suppressSlideClick = false;
  const cover = $('page-welcome');
  let entering = false;
  const coverDate = $('cover-date');
  function updateCoverDate() {
    const now = new Date();
    coverDate.dateTime = dateKey(now);
    coverDate.textContent = (now.getMonth()+1) + '月' + now.getDate() + '日';
  }
  updateCoverDate();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && activeTab === 'welcome') updateCoverDate();
  });
  cover.querySelector('.cover-tap').addEventListener('click', enterCare);

  function progress(value) {
    cover.style.setProperty('--cover-progress', value);
  }
  function enterCare() {
    if (entering) return;
    entering = true;
    progress(1);
    slideTrack.style.setProperty('--slide-x', Math.max(0,slideTrack.clientWidth-slideThumb.offsetWidth-12)+'px');
    setTimeout(() => {
      if (activeTab === 'welcome' && entering) showTab('products');
      entering = false;
    }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220);
  }
  function resetSlide() {
    updateCoverDate();
    entering = false;
    progress(0);
    cover.classList.remove('cover-drag');
    slideDrag = null;
    slideTrack.classList.remove('is-dragging');
    slideTrack.style.setProperty('--slide-x', '0px');
  }
  slideThumb.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    if (entering || slideDrag || !event.isPrimary) return;
    cover.classList.add('cover-drag');
    suppressSlideClick = false;
    slideDrag = { pointer: event.pointerId, start: event.clientX, moved: false, progress: 0 };
    slideThumb.setPointerCapture(event.pointerId);
    slideTrack.classList.add('is-dragging');
  });
  slideThumb.addEventListener('pointermove', (event) => {
    if (!slideDrag || slideDrag.pointer !== event.pointerId) return;
    const distance = event.clientX - slideDrag.start;
    if (Math.abs(distance) > 6) slideDrag.moved = true;
    const travel = Math.max(1, slideTrack.clientWidth - slideThumb.offsetWidth - 12);
    const offset = Math.max(0, Math.min(travel, distance));
    slideDrag.progress = offset / travel;
    progress(slideDrag.progress);
    slideTrack.style.setProperty('--slide-x', `${offset}px`);
  });
  slideThumb.addEventListener('pointerup', (event) => {
    if (!slideDrag || slideDrag.pointer !== event.pointerId) return;
    const complete = slideDrag.progress >= .85;
    suppressSlideClick = slideDrag.moved;
    slideDrag = null;
    slideTrack.classList.remove('is-dragging');
    cover.classList.remove('cover-drag');
    if (!complete) resetSlide();
    if (slideThumb.hasPointerCapture(event.pointerId)) slideThumb.releasePointerCapture(event.pointerId);
    if (complete) enterCare();
  });
  const cancelSlide = () => { if (slideDrag) { suppressSlideClick = true; resetSlide(); } };
  slideThumb.addEventListener('pointercancel', cancelSlide);
  slideThumb.addEventListener('lostpointercapture', cancelSlide);
  slideThumb.addEventListener('click', (event) => {
    if (event.detail === 0 || !suppressSlideClick) { enterCare(); }
    suppressSlideClick = false;
  });

  function savedState() {
    try {
      const stored = JSON.parse(localStorage.getItem(STORE));
      if (stored?.records && typeof stored.records === 'object' && !Array.isArray(stored.records)) return stored;
    } catch (_) { /* Local records are optional when browser storage is unavailable. */ }
    return null;
  }

  function withObservationStart(current) {
    const start = observation.startDate(current.observationStart, current.records, today());
    return start && start !== current.observationStart ? { ...current, observationStart: start } : current;
  }

  state = savedState() || state;
  if (withObservationStart(state) !== state) commitState(current => current, true);

  function commitState(update, keepInMemory = false) {
    const next = withObservationStart(update(withObservationStart(savedState() || state)));
    try {
      localStorage.setItem(STORE, JSON.stringify(next));
      state = next;
      return true;
    } catch (_) {
      if (keepInMemory) state = next;
      return false;
    }
  }

  const lifestyle = window.GUYU_LIFESTYLE.create({
    readAll: () => state.lifestyle && typeof state.lifestyle === 'object' && !Array.isArray(state.lifestyle) ? state.lifestyle : {},
    writeAll: entries => commitState(current => ({ ...current, lifestyle: entries })),
    today, navigate: key => diary.open(key, 2, false), refresh: () => render()
  });
  const health = window.GUYU_HEALTH.create({
    read: () => state.healthImport && typeof state.healthImport === 'object' ? state.healthImport : {},
    write: healthImport => commitState(current => ({ ...current, healthImport })),
    manual: () => state.lifestyle || {}, care: () => state.records, today, refresh: () => render()
  });
  const careSources = {
    root: $('page-trends'),
    snapshot: () => ({ anchor: state.observationStart, records: state.records, today: today() }),
    productName: id => productById(id)?.short,
    skinFeelings: (key, day) => {
      const values = window.GUYU_DIARY.tags(day, lifestyle.getEntry(key));
      const { regions, feelings } = window.GUYU_SKIN_SPOTS;
      for (const [region, label] of Object.entries(regions)) {
        const feeling = day.skinSpots?.[region];
        if (Object.hasOwn(feelings, feeling)) values.push(label + ' · ' + feelings[feeling]);
      }
      const parts={...regions,forehead:'额头',nose:'鼻部',leftWing:'左鼻翼',rightWing:'右鼻翼',chin:'下巴'};
      for(const [key,row] of Object.entries(day.skinObservations?.regions||{})){
        for(const [field,label] of [['dry','干燥'],['tight','紧绷'],['oil','出油感']]){
          if([0,1,2].includes(row[field]))values.push(parts[key]+' · '+label+' '+['无','轻微','明显'][row[field]]);
        }
      }
      for(const item of day.skinObservations?.marks||[])values.push(parts[item.region]+' · '+item.type);
      return values;
    },
    sleep: key => {
      const manual = lifestyle.getEntry(key)?.sleepMinutes;
      const imported = health.sleepAt(key);
      return [['手动记录', manual], ['健康导入', imported]].flatMap(([source, value]) => {
        if (value === undefined) return [];
        const minutes = Math.round(value);
        const remainder = minutes % 60;
        return [source + ' · ' + Math.floor(minutes / 60) + ' 小时' + (remainder ? ' ' + remainder + ' 分钟' : '')];
      });
    }
  };
  const careObservation = observation.create(careSources);
  let latest=null, reportPage, reportRun=0;
  const reports=()=>import('./skin-report.mjs?v=20261214-report1');
  const action=$('mirror-primary');
  const shortcut=document.createElement('button');
  shortcut.type='button';shortcut.hidden=true;shortcut.id='mirror-log';
  shortcut.dataset.journey='today';shortcut.textContent='记护理';
  $('album-open').before(shortcut);
  function mirrorPhase(phase) {
    const busy=phase==='scanning', done=phase==='done';
    action.disabled=busy;
    action.textContent=busy?'分析中…':done?'查看知肤报告':'记护理产品';
    action.dataset.journey=done?'report':'today';
    shortcut.hidden=!done;
  }
  function clearCapture(date) {
    if(!date||latest?.date===date)latest=null;
  }
  const journal = {
    phase:mirrorPhase,
    snapshot:row=>{latest=row;},
    isLatest:row=>latest===row,
    screen:$('page-mirror'),today,days:()=>recentDays(7).reverse().map(dateKey),
    read:record,records:()=>state.records,
    products,selected:()=>activeProduct().id,
    openFormula(id,use){
      const product=productById(id);
      if(!product)return;
      skin.stop();selectedStep=0;
      formulaPreview={...product,use};renderStep();renderLab();
      openPrinciple();
    },
    saveCare(entry){
      const {date,period,productId,id}=entry;
      if(date!==today()||!productById(productId)||record(date).feeling==='irritated')return false;
      const saved=commitState(current=>{
        const day=current.records[date]||{},field=period+'ProductId';
        entry.first=!current.observationStart;
        entry.hadCare=!!day.careRecordedOnce;
        const link=day[period]?{}:{[period]:true,[field]:productId,[period+'MirrorOwner']:id};
        return {...current,records:{...current.records,[date]:{...day,...link,careRecordedOnce:true,
          mirrorCare:[...(day.mirrorCare||[]),entry]}}};
      });
      if(saved)render();
      return saved;
    },
    undoCare({date,period,id,productId,first,hadCare}){
      const saved=commitState(current=>{
        const day=current.records[date]||{};
        const owner=period+'MirrorOwner',field=period+'ProductId';
        if(!day.mirrorCare?.some(item=>item.id===id))return current;
        const mirrorCare=(day.mirrorCare||[]).filter(item=>item.id!==id);
        const next={...day,mirrorCare};
        if(day[owner]===id&&day[field]===productId){
          const other=mirrorCare.find(item=>item.period===period);
          next[period]=!!other;next[field]=other?.productId||null;
          next[owner]=other?.id||null;
        }
        if(!next.am&&!next.pm&&!hadCare)next.careRecordedOnce=false;
        const records={...current.records,[date]:next};
        const restore=first&&current.observationStart===date&&!Object.values(records).some(hasUse);
        return {...current,records,observationStart:restore?undefined:current.observationStart};
      });
      if(saved)render();
      return saved;
    },
    write(date,fn) {
      const saved=updateRecord(date,day=>({...day,skinObservations:fn(day.skinObservations||{})}));
      if(saved)spots.refresh();
      return saved;
    },
    describe(date) {
      const day=record(date);
      const uses=['am','pm'].filter(period=>day[period]).map(period=>
        (period==='am'?'晨间 · ':'夜间 · ')+(careSources.productName(day[period+'ProductId'])||'已护理'));
      for(const step of day.mirrorCare||[])uses.push(step.location+' · '+careSources.productName(step.productId));
      const notes=careSources.skinFeelings(date,day);
      const sleep=careSources.sleep(date);
      return [uses.join(' / ')||'未记录护理',notes.length?'自评 · '+notes.join(' / '):'未记录肤感',
        sleep.length?'睡眠 · '+sleep.join(' / '):'未记录睡眠'];
    }
  };
  $('album-open').addEventListener('click',async()=>{
    try {
      const {openAlbum}=await import('./skin-album.mjs?v=20261214-report1');
      if(activeTab==='mirror'&&!journal.screen.querySelector('dialog[open]'))openAlbum({
        ...journal,onConsent:value=>{if(!value)clearCapture();journal.onConsent?.(value);},
        onDelete:date=>{clearCapture(date);journal.onDelete?.(date);}
      });
    }catch{$('camera-message').textContent='暂时无法打开留影，请重试';}
  });
  const diary = window.GUYU_DIARY.create({
    today, dateKey, record, products, activeProduct, commitState,
    manual: key => lifestyle.getEntry(key) || {},
    imported: key => window.GUYU_HEALTH.normalizeRecord(state.healthImport?.records?.[key]) || {},
    goal: () => state.healthImport?.goalMinutes, range: lifestyle.getRange,
    navigate: showTab, refresh: render, scan: openScanner,
    reportAt:date=>reports().then(m=>m.lookup(date,latest))
  });
  const assistant = window.GUYU_ASSISTANT.create({
    product: () => activeProduct(),
    feelings: () => {
      const keys = Array.from({ length: 7 }, (_, i) => dateKey(dayAt(-i)));
      return keys.flatMap(date => {
        const care = record(date), life = state.lifestyle?.[date] || {};
        const feeling = care.feeling || life.feeling;
        const row = { date };
        if (['comfortable', 'dry', 'irritated'].includes(feeling)) row.feeling = feeling;
        for (const key of ['dry', 'dull']) if (Number.isInteger(care[key]) && care[key] >= 0 && care[key] <= 4) row[key] = care[key];
        return Object.keys(row).length > 1 ? [row] : [];
      });
    }, navigate: tab => showTab(tab)
  });
  $('report-back').onclick=()=>{
    if(history.state?.guyuBack)history.back();else showTab('growth');
  };
  async function openReport(date) {
    const id=++reportRun, host=$('report-content');
    host.textContent='正在读取本机报告';
    $('report-title').textContent=date===today()?'今日知肤报告':'当日知肤报告';
    try {
      const module=await reports();
      if(id!==reportRun)return;
      reportPage=module.mount({
        host,date,today,latest,clearCapture,assistant,record,diary,productById,
        manual:lifestyle.getEntry,imported:k=>window.GUYU_HEALTH.normalizeRecord(state.healthImport?.records?.[k]),
        goal:state.healthImport?.goalMinutes, navigate:showTab
      });
    } catch {if(id===reportRun) host.textContent='暂时无法打开报告，请返回后重试';}
  }
  function productById(id) { return products.find((product) => product.id === id); }
  function activeProduct() { return productById(state.selectedProductId) || productById('cream-pro') || products[0]; }
  function makeChip(value) { const chip = document.createElement('span'); chip.textContent = value; return chip; }
  function record(key = today()) { return state.records[key] || {}; }
  function updateRecord(key, update, keepInMemory = false) {
    return commitState(current => ({
      ...current, records: { ...current.records, [key]: update(current.records[key] || {}) }
    }), keepInMemory);
  }
  function updateSkinSpot(key, side, feeling) {
    const { regions, feelings } = window.GUYU_SKIN_SPOTS;
    if (!Object.hasOwn(regions, side) || !Object.hasOwn(feelings, feeling) ||
        !recentDays(7).some(day => dateKey(day) === key)) return false;
    return updateRecord(key, day => ({ ...day, skinSpots: { ...day.skinSpots, [side]: feeling } }));
  }

  function selectProduct(id, goToToday = true) {
    if (!productById(id)) return;
    skin.stop(); selectedStep = 0;
    commitState(current => ({ ...current, selectedProductId: id }), true);
    render(); renderStep(); renderCatalog();
    if (goToToday) showTab('mirror');
  }

  function renderTodayProduct() {
    const product = activeProduct(); if (!product) return;
    if (activeTab !== 'welcome') assistant.render();
    document.querySelectorAll('.journey-product').forEach((element) => { element.textContent = product.short; });
  }

  function renderLab() {
    const product = formulaPreview||activeProduct(); if (!product) return;
    for (const [id, label] of [['lab-origin', '所属系列'], ['lab-active', '公开核心成分'], ['lab-formula', '产品特点'], ['lab-goal', '官网功效']]) {
      $(id).previousElementSibling.textContent = label;
    }
    $('lab-product-name').textContent = `当前产品：${product.short}`;
    $('lab-origin').textContent = product.family;
    $('lab-active').textContent = product.ingredients.slice(0, 2).join(' · ');
    $('lab-formula').textContent = product.feature;
    $('lab-goal').textContent = product.effects.slice(0, 2).join(' + ');
    $('lab-evidence-title').textContent = `${product.short}为什么这样设计？`;
    $('lab-evidence-copy').textContent = window.GUYU_SKIN.profile(product).pending ? '本次读取的详情与目录名称不一致，此处仅保留历史产品资料；专属成分机制待复核。请以包装与品牌最新说明为准。' : `${product.mechanism} ${product.evidence}`;
    $('lab-evidence-tags').replaceChildren(...[product.sourceType, ...product.effects.slice(0, 2), '实际效果因人而异'].map(makeChip));
    $('lab-evidence-source').href = product.source;
    $('lab-evidence-source').textContent = `阅读${product.sourceType} ↗`;
  }

  // Avoid building hidden product cards or queuing their photos on first paint.
  let catalogPending = false;
  function renderCatalog() {
    if (activeTab === 'welcome') { catalogPending = true; return; }
    catalogPending = false;
    $('catalog-total').textContent = String(products.length);
    $('catalog-date').textContent = CATALOG.checkedAt;
    const query = $('catalog-search').value.trim().toLocaleLowerCase('zh-CN');
    const filtered = products.filter((product) => (catalogFamily === 'all' || product.family === catalogFamily) &&
      (!query || [product.name, product.short, product.family, product.type, product.feature, ...product.ingredients, ...product.effects].join(' ').toLocaleLowerCase('zh-CN').includes(query)));
    $('catalog-count').textContent = `共 ${filtered.length} 款产品`;
    const grid = $('catalog-grid'); grid.replaceChildren();
    if (!filtered.length) {
      const empty = document.createElement('div'); empty.className = 'catalog-empty';
      empty.textContent = '没有找到匹配的产品。试试产品昵称、成分或功效。'; grid.append(empty); return;
    }
    for (const product of filtered) {
      const card = document.createElement('article'); card.className = `catalog-card${state.selectedProductId === product.id ? ' selected' : ''}`;
      const figure = document.createElement('figure'); figure.className = 'catalog-photo';
      const photo = document.createElement('img'); photo.alt = `${product.short}产品外观`;
      photo.loading = 'lazy'; photo.decoding = 'async'; photo.src = product.image;
      const credit = document.createElement('figcaption');
      const imageSource = document.createElement('a'); imageSource.href = product.imageSource;
      imageSource.target = '_blank'; imageSource.rel = 'noopener'; imageSource.textContent = '图片来自谷雨官网 ↗';
      credit.append(imageSource); figure.append(photo, credit);
      const top = document.createElement('div'); top.className = 'catalog-card-top';
      const family = document.createElement('span'); family.className = 'catalog-family'; family.textContent = product.family;
      const kind = document.createElement('span'); kind.className = 'catalog-kind'; kind.textContent = product.type; top.append(family, kind);
      const title = document.createElement('h3'); title.textContent = product.short;
      const fullName = document.createElement('small'); fullName.textContent = product.name; title.append(fullName);
      const feature = document.createElement('p'); feature.className = 'catalog-benefit'; feature.textContent = product.effects.slice(0, 2).join(' · ');
      const ingredientWrap = document.createElement('div'); ingredientWrap.className = 'catalog-chips'; ingredientWrap.replaceChildren(...product.ingredients.map(makeChip));
      const ingredientLabel = document.createElement('div'); ingredientLabel.className = 'catalog-label'; ingredientLabel.textContent = '官网公开核心成分';
      const effectWrap = document.createElement('div'); effectWrap.className = 'catalog-chips effects'; effectWrap.replaceChildren(...product.effects.map(makeChip));
      const effectLabel = document.createElement('div'); effectLabel.className = 'catalog-label'; effectLabel.textContent = '官网公开功效';
      const ingredients = document.createElement('div'); ingredients.className = 'catalog-info'; ingredients.append(ingredientLabel, ingredientWrap);
      const effects = document.createElement('div'); effects.className = 'catalog-info'; effects.append(effectLabel, effectWrap);
      const details = document.createElement('details'); details.className = 'catalog-details';
      const summary = document.createElement('summary'); summary.textContent = '成分与功效';
      const detailBody = document.createElement('div'); detailBody.className = 'catalog-detail-body';
      if (window.GUYU_SKIN.profile(product).pending) {
        const notice = document.createElement('p'); notice.className = 'source-pending'; notice.textContent = '资料待复核：本次详情名称与目录不一致。以下为历史快照，专属机制暂不展示。'; detailBody.append(notice);
      }
      detailBody.append(ingredients, effects);
      for (const [label, value] of [['产品特点', product.feature], ['使用方式', product.use], ['作用解释', product.mechanism], ['公开依据', product.evidence]]) {
        const line = document.createElement('p'); const strong = document.createElement('strong'); strong.textContent = `${label}：`;
        line.append(strong, document.createTextNode(value)); detailBody.append(line);
      }
      const source = document.createElement('a'); source.href = product.source; source.target = '_blank'; source.rel = 'noopener'; source.textContent = `查看${product.sourceType} ↗`; detailBody.append(source);
      details.append(summary, detailBody);
      const actions = document.createElement('div'); actions.className = 'catalog-card-actions';
      const select = document.createElement('button'); select.className = 'catalog-select'; select.type = 'button'; select.dataset.selectProduct = product.id;
      select.textContent = '用这一款 ↗';
      select.setAttribute('aria-label', `选择${product.short}，进入 AR 护理`);
      const ask=document.createElement('button');
      ask.type='button';ask.className='ai-change';ask.textContent='问问这一款';
      ask.dataset.askProduct=product.id;
      ask.style.cssText='min-height:44px;font-size:13px;color:#315c48;white-space:nowrap';
      ask.onclick=()=>{selectProduct(product.id,false);showTab('assistant');};
      actions.style.flexWrap='wrap';
      actions.append(select,ask); card.append(figure, top, title, feature, details, actions); grid.append(card);
    }
  }

  function showTab(tab, scrollId, fromHistory = false) {
    if (!$(`page-${tab}`)) return;
    const previous = activeTab;
    const reportDate=fromHistory && history.state?.reportDate || (previous==='growth'?diary.date():today());
    if(previous==='report'){reportRun++;reportPage?.();reportPage=null;}
    if(previous==='growth' && !fromHistory)history.replaceState({...history.state,diaryDate:diary.date()},'');
    if (previous === 'today' && tab !== 'today') { diary.leave(); if (!$('scan-modal').hidden) closeScanner(); }
    if (previous==='growth' && tab!=='growth') {
      diary.resetPhoto();
      $('diary-day').replaceChildren();
      document.querySelector('.d-calendar')?.close();
    }
    activeTab = tab;
    if (tab === 'products' && catalogPending) renderCatalog();
    document.body.classList.toggle('is-focus', ['mirror', 'assistant','today','report'].includes(tab));
    document.body.dataset.screen = tab;
    if (tab !== 'mirror') { closePrinciple(false); spots.close(); }
    else spots.refresh();
    if (tab !== 'assistant') assistant.leave(); else assistant.render();
    if (tab === 'trends') careObservation.render(); else careObservation.close();
    if (routeReady && !fromHistory && previous !== tab) {
      if(previous==='today') history.replaceState({guyuTab:tab},'','#'+tab);
      else history.pushState({ guyuTab: tab, guyuBack: previous, ...(tab==='report'?{reportDate}:{}) }, '', '#' + tab);
    }

    document.body.classList.toggle('is-welcome', tab === 'welcome');
    document.querySelectorAll('.page').forEach((el) => el.classList.toggle('active', el.id === `page-${tab}`));
    if(tab==='report')void openReport(reportDate);
    if(tab==='growth')diary.overview(!['today','trends','report'].includes(previous),fromHistory?history.state?.diaryDate:null);
    if (tab === 'today') diary.enter(previous);
    const navTab = tab === 'trends' ? 'growth' : ['mirror', 'today'].includes(tab) ? 'products' : tab;
    document.querySelectorAll('.mobile-nav [data-tab], .ai-dock-button[data-tab], .nav-item[data-tab]').forEach((el) => {
      const current = el.dataset.tab === navTab;
      el.classList.toggle('active', current);
      if (current) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current');
    });
    if (tab === 'welcome') resetSlide();
    if (tab !== 'mirror') { stopMirror(); skin.stop(); }
    else if (scrollId !== 'lab-section') scheduleMirrorWarmup();
    window.scrollTo({ top: 0, behavior: 'instant' });
    const heading = $(`page-${tab}`).querySelector('h1, h2');
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
    if (tab === 'mirror' && scrollId === 'lab-section') { openPrinciple(); labDetails.open = true; }
    if (scrollId) setTimeout(() => $(scrollId)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
  }

  function recentDays(count) { return Array.from({ length: count }, (_, i) => dayAt(i - count + 1)); }
  function hasUse(r) { return !!(r?.am || r?.pm); }
  function renderGrowth() {
    careObservation.render();

    const recent = recentDays(lifestyle.getRange()).reverse().map(d => ({ d, r: record(dateKey(d)) }))
      .filter(({d}) => diary.hasData(dateKey(d)));
    const timeline = $('timeline-list'); timeline.replaceChildren();
    if (!recent.length) {
      const empty = document.createElement('div'); empty.className = 'empty-timeline'; empty.textContent = '还没有记录。完成一次今日护理，或保存一次肤感，这里就会长出第一条时间线。'; timeline.append(empty);
    } else recent.forEach(({ d, r }) => {
      const row = document.createElement('div'); row.className = 'timeline-row';
      const when = document.createElement('div'); when.className = 'timeline-date'; when.textContent = dateLabel(d);
      const weekday = document.createElement('small'); weekday.textContent = new Intl.DateTimeFormat('zh-CN', { weekday: 'long' }).format(d); when.append(weekday);
      const body = document.createElement('div'); body.className = 'timeline-text';
      const title = document.createElement('button');
      title.className = 'timeline-open';
      const uses = diary.uses(dateKey(d)).map(row => row.label + ' ' + row.names);
      title.textContent = uses.join(' · ') || '查看当日日记';
      title.onclick = () => diary.view(dateKey(d));
      const p = document.createElement('p');
      p.textContent = careSources.skinFeelings(dateKey(d),r).join(' · ');
      p.hidden = !p.textContent;
      body.append(title, p); lifestyle.appendTimeline(body, dateKey(d)); health.appendTimeline(body, dateKey(d)); row.append(when, body); timeline.append(row);
    });

    const reflections = recent.filter(({ r }) => Number.isInteger(r.dry) && Number.isInteger(r.dull));
    if (reflections.length >= 3) {
      const first = reflections[reflections.length - 1].r; const last = reflections[0].r;
      const direction = (a, b) => a === b ? '持平' : a < b ? '较低' : '较高';
      $('insight-text').textContent = `最近与最早一次记录相比，干燥自评${direction(last.dry, first.dry)}，暗沉自评${direction(last.dull, first.dull)}。这只是主观感受的对照，不能证明由某款产品造成；防晒、睡眠和环境也可能影响体验。`;
    } else if (reflections.length) {
      $('insight-text').textContent = `已保存 ${reflections.length} 次完整肤感自评。继续在相近的时间与条件下记录，之后才能更有意义地回看趋势。`;
    } else {
      $('insight-text').textContent = '有了几天连续记录之后，这里会帮助你回顾使用与自评。记录之间的关联不能单独证明因果，还需考虑防晒、睡眠、环境等因素。';
    }
  }

  function render() { renderTodayProduct(); diary.refresh(); renderGrowth(); renderLab(); lifestyle.render(); health.render(lifestyle.getRange()); spots.refresh(); }

  function renderStep() { skin.render(formulaPreview||activeProduct(), selectedStep); }

  async function startTracking(run, retry = '', cameraReady) {
    arLoadController?.abort();
    handToggle.hidden = true;
    clearTimeout(warmTimer);
    if (retry) cancelWarmup();
    const job = warmJob || prepareMirror(retry);
    warmJob = null;
    const controller = job.controller; arLoadController = controller;
    $('ar-loading').hidden = false; $('ar-retry').hidden = true; $('ar-load-progress').hidden = false; $('ar-load-progress').removeAttribute('value');
    $('ar-retry').textContent = '重试识别';
    $('ar-load-label').textContent = '准备面部识别';
    $('camera-message').textContent = '正在准备面部定位';
    let importTimer, abortImport, downloadStarted;
    const downloads = new Map();
    const setLoadLabel = (text) => {
      const label = $('ar-load-label');
      if (label.textContent !== text) label.textContent = text;
    };
    let lastPaint = -Infinity;
    let tracking = null, handState = 'off';
    function showTrackingHint() {
      if (run !== cameraRun || controller.signal.aborted || !tracking) return;
      const text = !tracking.face ? '请将脸部移到镜头中'
        : handState === 'loading' ? '手势加载中，可先点按圆点'
        : handState === 'failed' ? '手势暂不可用，可点按圆点'
        : handState !== 'ready' ? '点按圆点，或开启手势'
        : tracking.hand ? '食指对准圆点，停一下打开记录'
        : '点按圆点，或用镜头里的食指对准圆点';
      $('camera-message').textContent = text;
    }
    const onProgress = (info) => {
      if (run !== cameraRun || controller.signal.aborted) return;
      if (info.phase === 'module' && downloads.size) return;
      if (info.phase === 'ready') { $('ar-loading').hidden = true; return; }
      $('ar-loading').hidden = false;
      const progress = $('ar-load-progress');
      if (info.phase === 'failed') {
        downloads.clear();
        setLoadLabel('面部定位暂停，可以重试');
        $('ar-retry').textContent = '重试面部定位';
        progress.hidden = true; $('ar-retry').hidden = false; return;
      }
      progress.hidden = false;
      if (info.phase === 'unpack' && downloads.has(info.label)) {
        downloads.set(info.label, { loaded:info.loaded, total:info.loaded });
      }
      if (info.phase === 'download') {
        downloadStarted ??= Date.now();
        const mb = n => (n / 1048576).toFixed(1);
        downloads.set(info.label, { loaded: info.loaded, total: info.total });
        const now = performance.now();
        if (info.loaded && info.loaded < info.total && now - lastPaint < 120) return;
        lastPaint = now;
        const parts = Array.from(downloads.values());
        const loaded = parts.reduce((sum, part) => sum + part.loaded, 0);
        const total = parts.reduce((sum, part) => sum + part.total, 0);
        const label = parts.length > 1 ? '面部识别资源' : info.label;
        const slow = Date.now() - downloadStarted >= 25000 ? ' · 慢速下载中' : '';
        setLoadLabel(`下载${label} ${mb(loaded)} / ${mb(Math.max(loaded, total))} MB${slow}`);
        progress.max = Math.max(1, loaded, total); progress.value = loaded;
      } else if (info.phase === 'unpack' && Array.from(downloads.values()).some(part => part.loaded < part.total)) {
        return;
      } else {
        progress.removeAttribute('value');
        const action = { unpack: '校验', retry: '重新下载' }[info.phase] || '启动';
        setLoadLabel(action + info.label + '…');
      }
    };
    job.notify = onProgress;
    job.latest.forEach(onProgress);
    try {
      arModule ??= await Promise.race([
        job.module,
        new Promise((_,reject) => {
          importTimer = setTimeout(() => reject(new Error('识别组件加载超时，请重试')),25000);
          abortImport = () => reject(new DOMException('已停止','AbortError'));
          controller.signal.addEventListener('abort',abortImport,{once:true});
        })
      ]);
      clearTimeout(importTimer); controller.signal.removeEventListener('abort',abortImport);
      if (run !== cameraRun || controller.signal.aborted) return;
      const session = await arModule.startARMirror({ video:$('camera-video'), stage, canvas:overlay, signal:controller.signal, cameraReady, prepared:job.assets, retry,
        journal, markerSelection: {
          isAvailable: () => run === cameraRun && arDrawer.hidden && spots.canPoint(),
          onAim: spots.pointRegion,
          onSelect: spots.openCameraRegion
        },
        onLoad: onProgress,
        onReady: (kind) => {
          if (run !== cameraRun || kind !== 'face') return;
          downloads.clear();
          downloadStarted = undefined;
          $('ar-loading').hidden = true;
          stage.classList.add('ar-ready');
        },
        onTracking: found => {
          tracking = found;
          showTrackingHint();
        },
        onCheeks: poses => { if (run === cameraRun) spots.moveMarkers(poses); },
        onHandState: state => {
          if (run !== cameraRun) return;
          handState = state;
          showTrackingHint();
          handToggle.setAttribute('aria-pressed', String(state === 'loading' || state === 'ready'));
          handToggle.textContent = { off:'开启手势', loading:'取消手势加载', ready:'暂停手势', failed:'重试手势' }[state];
        },
        onFallback: () => {
          if (run === cameraRun) stopMirror('面部定位暂停，可以用脸部图继续记录');
        }
      });
      if (run !== cameraRun || controller.signal.aborted) { session.stop(); return; }
      arSession = session;
      handToggle.textContent = '开启手势';
      handToggle.hidden = false;
      if (preferHands) void session.setHandEnabled(true);
    } catch (error) {
      if (run !== cameraRun || controller.signal.aborted) return;
      controller.abort();
      const message = /超时|暂时中断|缺失|下载失败|不完整|校验失败|不支持模型解压/.test(error.message) ? error.message : '识别组件没有加载完成，请重试';
      $('ar-retry').textContent = /暂时中断|下载失败|不完整/.test(message) ? '继续下载' : '重试识别';
      $('ar-load-label').textContent = message; $('ar-load-progress').hidden = true; $('ar-retry').hidden = false; $('ar-loading').hidden = false;
      $('camera-message').textContent = '面部定位尚未就绪，可重试或返回脸部图';
    } finally {
      job.notify = null;
      job.latest.clear();
      job.ready = job.assets = job.module = null;
      clearTimeout(importTimer);
      if (abortImport) controller.signal.removeEventListener('abort', abortImport);
    }
  }
  async function openMirrorCamera(run) {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
    if (run !== cameraRun) {
      stream.getTracks().forEach(track => track.stop());
      throw new DOMException('已停止','AbortError');
    }
    mirrorStream = stream;
    const video = $('camera-video');
    stage.classList.add('camera-on');
    spots.showCamera(true);
    video.srcObject = stream;
    let playTimer;
    try {
      await Promise.race([
        video.play(),
        new Promise((_, reject) => {
          playTimer = setTimeout(() => reject(new Error('相机画面启动超时')), 8000);
        })
      ]);
    } finally {
      clearTimeout(playTimer);
    }
    if (run !== cameraRun) throw new DOMException('已停止','AbortError');
    $('camera-toggle').disabled = false;
  }

  async function toggleMirror() {
    if (mirrorStream) { stopMirror(); return; }
    if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) {
      $('camera-message').textContent = '当前无法打开镜头，可以用脸部图记录'; return;
    }
    const run = ++cameraRun;
    $('camera-toggle').disabled = true;
    const cameraReady = openMirrorCamera(run);
    try {
      await Promise.all([cameraReady, startTracking(run, '', cameraReady)]);
    } catch (error) {
      if (run !== cameraRun) return;
      stopMirror(error.name === 'NotAllowedError'
        ? '未获相机权限，可以用脸部图记录或回看' : '暂时无法打开镜头，可以用脸部图记录或回看');
    } finally { if (run === cameraRun) $('camera-toggle').disabled = false; }
  }
  function stopMirror(message = '点选部位，记录或回看肤感') {
    $('page-mirror').querySelector('.mirror-album')?.close();
    cancelWarmup();
    cameraRun += 1;
    arLoadController?.abort(); arLoadController = null;
    arSession?.stop(); arSession = null;
    mirrorStream?.getTracks().forEach((track) => track.stop()); mirrorStream = null;
    $('camera-video').srcObject = null; stage.classList.remove('camera-on', 'ar-ready');
    overlay.getContext('2d').clearRect(0, 0, overlay.width, overlay.height);
    $('camera-toggle').disabled = false;
    handToggle.hidden = true;
    handToggle.setAttribute('aria-pressed', 'false');
    $('ar-loading').hidden = true; $('ar-retry').hidden = true;
    $('camera-message').textContent = message;
    spots.showCamera(false);
  }

  async function openScanner() {
    stopMirror(); previousFocus = document.activeElement;
    $('scan-modal').hidden = false; $('scan-close').focus();
    $('scan-feedback').textContent = '正在准备摄像头…';
    if (!navigator.mediaDevices?.getUserMedia) { $('scan-feedback').textContent = '当前浏览器不支持摄像头；可返回选择产品。'; return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      if ($('scan-modal').hidden || activeTab!=='today') { stream.getTracks().forEach(t=>t.stop()); return; }
      scanStream=stream;
      $('scan-video').srcObject = scanStream; await $('scan-video').play();
      if (!('BarcodeDetector' in window)) { $('scan-feedback').textContent = '当前浏览器不支持二维码识别；可返回选择产品。'; return; }
      const formats = await BarcodeDetector.getSupportedFormats();
      if (stream!==scanStream) return;
      if (!formats.includes('qr_code')) { $('scan-feedback').textContent = '当前浏览器不支持二维码识别；可返回选择产品。'; return; }
      const detector = new BarcodeDetector({ formats: ['qr_code'] });
      $('scan-feedback').textContent = '请扫描谷雨官网产品二维码。';
      scanTimer = setInterval(async () => {
        if (!scanStream || $('scan-video').readyState < 2) return;
        try {
          const codes = await detector.detect($('scan-video'));
          if (!codes.length || stream!==scanStream) return;
          const value = codes[0].rawValue || '';
           let matched = null;
           try {
             const url = new URL(value);
             if (/^(?:www\.)?guyu\.com\.cn$/i.test(url.hostname)) matched = products.find((product) => new URL(product.source).pathname === url.pathname);
           } catch (_) { /* Ignore non-URL QR codes. */ }
           if (matched) { closeScanner(); if (activeTab==='today') { diary.pick(matched.id); return; } selectProduct(matched.id, false); showTab('mirror', 'lab-section'); }
           else $('scan-feedback').textContent = '该二维码未匹配到已收录的官网产品；可到产品库搜索。';
        } catch (_) { /* Keep the scan view active. */ }
      }, 700);
    } catch (_) { $('scan-feedback').textContent = '无法打开摄像头；可返回选择产品。'; }
  }
  function closeScanner() {
    if (scanTimer) clearInterval(scanTimer); scanTimer = null;
    scanStream?.getTracks().forEach((track) => track.stop()); scanStream = null;
    $('scan-video').srcObject = null; $('scan-modal').hidden = true;
    previousFocus?.focus();
  }

  document.querySelectorAll('[data-tab]').forEach((button) => button.addEventListener('click', () => showTab(button.dataset.tab, button.dataset.scroll)));
  document.addEventListener('click', (event) => {
    if (event.target.closest('[data-focus-back]')) {
      if (history.state?.guyuBack) history.back(); else showTab('welcome');
      return;
    }
    const button = event.target.closest('[data-journey]');
    if (button) showTab(button.dataset.journey);
  });
  $('catalog-search').addEventListener('input', renderCatalog);
  $('catalog-filters').addEventListener('click', (event) => {
    const button = event.target.closest('[data-family]'); if (!button) return;
    catalogFamily = button.dataset.family;
    $('catalog-filters').querySelectorAll('[data-family]').forEach((item) => {
      const selected = item === button; item.classList.toggle('active', selected); item.setAttribute('aria-pressed', String(selected));
    });
    renderCatalog();
  });
  $('catalog-grid').addEventListener('click', (event) => {
    const button = event.target.closest('[data-select-product]');
    if (button) selectProduct(button.dataset.selectProduct);
  });
  $('scan-close').addEventListener('click', closeScanner);
  $('scan-sample').textContent='返回产品选择';
  $('scan-sample').addEventListener('click', closeScanner);
  $('scan-modal').addEventListener('click', (event) => { if (event.target === $('scan-modal')) closeScanner(); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !$('scan-modal').hidden) closeScanner(); });
  $('camera-toggle').addEventListener('click', toggleMirror);
  handToggle.addEventListener('click', () => {
    preferHands = handToggle.getAttribute('aria-pressed') !== 'true';
    void arSession?.setHandEnabled(preferHands);
  });
  document.querySelectorAll('[data-step]').forEach((button) => button.addEventListener('click', () => skin.choose(Number(button.dataset.step))));
  let renderedDate = today();
  function refreshCareDate() {
    const key = today();
    if (key === renderedDate) return;
    renderedDate = key;
    if(activeTab==='growth') diary.overview(true);
    render();
  }
  window.setInterval(refreshCareDate, 60000);
  window.addEventListener('pagehide',()=>stopMirror());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { stopMirror(); if (!$('scan-modal').hidden) closeScanner(); }
    else refreshCareDate();
  });
  renderStep(); render(); renderCatalog();
  window.GUYU_LIFESTYLE.applyTypography();
  window.addEventListener('storage', event => {
    if(event.key==='guyu-mirror-daily-v1'||event.key===null) {
      clearCapture();
      if(activeTab==='report') showTab('report',null,true);
    }
    if (event.key !== STORE && event.key !== null) return;
    state = savedState() || { records: {} };
    render(); renderStep(); renderCatalog();
  });
  routeReady = true;
  const requestedTab = location.hash === '#lifestyle' ? 'today' : location.hash.slice(1);
  const initialTab = requestedTab && $('page-' + requestedTab)?.classList.contains('page') ? requestedTab : 'welcome';
  const restoreBack = history.state?.guyuTab === initialTab ? history.state.guyuBack : null;
  history.replaceState({ ...history.state, guyuTab: initialTab, guyuBack: restoreBack }, '', location.pathname + location.search + (initialTab === 'welcome' ? '' : '#' + initialTab));
  if (initialTab !== 'welcome') showTab(initialTab, null, true);
  window.addEventListener('popstate', event => showTab(event.state?.guyuTab || 'welcome', null, true));
})();
