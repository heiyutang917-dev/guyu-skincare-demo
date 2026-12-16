(() => {
  'use strict';
  const journal = [
    '.diary-primary', '.diary-head > button', '#diary-dates [data-week]',
    '#diary-dates .d-date-line [data-day]', '.d-week button[aria-pressed=true]',
    '#flow-head > button', '.d-product > button', '.d-quick > button'
  ].join(',');
  const selector = journal + ',.ai-suggestions button,.ai-dock-button,.mobile-nav,.slide-entry,.slide-thumb,.welcome-history,.primary-btn,.secondary-btn,.catalog-select,.camera-toggle,.journey-bar button,.catalog-filters button,.choice-row button,.camera-zones button,.rating-options button,.life-button,.life-round,.life-feelings button,.life-modal-close,.mechanism-controls button:not(#mechanism-replay)';
  const nav = document.querySelector('.mobile-nav');
  const lens = document.createElement('span'); lens.className = 'glass-nav-lens'; lens.setAttribute('aria-hidden', 'true'); nav?.prepend(lens);
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const opaque = matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)');
  const light = navigator.deviceMemory <= 2 || navigator.hardwareConcurrency <= 2;
  document.documentElement.classList.toggle('glass-lite', light);
  let lensFrame = 0, glintFrame = 0, glintTarget, pressed, pendingPointer;
  let previousLeft, previousWidth, glide;
  const quiet = () => light || reduceMotion.matches || opaque.matches;

  // Only inspect added subtrees. Read positions before writing classes.
  function decorate(roots) {
    const controls = new Set();
    for (const root of roots) {
      if (!root.isConnected) continue;
      if (root.matches(selector)) controls.add(root);
      if (root.childElementCount) root.querySelectorAll(selector).forEach(el => controls.add(el));
    }
    const batch = [];
    for (const el of controls) {
      if (!el.classList.contains('guyu-glass')) batch.push([el, getComputedStyle(el).position === 'static']);
    }
    for (const [el, local] of batch) {
      if (local) el.classList.add('glass-local');
      el.classList.add('guyu-glass');
    }
  }

  // The tab remains the hit target. Only the decorative lens moves.
  function updateLens() {
    lensFrame = 0;
    const active = nav?.querySelector('button[aria-current="page"]');
    if (!active || !nav.offsetWidth) {
      glide?.cancel();
      previousLeft = undefined;
      lens.hidden = true;
      return;
    }
    const left = active.offsetLeft, width = active.offsetWidth;
    const animate = !quiet() && window.DOMMatrixReadOnly && lens.animate && previousLeft !== undefined &&
      Math.abs(previousWidth - width) <= 1 && previousLeft !== left;
    if (previousLeft === left && previousWidth === width) return;
    // On a quick reversal continue from the actual interpolated position.
    const start = animate ? getComputedStyle(lens).transform : null;
    glide?.cancel();
    nav.style.setProperty('--nav-lens-left', left + 'px');
    nav.style.setProperty('--nav-lens-width', width + 'px');
    lens.hidden = false;
    previousLeft = left;
    previousWidth = width;
    if (!animate || start === 'none') return;
    const from = new DOMMatrixReadOnly(start).m41;
    const at = k => 'translateX(' + (from + (left - from) * k) + 'px)';
    glide = lens.animate([
      { transform: start, easing:'ease-in' },
      { transform: at(.43) + ' scale(1.13,.94)', offset:.32, easing:'ease-out' },
      { transform: at(1.017) + ' scale(.975,1.025)', offset:.76, easing:'ease-in-out' },
      { transform: at(1) }
    ], { duration:345 });
  }
  function schedule() {
    if (!lensFrame) lensFrame = requestAnimationFrame(updateLens);
  }

  function clearGlint() {
    if (!glintTarget) return;
    glintTarget.classList.remove('glass-lit');
    glintTarget.style.removeProperty('--glass-x');
    glintTarget.style.removeProperty('--glass-y');
    glintTarget = null;
  }
  function setGlint() {
    glintFrame = 0;
    const point = pendingPointer;
    pendingPointer = null;
    if (!point || quiet()) return;
    const { target, x, y } = point;
    if (target !== glintTarget) clearGlint();
    if (!target?.isConnected) return;
    const rect = target.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const pct = n => Math.max(0, Math.min(100, n * 100)).toFixed(1) + '%';
    glintTarget = target;
    target.style.setProperty('--glass-x', pct((x - rect.left) / rect.width));
    target.style.setProperty('--glass-y', pct((y - rect.top) / rect.height));
    target.classList.add('glass-lit');
  }
  function follow(event) {
    if (quiet() || !event.isPrimary) return;
    const target = event.target.closest?.('.guyu-glass:not(:disabled):not(.cover-today)');
    if (!target && !glintTarget && !pendingPointer) return;
    pendingPointer = { target, x:event.clientX, y:event.clientY };
    if (!glintFrame) glintFrame = requestAnimationFrame(setGlint);
  }
  function release() {
    pressed?.classList.remove('glass-down');
    pressed = pendingPointer = null;
    cancelAnimationFrame(glintFrame);
    glintFrame = 0;
    clearGlint();
  }
  function press(event) {
    release();
    const target = event.target.closest?.('button.guyu-glass:enabled');
    if (target) { pressed = target; target.classList.add('glass-down'); }
  }
  document.addEventListener('pointermove', follow, { passive:true });
  document.addEventListener('pointerdown', event => {
    if (!event.isPrimary) return;
    press(event);
    follow(event);
  }, { passive:true });
  for (const type of ['pointerup','pointercancel']) {
    document.addEventListener(type, event => { if (event.isPrimary) release(); }, { passive:true, capture:true });
  }
  document.addEventListener('pointerout', event => { if (!event.relatedTarget) release(); }, { passive:true });
  document.addEventListener('keydown', event => {
    if (!event.repeat && ['Enter',' '].includes(event.key)) press(event);
  });
  document.addEventListener('keyup', event => { if (['Enter',' '].includes(event.key)) release(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });
  window.addEventListener('blur', release);
  window.addEventListener('resize', schedule, { passive:true });
  if (nav && window.ResizeObserver) new ResizeObserver(schedule).observe(nav);
  if (nav) new MutationObserver(schedule).observe(nav, { subtree:true, attributes:true, attributeFilter:['aria-current'] });
  new MutationObserver(changes => {
    const roots = new Set();
    for (const change of changes) {
      for (const node of change.addedNodes) if (node.nodeType === 1) roots.add(node);
    }
    if (roots.size) decorate(roots);
  }).observe(document.body, { childList:true, subtree:true });
  for (const query of [reduceMotion, opaque]) {
    const reset = () => { release(); glide?.cancel(); };
    if (query.addEventListener) query.addEventListener('change', reset);
    else query.addListener(reset);
  }
  // The normal path is the CSS bevel (including iOS). On desktop Chromium
  // displace only the outer 8px of the backdrop, never the icons or labels.
  function addDockOptics() {
    if (!nav || light || !window.chrome || !matchMedia('(pointer:fine)').matches ||
        !window.CSS?.supports('backdrop-filter', 'url("#guyu-rim") blur(1px)')) return;
    const map = document.createElement('canvas');
    const w = map.width = 270, h = map.height = 68, r = h / 2;
    const ctx = map.getContext('2d');
    if (!ctx) return;
    const pixels = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x - Math.max(r, Math.min(x, w - r)), dy = y - r;
        const length = Math.hypot(dx, dy), depth = r - length;
        const bend = depth > 0 && depth < 8 ? 120 * Math.sin(Math.PI * depth / 8) / length : 0;
        const i = 4 * (y * w + x);
        pixels.data[i] = 128 - dx * bend;
        pixels.data[i + 1] = 128 - dy * bend;
        pixels.data[i + 3] = 255;
      }
    }
    ctx.putImageData(pixels, 0, 0);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden','true');
    svg.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
    svg.innerHTML = '<defs><filter id="guyu-rim" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">' +
      '<feImage preserveAspectRatio="none" width="100%" height="100%" result="field"/>' +
      '<feDisplacementMap in="SourceGraphic" in2="field" scale="14" xChannelSelector="R" yChannelSelector="G"/></filter></defs>';
    svg.querySelector('feImage').setAttribute('href', map.toDataURL());
    document.body.append(svg);
    nav.classList.add('glass-optics');
  }
  addDockOptics();
  decorate([document.body]);
  schedule();
})();
