(() => {
  'use strict';

  const PERIOD = 28;
  const DAY_MS = 86400000;
  const hasCare = day => Boolean(day?.am || day?.pm);
  const dayNumber = key => {
    if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return NaN;
    const date = new Date(key + 'T00:00:00Z');
    const timestamp = date.getTime();
    return Number.isFinite(timestamp) && date.toISOString().slice(0, 10) === key ? timestamp / DAY_MS : NaN;
  };
  const dateKey = day => new Date(day * DAY_MS).toISOString().slice(0, 10);
  const formatDate = key => new Intl.DateTimeFormat('zh-CN', { month:'long',day:'numeric',timeZone:'UTC' })
    .format(new Date(key + 'T00:00:00Z'));
  const formatRange = (a, b) => formatDate(a) + ' – ' + formatDate(b);

  function startDate(anchor, records, today) {
    if (Number.isFinite(dayNumber(anchor))) return anchor;
    return Object.keys(records).filter(key => key <= today && Number.isFinite(dayNumber(key)) && hasCare(records[key])).sort()[0];
  }

  function cycleFor({ anchor, records, today }) {
    const start = startDate(anchor, records, today);
    if (!start) return null;
    const first = dayNumber(start);
    const elapsed = dayNumber(today) - first + 1;
    const day = Math.max(0, Math.min(elapsed, PERIOD));
    const days = Array.from({ length: PERIOD }, (_, index) => {
      const key = dateKey(first + index);
      return { key, step:index+1, arrived:index<day, care:records[key] || {} };
    });
    return { start, end:days.at(-1).key, day, days, recorded:days.filter(item => item.arrived && hasCare(item.care)).length };
  }

  function element(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function create({ root, snapshot, productName, skinFeelings, sleep }) {
    const get = id => root.querySelector('#' + id);
    const dialog = get('care-review-dialog');
    const weekButton = get('care-week-review');
    const completeButton = get('care-full-review');
    const plantCanvas = get('care-herb');
    const art = plantCanvas.closest('.care-observation-art');
    const plant = window.GUYU_CARE_PLANT.create(plantCanvas);
    const stageLabel = get('care-plant-stage');
    const liquid = get('care-bottle-liquid');
    const grid = get('day-grid');
    let reviewLength = 0;

    function labelProducts(day) {
      return ['am','pm'].flatMap(period => {
        if (!day[period]) return [];
        const time=period==='am'?'晨间':'夜间';
        const steps=(day.mirrorCare||[]).filter(step=>step.period===period);
        return [...new Set([day[period+'ProductId'],...steps.map(step=>step.productId)])].map(id=>{
          const regions=new Set(steps.filter(step=>step.productId===id).map(step=>step.location));
          return {label:[time,...regions].join(' · '),name:productName(id)};
        });
      });
    }

    function reviewRow(item) {
      const row = element('li','care-review-day');
      const heading = element('div','care-review-day-head');
      const date = element('time','',formatDate(item.key)); date.dateTime = item.key;
      heading.append(date, element('span','', '第 '+item.step+' 天'));
      row.append(heading);
      const products = labelProducts(item.care);
      const feelings = skinFeelings(item.key,item.care);
      const rest = reviewLength === PERIOD ? sleep(item.key) : [];
      if (!products.length && !feelings.length && !rest.length) {
        row.append(element('p','care-review-empty','当天没有记录'));
        return row;
      }
      const facts = element('dl','care-review-facts');
      for (const [label, values] of [
        ['护理产品',products.map(product => product.label+' · '+(product.name || '已记录护理，未标注产品'))],
        ['肤感自评',feelings],
        ['睡眠',rest]
      ]) {
        if (values.length) facts.append(element('dt','',label), element('dd','',values.join(' / ')));
      }
      row.append(facts);
      return row;
    }

    function renderReview(cycle) {
      const days = cycle.days.slice(0,reviewLength);
      const names = new Set(days.flatMap(item => labelProducts(item.care).map(product => product.name).filter(Boolean)));
      const used = days.filter(item => hasCare(item.care)).length;
      get('care-review-title').textContent = reviewLength === 7 ? '第一周小结' : '28 天护理回顾';
      get('care-review-range').textContent = formatRange(days[0].key,days.at(-1).key);
      get('care-review-count').textContent = '已记录 '+used+' / '+reviewLength+' 个护理日';
      get('care-review-products').textContent = names.size ? '使用过 '+[...names].join('、') : '暂无已标注的护理产品';
      get('care-review-days').replaceChildren(...days.map(reviewRow));
    }

    function render() {
      const cycle = cycleFor(snapshot());
      const count = cycle?.recorded || 0;
      get('logged-days').textContent = String(count);
      get('range-label').textContent = cycle ? formatRange(cycle.start,cycle.end) : '首次护理后开始';
      get('care-observation-progress').textContent = cycle
        ? '护理观察第 '+cycle.day+'/28 天 · 已记录 '+count+' 天'
        : '准备开始 28 天护理观察';
      get('care-observation-complete').hidden = cycle?.day !== PERIOD;
      get('care-observation-note').textContent = cycle
        ? '植株和液面随实际护理记录天数变化'
        : '完成一次晨间或晚间护理，开启第 1 天';
      weekButton.hidden = !cycle || cycle.day < 7;
      completeButton.hidden = cycle?.day !== PERIOD;
      const stage = window.GUYU_CARE_PLANT.stageFor(count);
      stageLabel.textContent = stage.name;
      art.dataset.stage = stage.id;
      art.setAttribute('aria-label', '光果甘草' + stage.name + '，已记录 ' + count + ' 个护理日');
      plant.render(count);
      liquid.style.setProperty('--care-liquid', String(count / PERIOD));
      if (cycle) {
        grid.replaceChildren(...cycle.days.map(item => {
          const marked = item.arrived && hasCare(item.care);
          const text = item.arrived ? marked ? '已记录' : '未记录' : '尚未到达';
          const cell = element('div','day-cell'+(marked?' done':'')+(item.step===cycle.day?' today':'')+(!item.arrived?' future':''));
          cell.title = '第 '+item.step+' 天 · '+formatDate(item.key)+' · '+text;
          cell.append(element('span','',String(item.step)));
          cell.setAttribute('aria-label',cell.title);
          return cell;
        }));
      } else grid.replaceChildren();
      if (dialog.open) {
        if (cycle?.day >= reviewLength) renderReview(cycle);
        else dialog.close();
      }
    }

    function show(length) {
      const cycle = cycleFor(snapshot());
      if (!cycle || cycle.day < length) return;
      reviewLength = length;
      renderReview(cycle);
      dialog.querySelector('.care-review-content').scrollTop = 0;
      if (!dialog.open) dialog.showModal();
    }

    weekButton.addEventListener('click', () => show(7));
    completeButton.addEventListener('click', () => show(PERIOD));
    get('care-review-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
    return { render, close:() => { if (dialog.open) dialog.close(); } };
  }

  window.GUYU_CARE_OBSERVATION = { create, startDate };
})();
