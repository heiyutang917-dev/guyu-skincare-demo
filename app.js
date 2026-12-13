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
  let cameraRun = 0;
  let selectedStep = 0;
  let activeTab = 'welcome';
  let previousFocus = null;
  let routeReady = false;
  let draftRatings = {};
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
  $('page-today').insertAdjacentHTML('afterbegin', '<div class="journey-bar"><button type="button" data-journey="mirror">← AR 护理</button><span class="journey-progress">第 3 步 / 共 3 步</span><button type="button" data-journey="growth">稍后记录 →</button></div><div class="journey-current">本次护理 <strong class="journey-product"></strong></div>');
  $('page-today').querySelector('.note-bar').insertAdjacentHTML('afterend', '<div class="journey-actions"><button type="button" class="primary-btn" data-journey="growth">查看护理日记 ↗</button><button type="button" class="journey-link" data-journey="products">再选一款</button></div>');
  $('page-growth').insertAdjacentHTML('afterbegin', '<div class="journey-bar"><button type="button" data-journey="welcome">← 首页</button><span class="journey-progress">每一天，都算数</span><button type="button" data-journey="products">开始护理 →</button></div>');
  $('page-growth').insertAdjacentHTML('beforeend', '<div class="journey-actions"><button type="button" class="primary-btn" data-journey="products">再选一款产品 ↗</button><button type="button" class="journey-link" data-journey="welcome">结束，回到首页</button></div>');
  document.querySelector('.three-grid')?.previousElementSibling?.classList.add('feature-heading');
  $('page-products').querySelector('h1').textContent = '今天，用哪一款？';
  $('page-products').querySelector('.page-heading p').innerHTML = '选择手边的产品，一起看看它如何起作用。<span class="catalog-size">已收录 <strong id="catalog-total">16</strong> 款谷雨产品</span>';
  $('growth-title').textContent = '你的护理日记';
  $('page-growth').querySelector('.page-heading p').textContent = '每一次记录，都是照顾自己的痕迹。';
  $('today-focus').querySelector('h2').textContent = '记录今天的护理';
  $('welcome-date').textContent = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' }).format(new Date());

  // Dedicated task screens keep camera and conversation separate from the journal
  $('page-mirror').insertAdjacentHTML('afterbegin', '<div class="focus-header"><button type="button" class="round-button" data-focus-back aria-label="返回">‹</button><h1 id="ar-screen-title">知肤镜</h1></div>');
  $('page-mirror').querySelector('.focus-header').insertAdjacentHTML('beforeend','<button type="button" id="album-open">历史对比</button>');
  const arDrawer = document.createElement('div'); arDrawer.id = 'ar-drawer'; arDrawer.className = 'ar-drawer'; arDrawer.hidden = true;
  arDrawer.innerHTML = '<div class="ar-sheet" role="dialog" aria-modal="true" aria-label="配方原理" tabindex="-1"><div class="spot-principle-product"><p>当前产品 · <strong class="journey-product"></strong></p><button type="button" data-journey="products">换产品</button></div><button type="button" class="round-button ar-sheet-close" id="ar-close-principle" aria-label="关闭原理讲解">×</button></div>';
  $('page-mirror').append(arDrawer); arDrawer.firstElementChild.append(document.querySelector('.mirror-panel'));
  const labDetails = document.createElement('details'); labDetails.className = 'ar-source-details'; labDetails.innerHTML = '<summary>查看更多品牌资料</summary>';
  arDrawer.firstElementChild.append(labDetails); labDetails.append($('lab-section'));
  $('page-mirror').insertAdjacentHTML('beforeend', '<div class="ar-task-actions"><button type="button" class="secondary-btn" id="ar-open-principle">看配方原理</button><button type="button" class="primary-btn" data-journey="today">记护理产品 <span>→</span></button></div>');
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
  function resetSlide() {
    slideDrag = null;
    slideTrack.classList.remove('is-dragging');
    slideTrack.style.setProperty('--slide-x', '0px');
    $('slide-label').textContent = '向右滑动，开始护理';
  }
  slideThumb.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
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
    slideTrack.style.setProperty('--slide-x', `${offset}px`);
    $('slide-label').textContent = slideDrag.progress >= .85 ? '松开，开始护理' : '向右滑动，开始护理';
  });
  slideThumb.addEventListener('pointerup', (event) => {
    if (!slideDrag || slideDrag.pointer !== event.pointerId) return;
    const complete = slideDrag.progress >= .85;
    suppressSlideClick = slideDrag.moved;
    resetSlide();
    if (slideThumb.hasPointerCapture(event.pointerId)) slideThumb.releasePointerCapture(event.pointerId);
    if (complete) showTab('products');
  });
  const cancelSlide = () => { if (slideDrag) { suppressSlideClick = true; resetSlide(); } };
  slideThumb.addEventListener('pointercancel', cancelSlide);
  slideThumb.addEventListener('lostpointercapture', cancelSlide);
  slideThumb.addEventListener('click', (event) => {
    if (event.detail === 0 || !suppressSlideClick) { resetSlide(); showTab('products'); }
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
    today, navigate: (tab) => showTab(tab), refresh: () => render()
  });
  const health = window.GUYU_HEALTH.create({
    read: () => state.healthImport && typeof state.healthImport === 'object' ? state.healthImport : {},
    write: healthImport => commitState(current => ({ ...current, healthImport })),
    manual: () => state.lifestyle || {}, care: () => state.records, today, refresh: () => render()
  });
  const careSources = {
    root: $('page-growth'),
    snapshot: () => ({ anchor: state.observationStart, records: state.records, today: today() }),
    productName: id => productById(id)?.short,
    skinFeelings: (key, day) => {
      const labels = window.GUYU_LIFESTYLE.feelings;
      const manualFeeling = lifestyle.getEntry(key)?.feeling;
      const values = [...new Set([labels[day.feeling], labels[manualFeeling]].filter(value => typeof value === 'string'))];
      for (const [field, label] of [['dry', '干燥'], ['dull', '暗沉']]) {
        if (Number.isInteger(day[field]) && day[field] >= 0 && day[field] <= 4) values.push(label + ' ' + day[field] + '/4');
      }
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
  const journal = {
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
      const {openAlbum}=await import('./skin-album.mjs?v=20261213-mirror2');
      if(activeTab==='mirror'&&!journal.screen.querySelector('dialog[open]'))openAlbum({
        ...journal,onConsent:value=>journal.onConsent?.(value),onDelete:date=>journal.onDelete?.(date)
      });
    }catch{$('camera-message').textContent='暂时无法打开留影，请重试';}
  });
  function fold(selector, title) {
    const node = document.querySelector(selector); if (!node) return;
    const details = document.createElement('details'); details.className = 'compact-disclosure';
    const summary = document.createElement('summary'); summary.textContent = title;
    node.before(details); details.append(summary, node);
  }
  fold('#page-today .note-bar', '使用提醒与品牌依据');
  fold('#page-growth .insight-card', '怎样理解这些变化');
  $('page-growth').querySelector('.page-heading p').textContent = '护理与生活，慢慢留在这里';
  $('today-focus').querySelector('h2').textContent = '给今天留个记录';
  document.querySelector('#today-focus > .subtle').textContent = '当前浏览器保存';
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
  function productById(id) { return products.find((product) => product.id === id); }
  function activeProduct() { return productById(state.selectedProductId) || productById('cream-pro') || products[0]; }
  function makeChip(value) { const chip = document.createElement('span'); chip.textContent = value; return chip; }
  function record(key = today()) { return state.records[key] || {}; }
  function updateRecord(key, update, keepInMemory = false) {
    return commitState(current => ({
      ...current, records: { ...current.records, [key]: update(current.records[key] || {}) }
    }), keepInMemory);
  }
  function updateToday(change) {
    updateRecord(today(), day => ({ ...day, ...change }), true);
    render();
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
    $('today-product-family').textContent = product.family === '双效护理' ? '谷雨双效护理产品' : `谷雨${product.family}系列`;
    $('today-product-short').textContent = product.short;
    $('today-product-name').textContent = product.name;
    assistant.render();
    document.querySelectorAll('.journey-product').forEach((element) => { element.textContent = product.short; });
    $('today-bottle-name').textContent = product.short;
    const visual = document.querySelector('.product-bottle');
    let photo = visual.querySelector('.today-product-photo');
    if (!photo) {
      photo = document.createElement('img');
      photo.id = 'today-product-image';
      photo.className = 'today-product-photo';
      photo.onload = () => visual.classList.add('has-photo');
      photo.onerror = () => visual.classList.remove('has-photo');
      visual.append(photo);
    }
    photo.src = product.image;
    photo.alt = `谷雨${product.short}官方产品图`;
    $('today-product-tags').replaceChildren(...[...product.ingredients.slice(0, 2), ...product.effects.slice(0, 1)].map(makeChip));
    $('today-product-source').href = product.source;
    $('today-product-source').textContent = `查看${product.sourceType} ↗`;
    $('today-product-use').textContent = `${product.use} 首次使用可先局部测试；如有不适，请停止使用。`;
    $('today-use-source').href = product.source;
    for (const part of ['am', 'pm']) {
      $(`log-${part}`).querySelector('.ritual-main small').textContent = `当前选择：${product.short}`;
    }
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

  function renderCatalog() {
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
      const photo = document.createElement('img'); photo.src = product.image; photo.alt = `${product.short}产品外观`;
      photo.loading = 'lazy'; photo.decoding = 'async';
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
      actions.append(select); card.append(figure, top, title, feature, details, actions); grid.append(card);
    }
  }

  function showTab(tab, scrollId, fromHistory = false) {
    if (!$(`page-${tab}`)) return;
    const previous = activeTab;
    activeTab = tab;
    document.body.classList.toggle('is-focus', ['mirror', 'assistant'].includes(tab));
    document.body.dataset.screen = tab;
    if (tab !== 'mirror') { closePrinciple(false); spots.close(); }
    else spots.refresh();
    if (tab !== 'assistant') assistant.leave(); else assistant.render();
    if (tab === 'growth') careObservation.render(); else careObservation.close();
    if (routeReady && !fromHistory && previous !== tab) history.pushState({ guyuTab: tab, guyuBack: previous }, '', '#' + tab);

    document.body.classList.toggle('is-welcome', tab === 'welcome');
    document.querySelectorAll('.page').forEach((el) => el.classList.toggle('active', el.id === `page-${tab}`));
    const navTab = tab === 'lifestyle' ? 'growth' : ['mirror', 'today'].includes(tab) ? 'products' : tab;
    document.querySelectorAll('.mobile-nav [data-tab], .ai-dock-button[data-tab], .nav-item[data-tab]').forEach((el) => {
      const current = el.dataset.tab === navTab;
      el.classList.toggle('active', current);
      if (current) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current');
    });
    if (tab === 'welcome') resetSlide();
    if (tab !== 'mirror') { stopMirror(); skin.stop(); }
    window.scrollTo({ top: 0, behavior: 'instant' });
    const heading = $(`page-${tab}`).querySelector('h1, h2');
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
    if (tab === 'mirror' && scrollId === 'lab-section') { openPrinciple(); labDetails.open = true; }
    if (scrollId) setTimeout(() => $(scrollId)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
  }

  function renderWhy() {
    const feeling = record().feeling;
    const product = activeProduct();
    const content = {
      comfortable: ['状态平稳时，把护理做得有规律。', `官网公开资料将${product.short}用于${product.effects.slice(0, 2).join('、')}护理。按产品说明使用，并留意真实肤感。`, '好状态也值得记录；可观察变化需要更长时间和相近条件。'],
      dry: ['今天，先关注干燥与紧绷。', `${product.short}的公开资料列有${product.effects.includes('保湿') ? '保湿' : product.effects[0]}功效。先观察使用后的实际肤感，不用动画推断屏障状态。`, '若干燥持续或加重，调整使用方式并寻求专业意见。'],
      irritated: ['出现刺痛或明显泛红时，先暂停。', '暂时不要为了完成打卡继续使用。停止可疑产品；若反应持续或严重，请咨询皮肤科专业人士。', '今天的图谱可以留下一条感受记录，无需完成产品使用。']
    };
    const [title, copy, bottom] = content[feeling] || ['今天，先照顾好肌肤的感受。', `已选${product.short}。先记录今天的肤感，再决定是否按说明使用。`, '你的选择会改变今日提示；这不是皮肤诊断。'];
    $('why-title').textContent = title;
    $('why-copy').textContent = copy;
    $('why-bottom').textContent = bottom;
    document.querySelectorAll('[data-feeling]').forEach((btn) => {
      const chosen = btn.dataset.feeling === feeling;
      btn.classList.toggle('selected', chosen);
      btn.setAttribute('aria-pressed', String(chosen));
    });
  }

  function renderRitual() {
    const r = record();
    $('welcome-care-logged').hidden = !hasUse(r);
    for (const part of ['am', 'pm']) {
      $(`log-${part}`).classList.toggle('done', !!r[part]);
      $(`log-${part}`).setAttribute('aria-pressed', String(!!r[part]));
      $(`status-${part}`).textContent = r[part] ? '已完成 ✓' : '标记完成 +';
      if (r[part]) $(`log-${part}`).querySelector('.ritual-main small').textContent = r[`${part}ProductId`] ? `已记录：${productById(r[`${part}ProductId`])?.short || '产品已更新'}` : '旧版记录：未标注产品';
    }
  }

  function recentDays(count) { return Array.from({ length: count }, (_, i) => dayAt(i - count + 1)); }
  function hasUse(r) { return !!(r?.am || r?.pm); }
  function renderGrowth() {
    careObservation.render();

    for (const [kind, id] of [['dry', 'dry-rating'], ['dull', 'dull-rating']]) {
      const selected = Number.isInteger(draftRatings[kind]) ? draftRatings[kind] : record()[kind];
      $(id).replaceChildren(...Array.from({ length: 5 }, (_, score) => {
        const button = document.createElement('button'); button.type = 'button'; button.textContent = String(score);
        button.dataset.rating = kind; button.dataset.score = String(score);
        button.title = `${kind === 'dry' ? '干燥紧绷' : '暗沉'}程度 ${score}`;
        button.className = selected === score ? 'selected' : '';
        button.setAttribute('aria-pressed', String(selected === score));
        return button;
      }));
    }

    const recent = recentDays(lifestyle.getRange()).reverse().map((d) => ({ d, r: record(dateKey(d)) })).filter(({ d, r }) => hasUse(r) || r.feeling || Number.isInteger(r.dry) || Number.isInteger(r.dull) || lifestyle.hasEntry(dateKey(d)) || health.hasDay(dateKey(d)));
    const timeline = $('timeline-list'); timeline.replaceChildren();
    if (!recent.length) {
      const empty = document.createElement('div'); empty.className = 'empty-timeline'; empty.textContent = '还没有记录。完成一次今日护理，或保存一次肤感，这里就会长出第一条时间线。'; timeline.append(empty);
    } else recent.forEach(({ d, r }) => {
      const row = document.createElement('div'); row.className = 'timeline-row';
      const when = document.createElement('div'); when.className = 'timeline-date'; when.textContent = dateLabel(d);
      const weekday = document.createElement('small'); weekday.textContent = new Intl.DateTimeFormat('zh-CN', { weekday: 'long' }).format(d); when.append(weekday);
      const body = document.createElement('div'); body.className = 'timeline-text';
      const title = document.createElement('strong'); title.textContent = hasUse(r) ? `${r.am ? '晨间' : ''}${r.am && r.pm ? ' + ' : ''}${r.pm ? '夜间' : ''}护理` : r.feeling || Number.isInteger(r.dry) || Number.isInteger(r.dull) ? '护理时的肤感' : '生活记录';
      const notes = [];
      if (r.am || r.pm) {
        const usedProducts = [...new Set([r.am && r.amProductId, r.pm && r.pmProductId].filter(Boolean))].map((id) => productById(id)?.short).filter(Boolean);
        notes.push(usedProducts.length ? `使用：${usedProducts.join('、')}` : '旧版护理记录：未标注产品');
      }
      if (r.feeling) notes.push({ comfortable: '状态平稳', dry: '有些干燥', irritated: '刺痛 / 明显泛红' }[r.feeling]);
      if (Number.isInteger(r.dry)) notes.push(`干燥 ${r.dry}/4`);
      if (Number.isInteger(r.dull)) notes.push(`暗沉 ${r.dull}/4`);
      const p = document.createElement('p'); p.textContent = notes.length ? notes.join(' · ') : hasUse(r) ? '已记录使用，尚未留下肤感。' : '当天尚无护理打卡。';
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

  function render() { renderTodayProduct(); renderWhy(); renderRitual(); renderGrowth(); renderLab(); lifestyle.render(); health.render(lifestyle.getRange()); spots.refresh(); }

  function renderStep() { skin.render(formulaPreview||activeProduct(), selectedStep); }

  async function startTracking(run, retry = '', cameraReady) {
    arLoadController?.abort();
    handToggle.hidden = true;
    const controller = new AbortController(); arLoadController = controller;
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
    try {
      const suffix = retry ? '&retry=' + encodeURIComponent(retry) : '';
      arModule ??= await Promise.race([
        import('./ar-mirror.mjs?v=20261213-mirror2' + suffix),
        new Promise((_,reject) => {
          importTimer = setTimeout(() => reject(new Error('识别组件加载超时，请重试')),18000);
          abortImport = () => reject(new DOMException('已停止','AbortError'));
          controller.signal.addEventListener('abort',abortImport,{once:true});
        })
      ]);
      clearTimeout(importTimer); controller.signal.removeEventListener('abort',abortImport);
      if (run !== cameraRun || controller.signal.aborted) return;
      const session = await arModule.startARMirror({ video:$('camera-video'), stage, canvas:overlay, signal:controller.signal, cameraReady, retry,
        journal, markerSelection: {
          isAvailable: () => run === cameraRun && arDrawer.hidden && spots.canPoint(),
          onAim: spots.pointRegion,
          onSelect: spots.openCameraRegion
        },
        onLoad: (info) => {
          if (run !== cameraRun) return;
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
          if (info.phase === 'download') {
            downloadStarted ??= Date.now();
            const mb = n => (n / 1048576).toFixed(1);
            downloads.set(info.label, { loaded: info.loaded, total: info.total });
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
        },
        onReady: (kind) => {
          if (run !== cameraRun || kind !== 'face') return;
          downloads.clear();
          downloadStarted = undefined;
          $('ar-loading').hidden = true;
          stage.classList.add('ar-ready');
        },
        onTracking: found => {
          if (run === cameraRun) $('camera-message').textContent = found.face
            ? (found.hand ? '食指对准圆点，停一下打开记录' : '点按圆点，或用镜头里的食指对准圆点') : '请将脸部移到镜头中';
        },
        onCheeks: poses => { if (run === cameraRun) spots.moveMarkers(poses); },
        onHandState: state => {
          if (run !== cameraRun) return;
          handToggle.setAttribute('aria-pressed', String(state === 'loading' || state === 'ready'));
          handToggle.textContent = { off:'开启手势', loading:'取消手势加载', ready:'暂停手势', failed:'重试手势' }[state];
        },
        onFallback: () => {
          if (run === cameraRun) stopMirror('面部定位暂停，可以用脸部图继续记录');
        }
      });
      if (run !== cameraRun || controller.signal.aborted) { session.stop(); return; }
      arSession = session;
      handToggle.hidden = false;
      void session.setHandEnabled(true);
    } catch (error) {
      if (run !== cameraRun || controller.signal.aborted) return;
      controller.abort();
      const message = /超时|暂时中断|缺失|下载失败|不完整|校验失败|不支持模型解压/.test(error.message) ? error.message : '识别组件没有加载完成，请重试';
      $('ar-retry').textContent = /暂时中断|下载失败|不完整/.test(message) ? '继续下载' : '重试识别';
      $('ar-load-label').textContent = message; $('ar-load-progress').hidden = true; $('ar-retry').hidden = false; $('ar-loading').hidden = false;
      $('camera-message').textContent = '面部定位尚未就绪，可重试或返回脸部图';
    } finally {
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
    if (!navigator.mediaDevices?.getUserMedia) { $('scan-feedback').textContent = '当前浏览器不支持摄像头；可点击下方示例。'; return; }
    try {
      scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      $('scan-video').srcObject = scanStream; await $('scan-video').play();
      if (!('BarcodeDetector' in window)) { $('scan-feedback').textContent = '当前浏览器不支持二维码识别；可点击下方示例。'; return; }
      const formats = await BarcodeDetector.getSupportedFormats();
      if (!formats.includes('qr_code')) { $('scan-feedback').textContent = '当前浏览器不支持二维码识别；可点击下方示例。'; return; }
      const detector = new BarcodeDetector({ formats: ['qr_code'] });
      $('scan-feedback').textContent = '请扫描谷雨官网产品二维码。';
      scanTimer = setInterval(async () => {
        if (!scanStream || $('scan-video').readyState < 2) return;
        try {
          const codes = await detector.detect($('scan-video'));
          if (!codes.length) return;
          const value = codes[0].rawValue || '';
           let matched = null;
           try {
             const url = new URL(value);
             if (/^(?:www\.)?guyu\.com\.cn$/i.test(url.hostname)) matched = products.find((product) => new URL(product.source).pathname === url.pathname);
           } catch (_) { /* Ignore non-URL QR codes. */ }
           if (matched) { closeScanner(); selectProduct(matched.id, false); showTab('mirror', 'lab-section'); }
           else $('scan-feedback').textContent = '该二维码未匹配到已收录的官网产品；可到产品库搜索。';
        } catch (_) { /* Keep the scan view active. */ }
      }, 700);
    } catch (_) { $('scan-feedback').textContent = '无法打开摄像头；可点击下方示例。'; }
  }
  function closeScanner() {
    if (scanTimer) clearInterval(scanTimer); scanTimer = null;
    scanStream?.getTracks().forEach((track) => track.stop()); scanStream = null;
    $('scan-video').srcObject = null; $('scan-modal').hidden = true;
    previousFocus?.focus();
  }

  $('date-label').textContent = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(new Date());
  document.querySelectorAll('[data-tab]').forEach((button) => button.addEventListener('click', () => showTab(button.dataset.tab, button.dataset.scroll)));
  $('hero-explore').addEventListener('click', () => showTab('products'));
  document.addEventListener('click', (event) => {
    if (event.target.closest('[data-focus-back]')) {
      if (history.state?.guyuBack) history.back(); else showTab('welcome');
      return;
    }
    const button = event.target.closest('[data-journey]');
    if (button) showTab(button.dataset.journey);
  });
  $('open-lab').addEventListener('click', () => showTab('mirror', 'lab-section'));
  $('open-library').addEventListener('click', () => showTab('products'));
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
  $('open-scanner').addEventListener('click', openScanner);
  $('scan-close').addEventListener('click', closeScanner);
  $('scan-sample').addEventListener('click', () => { closeScanner(); showTab('products'); });
  $('scan-modal').addEventListener('click', (event) => { if (event.target === $('scan-modal')) closeScanner(); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !$('scan-modal').hidden) closeScanner(); });
  document.querySelectorAll('[data-feeling]').forEach((button) => button.addEventListener('click', () => updateToday({ feeling: button.dataset.feeling })));
  let careFeedbackTimer;
  for (const part of ['am', 'pm']) $(`log-${part}`).addEventListener('click', () => {
    const key = today();
    const current = (savedState() || state).records[key] || {};
    if (current.feeling === 'irritated' && !current[part]) { $('why-bottom').textContent = '已选择“刺痛 / 明显泛红”：建议暂停使用，先处理不适。'; $('today-focus').scrollIntoView({ behavior: 'smooth' }); return; }
    const firstToday = !hasUse(current) && !current.careRecordedOnce;
    const nowDone = !current[part];
    updateRecord(key, day => ({
      ...day,
      [part]: nowDone,
      [part+'MirrorOwner']: null,
      mirrorCare: nowDone ? day.mirrorCare : day.mirrorCare?.filter(step=>step.period!==part),
      [`${part}ProductId`]: nowDone ? activeProduct().id : null,
      careRecordedOnce: Boolean(day.careRecordedOnce || nowDone || hasUse(day))
    }), true);
    render();
    if (nowDone && firstToday) {
      const feedback = $('care-log-feedback');
      feedback.textContent = '今天已记录';
      clearTimeout(careFeedbackTimer);
      careFeedbackTimer = setTimeout(() => { feedback.textContent = ''; }, 3500);
    }
  });
  $('camera-toggle').addEventListener('click', toggleMirror);
  handToggle.addEventListener('click', () => {
    void arSession?.setHandEnabled(handToggle.getAttribute('aria-pressed') !== 'true');
  });
  document.querySelectorAll('[data-step]').forEach((button) => button.addEventListener('click', () => skin.choose(Number(button.dataset.step))));
  document.querySelectorAll('.rating-options').forEach((container) => container.addEventListener('click', (event) => {
    const button = event.target.closest('[data-rating]'); if (!button) return;
    const key = button.dataset.rating; const score = Number(button.dataset.score);
    draftRatings[key] = score; renderGrowth(); $('reflection-feedback').textContent = '已选择，点击保存今日感受。';
  }));
  $('save-reflection').addEventListener('click', () => {
    const dry = Number.isInteger(draftRatings.dry) ? draftRatings.dry : record().dry;
    const dull = Number.isInteger(draftRatings.dull) ? draftRatings.dull : record().dull;
    if (Number.isInteger(dry) && Number.isInteger(dull)) {
      updateToday({ dry, dull }); draftRatings = {};
      $('reflection-feedback').textContent = '已保存今日感受 ✓';
    } else $('reflection-feedback').textContent = '请先选择两项感受的程度。';
  });
  let renderedDate = today();
  function refreshCareDate() {
    const key = today();
    if (key === renderedDate) return;
    renderedDate = key;
    $('welcome-date').textContent = dateLabel(new Date());
    $('care-log-feedback').textContent = '';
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
    if (event.key !== STORE && event.key !== null) return;
    state = savedState() || { records: {} };
    render(); renderStep(); renderCatalog();
  });
  routeReady = true;
  const requestedTab = location.hash.slice(1);
  const initialTab = requestedTab && $('page-' + requestedTab)?.classList.contains('page') ? requestedTab : 'welcome';
  const restoreBack = history.state?.guyuTab === initialTab ? history.state.guyuBack : null;
  history.replaceState({ guyuTab: initialTab, guyuBack: restoreBack }, '', location.pathname + location.search + (initialTab === 'welcome' ? '' : '#' + initialTab));
  if (initialTab !== 'welcome') showTab(initialTab, null, true);
  window.addEventListener('popstate', event => showTab(event.state?.guyuTab || 'welcome', null, true));
})();
