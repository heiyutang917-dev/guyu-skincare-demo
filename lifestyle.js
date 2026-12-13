(() => {
  'use strict';
  const FEELINGS = { comfortable: '状态平稳', dry: '有些干燥', irritated: '刺痛 / 明显泛红' };
  const dateKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const localDate = (key) => new Date(`${key}T12:00:00`);
  const formatDate = (key) => new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' }).format(localDate(key));
  const duration = (minutes) => `${Math.floor(minutes / 60)}小时${minutes % 60 ? `${minutes % 60}分` : ''}`;
  const number = (value, max) => Number.isInteger(value) && value >= 0 && value <= max;
  function validDate(key, today) {
    return typeof key === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(key) && key >= '1900-01-01' && key <= today && !Number.isNaN(localDate(key).getTime()) && dateKey(localDate(key)) === key;
  }
  function normalize(entry) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    const result = { source: 'manual' };
    if (number(entry.sleepMinutes, 1440)) result.sleepMinutes = entry.sleepMinutes;
    if (number(entry.activityMinutes, 1440)) result.activityMinutes = entry.activityMinutes;
    if (Object.hasOwn(FEELINGS, entry.feeling)) result.feeling = entry.feeling;
    if (typeof entry.note === 'string' && entry.note.trim()) result.note = entry.note.trim().slice(0, 300);
    if (entry.overrides) result.overrides = { ...entry.overrides };
    if (typeof entry.updatedAt === 'string') result.updatedAt = entry.updatedAt;
    return ['sleepMinutes', 'activityMinutes', 'feeling', 'note'].some(key => Object.hasOwn(result, key)) ? result : null;
  }

  function create({ readAll, writeAll, today, navigate, refresh }) {
    let range = 7, dialogReturn = null, pendingDelete = null;
    const $ = (id) => document.getElementById(id);
    const entries = () => Object.fromEntries(Object.entries(readAll()).filter(([key]) => validDate(key, today())).map(([key, value]) => [key, normalize(value)]).filter(([, value]) => value));
    const entry = (key) => normalize(readAll()[key]);
    const element = (tag, className, text) => { const el = document.createElement(tag); if (className) el.className = className; if (text !== undefined) el.textContent = text; return el; };

    document.body.insertAdjacentHTML('beforeend', `
      <div class="life-modal" id="life-health-modal" hidden><section role="dialog" aria-modal="true" aria-labelledby="life-health-title" tabindex="-1"></section></div>
      <div class="life-modal" id="life-delete-modal" hidden><section role="alertdialog" aria-modal="true" aria-labelledby="life-delete-title" aria-describedby="life-delete-copy" tabindex="-1"><h2 id="life-delete-title">删除这条生活记录？</h2><p id="life-delete-copy"></p><div class="life-delete-actions"><button type="button" class="life-button" data-life-action="close">保留记录</button><button type="button" class="life-button life-danger" data-life-action="confirm-delete">确认删除</button></div><p id="life-delete-status" class="life-status" role="status"></p></section></div>`);

    function render() {
      document.querySelectorAll('[data-life-range]').forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.lifeRange) === range)));
      $('life-timeline-title').textContent = '近 ' + range + ' 天时间线';
      const hasAny = Object.keys(entries()).length > 0;
      $('life-export').disabled = !hasAny;
      $('life-clear').disabled = !hasAny;
    }
    function appendTimeline(body, key) {
      const value = entry(key); if (!value) return;
      const meta = element('div', 'life-timeline-meta');
      meta.append(element('span', 'life-manual', '生活 · 手动填写'));
      const parts = [];
      if (value.sleepMinutes !== undefined) parts.push('睡眠 ' + duration(value.sleepMinutes));
      if (value.activityMinutes !== undefined) parts.push('活动 ' + value.activityMinutes + ' 分钟');
      if (parts.length) meta.append(element('p', '', parts.join(' · ')));
      if (value.note) meta.append(element('p', 'life-timeline-note', value.note));
      const actions = element('div', 'life-row-actions');
      for (const [action, label] of [['edit', '修改'], ['delete', '删除']]) { const button = element('button', 'life-text', label); button.type = 'button'; button.dataset.lifeAction = action; button.dataset.lifeDate = key; button.setAttribute('aria-label', `${label}${formatDate(key)}的生活记录`); actions.append(button); }
      meta.append(actions); body.append(meta);
    }
    function openModal(id) { dialogReturn = document.activeElement; $(id).hidden = false; document.body.classList.add('life-modal-open'); $(id).querySelector('button').focus(); }
    function closeModal() { document.querySelectorAll('.life-modal').forEach(modal => { modal.hidden = true; }); document.body.classList.remove('life-modal-open'); pendingDelete = null; if (dialogReturn?.isConnected) dialogReturn.focus(); else $('life-review-title').focus(); }
    function askDelete(key) {
      pendingDelete = key; $('life-delete-title').textContent = key === '*' ? '删除全部生活记录？' : `删除${formatDate(key)}的生活记录？`;
      $('life-delete-copy').textContent = '将删除相应的睡眠、运动、肤感和备注，无法撤销。原有的护理打卡与护理时的肤感自评会保留。';
      $('life-delete-status').textContent = ''; openModal('life-delete-modal');
    }
    document.addEventListener('click', (event) => {
      const rangeButton = event.target.closest('[data-life-range]');
      if (rangeButton) { range = Number(rangeButton.dataset.lifeRange) === 28 ? 28 : 7; $('life-review-status').textContent = ''; refresh(); }
      const button = event.target.closest('[data-life-action]'); if (!button) return;
      const action = button.dataset.lifeAction;
      if (action === 'edit') navigate(button.dataset.lifeDate);
      if (action === 'health') openModal('life-health-modal');
      if (action === 'close') closeModal();
      if (action === 'delete') askDelete(button.dataset.lifeDate);
      if (action === 'clear') askDelete('*');
      if (action === 'confirm-delete' && pendingDelete) {
        const next = { ...readAll() }; if (pendingDelete === '*') Object.keys(next).forEach(key => delete next[key]); else delete next[pendingDelete];
        if (!writeAll(next)) { $('life-delete-status').textContent = '暂时无法保存删除结果，请检查浏览器存储设置。'; return; }
        refresh(); closeModal(); $('life-review-status').textContent = '生活记录已删除，护理记录仍保留。';
      }
      if (action === 'export') {
        const data = { format: 'guyu-lifestyle-v1', exportedAt: new Date().toISOString(), records: entries() };
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' }));
        const link = document.createElement('a'); link.href = url; link.download = `谷雨生活记录-${today()}.json`; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
        $('life-review-status').textContent = '已生成导出文件；如浏览器打开预览，请用“分享”保存到文件。';
      }
    });
    document.querySelectorAll('.life-modal').forEach(modal => modal.addEventListener('click', event => { if (event.target === modal) closeModal(); }));
    document.addEventListener('keydown', event => {
      const modal = [...document.querySelectorAll('.life-modal')].find(el => !el.hidden); if (!modal) return;
      if (event.key === 'Escape') { event.preventDefault(); closeModal(); }
      if (event.key === 'Tab') {
        const focusable = [...modal.querySelectorAll('button,a[href]')].filter(el => !el.disabled), first = focusable[0], last = focusable[focusable.length - 1];
        if (event.shiftKey && (document.activeElement === first || !modal.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || !modal.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
      }
    });
    $('life-review-title').tabIndex = -1;
    return { render, appendTimeline, getEntry: entry, hasEntry: key => !!entry(key), getRange: () => range };
  }
  // Format interface copy only; user-authored notes retain their original punctuation.
  function applyTypography() {
    const excluded = 'script,style,textarea,input,.life-timeline-note,[data-user-copy]';
    function format(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (!node.parentElement?.closest(excluded) && node.nodeValue.includes('。')) node.nodeValue = node.nodeValue.replace(/。\s*/g, ' ').trimEnd();
      } else if (node.nodeType === Node.ELEMENT_NODE && !node.matches(excluded)) {
        for (const child of node.childNodes) format(child);
      }
    }
    format(document.body);
    new MutationObserver(changes => {
      for (const change of changes) {
        if (change.type === 'characterData') format(change.target);
        else for (const node of change.addedNodes) format(node);
      }
    }).observe(document.body, { childList: true, characterData: true, subtree: true });
  }
  window.GUYU_LIFESTYLE = { create, normalize, validDate, applyTypography, feelings: FEELINGS };
})();
