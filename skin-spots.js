(() => {
  'use strict';

  const regions = { left: '左脸颊', right: '右脸颊', tzone: 'T 区' };
  const feelings = { tight: '紧绷', dry: '干燥', dull: '暗沉' };

  function create({ screen, getDays, readDay, writeFeeling, productName }) {
    const map = screen.querySelector('#skin-spot-map');
    const stage = screen.querySelector('#camera-stage');
    const toggle = screen.querySelector('#camera-toggle');
    const targets = [...screen.querySelectorAll('[data-spot-side]')];
    const cameraTargets = targets.filter(button => stage.contains(button));
    const dialog = document.createElement('dialog');
    dialog.className = 'skin-spot-dialog';
    dialog.setAttribute('aria-labelledby', 'skin-spot-heading');
    dialog.innerHTML = '<div class="skin-spot-sheet"><header class="spot-sheet-head"><h2 id="skin-spot-heading"></h2><button type="button" class="round-button spot-close" aria-label="关闭肤感记录">×</button></header>' +
      '<form class="spot-form"><fieldset><legend></legend><div class="spot-options"></div></fieldset><button class="primary-btn spot-save" type="submit">保存</button><p class="spot-status" role="status"></p></form>' +
      '<section class="spot-history" aria-labelledby="spot-history-title"><h3 id="spot-history-title">最近 7 天</h3><div class="spot-history-summary"></div><ul class="spot-history-list"></ul></section></div>';
    screen.append(dialog);

    const find = selector => dialog.querySelector(selector);
    const form = find('form');
    const save = find('.spot-save');
    const status = find('.spot-status');
    const closeButton = find('.spot-close');
    const options = Object.entries(feelings).map(([value, name]) => {
      const option = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'skin-feeling';
      input.value = value;
      const text = document.createElement('span');
      text.textContent = name;
      option.append(input, text);
      find('.spot-options').append(option);
      return input;
    });
    let side, date, opener, aimedButton;

    function rowsFor(days, part) {
      return days.flatMap(day => {
        const care = readDay(day.key);
        const value = care.skinSpots?.[part];
        return Object.hasOwn(feelings, value) ? [{ ...day, value, care }] : [];
      });
    }

    function historyRow(row, newest) {
      const li = document.createElement('li');
      const label = document.createElement('time');
      label.dateTime = row.key;
      label.textContent = row.label;
      const feeling = document.createElement('strong');
      feeling.className = 'spot-record-feeling';
      feeling.textContent = feelings[row.value];
      li.append(label, feeling);
      if (row.key !== newest) {
        const edit = document.createElement('button');
        edit.type = 'button';
        edit.className = 'spot-edit';
        edit.textContent = '修改';
        edit.setAttribute('aria-label', '修改 ' + row.label + '的肤感');
        edit.addEventListener('click', () => {
          editDate(row);
          (options.find(input => input.checked) || options[0]).focus();
        });
        li.append(edit);
      }
      const care = ['am', 'pm'].flatMap(period => {
        if (!row.care[period]) return [];
        const label = period === 'am' ? '晨间' : '夜间';
        return [label + ' · ' + (productName(row.care[period + 'ProductId']) || '已记录护理')];
      });
      const note = document.createElement('p');
      note.textContent = care.length ? care.join(' / ') : '当天还没有护理记录';
      li.append(note);
      return li;
    }

    function observations(days,part){
      const areas = part==='tzone'?{forehead:'额头',nose:'鼻部',leftWing:'左鼻翼',rightWing:'右鼻翼'}:{[part]:regions[part]};
      return days.flatMap(day=>{
        const rows=readDay(day.key).skinObservations?.regions;
        if(!rows)return [];
        return Object.entries(areas).flatMap(([key,name])=>{
          const values=rows[key];
          const labels=Object.entries({dry:'干燥',tight:'紧绷',oil:'出油感'}).flatMap(([k,label])=>
            [0,1,2].includes(values?.[k])?[label+' '+['无','轻微','明显'][values[k]]]:[]);
          return labels.length?[day.label+' · '+name+' · '+labels.join(' / ')]:[];
        });
      });
    }
    function refresh() {
      const days = getDays();
      const history = Object.fromEntries(Object.keys(regions).map(part => [part, rowsFor(days, part)]));
      for (const button of targets) {
        const part = button.dataset.spotSide;
        const recent = history[part].length > 0 || observations(days,part).length > 0;
        button.classList.toggle('has-record', recent);
        button.setAttribute('aria-label', regions[part] + (recent ? '，有近期肤感记录' : '，记录肤感'));
      }
      if (!dialog.open) return;
      const rows = history[side];
      const summaries = Object.entries(feelings).flatMap(([value, name]) => {
        const count = rows.filter(row => row.value === value).length;
        if (!count) return [];
        const p = document.createElement('p');
        p.textContent = '过去 7 天，有 ' + count + ' 天标记了' + name;
        return [p];
      });
      for(const note of observations(days,side)){
        const el=document.createElement('p');
        el.textContent='镜头自评 · '+note;
        summaries.push(el);
      }
      if (!summaries.length) {
        const empty = document.createElement('p');
        empty.textContent = '这个部位最近 7 天还没有肤感记录';
        summaries.push(empty);
      }
      find('.spot-history-summary').replaceChildren(...summaries);
      find('.spot-history-list').replaceChildren(...rows.map(row => historyRow(row, days[0].key)));
    }

    function editDate(day) {
      date = day.key;
      const today = getDays()[0];
      find('legend').textContent = (date === today.key ? '今天 · ' : '') + day.label;
      const previous = readDay(date).skinSpots?.[side];
      for (const input of options) input.checked = input.value === previous;
      save.disabled = !options.some(input => input.checked);
      status.textContent = '';
    }

    function open(button) {
      if (dialog.open) return;
      pointRegion(null, 0);
      side = button.dataset.spotSide;
      opener = button;
      find('h2').textContent = regions[side];
      editDate(getDays()[0]);
      dialog.showModal();
      refresh();
      (options.find(input => input.checked) || options[0]).focus();
    }

    function showCamera(active) {
      stage.hidden = !active;
      map.hidden = active;
      toggle.textContent = active ? '返回脸部图' : '打开镜头';
      if (!active) { moveMarkers({}); pointRegion(null, 0); }
    }

    function cameraMarker(part) {
      return cameraTargets.find(button => button.dataset.spotSide === part && !button.hidden);
    }

    function pointRegion(part, progress) {
      const button = cameraMarker(part);
      if (aimedButton !== button) {
        aimedButton?.classList.remove('is-pointed');
        aimedButton = button;
        button?.classList.add('is-pointed');
      }
      button?.style.setProperty('--spot-progress', Math.round(progress * 360) + 'deg');
    }

    function openCameraRegion(part) {
      const button = cameraMarker(part);
      if (button && !stage.hidden) open(button);
    }

    function moveMarkers(poses) {
      for (const button of cameraTargets) {
        // Pose keys identify the person's regions. The projection already mirrors x.
        const point = poses[button.dataset.spotSide];
        button.hidden = stage.hidden || !point;
        if (!button.hidden) button.style.transform = 'translate3d(' + point.x + 'px,' + point.y + 'px,0) translate(-50%,-50%)';
      }
    }

    targets.forEach(button => button.addEventListener('click', () => open(button)));
    closeButton.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => {
      if (screen.classList.contains('active')) (opener?.getClientRects().length ? opener : toggle).focus();
      opener = null;
    });
    form.addEventListener('change', () => { save.disabled = false; status.textContent = ''; });
    form.addEventListener('submit', event => {
      event.preventDefault();
      const value = options.find(input => input.checked)?.value;
      if (!value) return;
      if (!writeFeeling(date, side, value)) {
        status.textContent = '这次没有存下，请重试';
        return;
      }
      refresh();
      status.textContent = '已保存 ' + regions[side] + ' · ' + feelings[value];
    });

    return { refresh, showCamera, moveMarkers, pointRegion, openCameraRegion,
      canPoint: () => !stage.hidden && !dialog.open,
      close: () => { if (dialog.open) dialog.close(); } };
  }

  window.GUYU_SKIN_SPOTS = { create, regions, feelings };
})();
