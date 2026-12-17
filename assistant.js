(() => {
  'use strict';
  const labels = { comfortable: '状态平稳', dry: '有些干燥', irritated: '刺痛 / 明显泛红' };
  // Only addresses from the published static configuration are trusted.
  // Probe without a question, then POST exactly once, even after a timeout.
  function transport({endpoint, relay}) {
    const routes = [{url:endpoint, name:'主线路'}];
    if (relay && relay !== endpoint && /^https:\/\/[a-z\d.-]+$/i.test(relay))
      routes.push({url:relay, name:'备用线路', bridge:true});
    const options = {credentials:'omit', referrerPolicy:'no-referrer', cache:'no-store', redirect:'error'};
    let lastFailure;
    const unavailable = routes.length === 2 ? '两条线路均未连通' : '主线路未连通';
    const failure = (message, network=false) => Object.assign(new Error(message), {network});
    function serviceError(data, status) {
      const message = typeof data?.error === 'string' && /^[\u4e00-\u9fff][\u4e00-\u9fff，。、 \d]{1,60}$/.test(data.error)
        ? data.error : ({400:'请检查产品和问题长度',403:'当前网站未获授权',429:'提问次数已达上限，请稍后重试',504:'模型回答超时，请重试'}[status] || '答疑服务暂不可用');
      return failure(message);
    }
    async function probe(route, signal) {
      const res = await fetch(route.url + '/api/status', {...options,signal});
      const body = await res.json();
      if (!res.ok) throw serviceError(body,res.status);
      if (body?.provider !== 'DeepSeek' || body.configured !== true ||
          (route.bridge && body.bridge !== 'guyu-v1')) throw failure(route.name+'配置异常');
      return route;
    }
    async function connect(signal) {
      const group = new AbortController();
      const cancel = () => group.abort();
      if (signal.aborted) throw failure('已取消');
      signal.addEventListener('abort', cancel, {once:true});
      const timer = setTimeout(cancel, 7000);
      try {
        return await new Promise((resolve,reject) => {
          let remaining = routes.length, serviceFailure, fallback;
          const finish = () => {
            if (fallback && !signal.aborted) resolve(fallback);
            else reject(serviceFailure || failure(unavailable,true));
          };
          group.signal.addEventListener('abort', finish, {once:true});
          for (const route of routes) {
            probe(route,group.signal).then(ok => {
              // On a manual retry prefer a different healthy route if the
              // previous POST failed, even when its status GET was fast.
              if (route !== lastFailure || routes.length === 1) resolve(ok);
              else fallback = ok;
            }, err => {
              if (err.network === false) serviceFailure = err;
            }).finally(() => { if (!--remaining) finish(); });
          }
        });
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        cancel();
      }
    }
    async function ask(payload, signal, onReady) {
      const route = await connect(signal);
      if (signal.aborted) throw failure('已取消');
      onReady?.();
      const post = new AbortController();
      const cancel = () => post.abort();
      signal.addEventListener('abort',cancel,{once:true});
      const timer = setTimeout(cancel,30000);
      try {
        // The relay converts a CORS-safelisted body back to JSON internally.
        const type = route.bridge ? 'text/plain;charset=UTF-8' : 'application/json';
        const res = await fetch(route.url + '/api/ask', {...options,method:'POST',
          headers:{'Content-Type':type}, signal:post.signal, body:JSON.stringify(payload)});
        const data = await res.json();
        if (!res.ok) throw serviceError(data,res.status);
        if (data?.provider !== 'DeepSeek' || typeof data.answer !== 'string' || !data.answer.trim())
          throw failure('没有收到完整回答，请重试');
        lastFailure = null;
        return data;
      } catch (err) {
        if (signal.aborted || err.network === false) throw err;
        lastFailure = route;
        throw failure(post.signal.aborted ? '已连接，等待回答超时' : route.name+'未能返回回答',true);
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort',cancel);
      }
    }
    return {connect,ask};
  }
  function create({ product, feelings, navigate }) {
    document.querySelector('.main-content').insertAdjacentHTML('beforeend', `
      <section class="page assistant-page" id="page-assistant" aria-labelledby="assistant-title">
        <div class="focus-header"><button type="button" class="round-button" data-focus-back aria-label="返回">‹</button><h1 id="assistant-title">知肤答疑</h1><span style="width:44px"></span></div>
        <div class="assistant-scroll" id="assistant-scroll">
          <div class="ai-product-hero"><img id="ai-product-image" alt=""><div><h2 id="ai-product-name"></h2><span id="ai-product-effects"></span><button type="button" class="ai-change" id="ai-change-product">更换产品 ↗</button></div></div>
          <details class="ai-facts"><summary>产品资料 <span>＋</span></summary><p id="ai-product-facts"></p><small id="ai-product-pending"></small><a id="ai-product-source" target="_blank" rel="noopener">品牌资料 ↗</a></details>
          <div class="ai-conversation" id="ai-conversation" role="log" aria-label="与知肤助手的对话" aria-live="polite"></div>
          <div class="ai-suggestions"><button type="button" data-ai-question="这款产品的公开核心成分分别有什么作用？">核心成分</button><button type="button" data-ai-question="这款产品怎样使用，需要注意什么？">怎么用</button><button type="button" data-ai-question="请结合我选择分享的肤感记录，解释护理时要注意什么；没有记录时请先问我">结合肤感</button></div>
        </div>
        <div class="ai-compose-area"><div class="ai-options"><label class="ai-share"><input id="ai-share-feelings" type="checkbox"> 分享近 7 天肤感 <span id="ai-feeling-count"></span></label><details class="ai-context"><summary>说明与连接</summary><button type="button" id="ai-test">检查连接</button><p id="ai-context-preview"></p><small>谷雨知肤助手 · 参赛原型<br>DeepSeek 处理上述信息，不自动发送照片或健康档案。回答仅供参考，不能代替诊断</small></details></div><form id="ai-form" class="ai-composer"><label class="sr-only" for="ai-question">输入护理问题</label><textarea id="ai-question" rows="1" maxlength="800" placeholder="问问这款产品" enterkeyhint="send"></textarea><button type="submit" id="ai-send" aria-label="发送问题" disabled>↑</button><button type="button" id="ai-cancel" aria-label="取消回答" hidden>×</button></form><p id="ai-status" role="status"></p><button type="button" id="ai-check" hidden>检查连接</button></div>
      </section>`);
    const $ = id => document.getElementById(id);
    let current,controller,history=[];
    const {connect,ask}=transport(window.GUYU_AI_CONFIG);
    const page=$('page-assistant'), inputBox=$('ai-question'), vv=window.visualViewport;
    let frame, checking;
    function viewport(){
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>{
        if(!page.classList.contains('active') || (vv && vv.scale>1.01))return;
        const h=vv?.height || innerHeight;
        page.style.setProperty('--assistant-viewport',h+'px');
        page.style.setProperty('--assistant-top',(vv?.offsetTop || 0)+'px');
        page.classList.toggle('editing',document.activeElement===inputBox);
      });
    }
    for(const event of ['scroll','resize'])vv?.addEventListener(event,viewport);
    window.addEventListener('resize',viewport);
    inputBox.addEventListener('focus',()=>{
      page.querySelector('.ai-context').open=false;
      viewport();
    });
    inputBox.addEventListener('blur',viewport);
    function resetCheck(){
      checking?.abort();
      checking=null;
      $('ai-check').hidden=true;
      $('ai-check').disabled=false;
      page.querySelector('.ai-bubble.local')?.remove();
    }
    $('ai-test').onclick=()=>{
      if(controller||checking)return;
      page.querySelector('.ai-context').open=false;
      $('ai-check').hidden=false;
      $('ai-check').click();
    };
    $('ai-check').onclick=async()=>{
      const test=checking=new AbortController();
      $('ai-check').disabled=true;
      $('ai-status').textContent='正在检查连接…';
      try{
        const route=await connect(test.signal);
        if(checking===test)$('ai-status').textContent=route.name+'可用，请发送问题';
      }catch(err){
        if(checking===test)$('ai-status').textContent=err.message;
      }finally{
        if(checking===test){checking=null;$('ai-check').disabled=false;}
      }
    };
    function localInfo(message){
      const p=product();
      if(window.GUYU_SKIN.profile(p).pending)return;
      let value;
      if(/保湿/.test(message)&&!p.effects.some(x=>x.includes('保湿')))
        value='产品资料未单列保湿，无法据此确认保湿效果';
      else if(/用法|怎么用|怎样使用|顺序/.test(message))value=p.use;
      else if(/成分|配方/.test(message))value=p.ingredients.join('、');
      else value=p.effects.join('、');
      if(value)bubble('local',p.short+' · '+value);
    }
    $('ai-change-product').onclick = () => navigate('products');
    function updateContext() {
      const rows = feelings(), shared = $('ai-share-feelings').checked;
      $('ai-feeling-count').textContent = rows.length ? `${rows.length} 天` : '暂无记录';
      $('ai-context-preview').textContent = `产品：${product()?.short || '未选择'}\n本次问题与本页最近 3 轮对话\n` + (!shared ? '肤感：不发送' : !rows.length ? '肤感：没有可用记录' : rows.map(row => `${row.date}：${[labels[row.feeling], row.dry === undefined ? '' : `干燥 ${row.dry}/4`, row.dull === undefined ? '' : `暗沉 ${row.dull}/4`].filter(Boolean).join('、')}`).join('\n'));
    }

    function controls(){
      $('ai-test').disabled=!!controller;
      $('ai-send').disabled=!!controller||!$('ai-question').value.trim();
      $('ai-send').hidden=!!controller;
      $('ai-cancel').hidden=!controller;
      $('ai-question').readOnly=$('ai-share-feelings').disabled=!!controller;
      document.querySelectorAll('[data-ai-question]').forEach(b=>b.disabled=!!controller);
    }
    function cancel(){
      resetCheck();controller?.abort();controller=null;controls();
      $('ai-status').textContent='';
    }
    $('ai-cancel').onclick = cancel;
    $('ai-share-feelings').onchange = () => { history = []; updateContext(); };
    $('ai-question').addEventListener('input', controls);
    $('ai-question').addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); $('ai-send').click(); } });
    document.querySelectorAll('[data-ai-question]').forEach(button => button.onclick = () => { $('ai-question').value = button.dataset.aiQuestion; controls(); $('ai-question').focus({preventScroll:true}); });
    function bubble(role, value) { const node = document.createElement('div'); node.className = 'ai-bubble ' + role; const label = document.createElement('small'); label.textContent = role === 'local' ? '本地产品资料 · 非 AI 回答' : role === 'user' ? '你' : '知肤助手 · DeepSeek'; const text = document.createElement('p'); text.textContent = value.replace(/。/g, '\n'); node.append(label, text); $('ai-conversation').append(node);return node; }

    $('ai-form').onsubmit=async e=>{
      e.preventDefault();
      const input=$('ai-question'),message=input.value.trim();
      if(!message||controller)return;
      resetCheck();
      input.blur();
      page.querySelector('.ai-facts').open=false;
      page.querySelector('.ai-context').open=false;
      const run=controller=new AbortController();
      controls();updateContext();
      const user=bubble('user',message);
      $('assistant-scroll').scrollTop=$('assistant-scroll').scrollHeight;
      $('ai-status').textContent='正在连接…';
      try{
        const data=await ask({message,productId:product().id,feelings:$('ai-share-feelings').checked?feelings():[],history},run.signal,()=>{$('ai-status').textContent='正在整理回答…';});
        if(controller!==run)return;
        const reply=bubble('assistant',data.answer);
        if(/^https:\/\/(www\.)?guyu\.com\.cn\//.test(data.source)){
          const a=document.createElement('a');a.href=data.source;a.target='_blank';a.rel='noopener noreferrer';
          a.textContent='品牌资料 ↗';a.style.color='inherit';reply.append(a);
        }
        history=[...history,{role:'user',content:message},{role:'assistant',content:data.answer.slice(0,1000)}].slice(-6);
        input.value='';$('ai-status').textContent='';
        $('assistant-scroll').scrollTop=$('assistant-scroll').scrollHeight;
      }catch(err){
        user.remove();
        if(controller===run){
          $('ai-status').textContent=err.network===undefined?'答疑服务暂不可用':err.message;
          $('ai-check').hidden=!err.network;
          localInfo(message);
          $('assistant-scroll').scrollTop=$('assistant-scroll').scrollHeight;
        }
      }finally{if(run.signal.aborted)user.remove();if(controller===run){controller=null;controls();}}
    };
    function render() {
      const p = product(); if (!p) return;
      if (current !== p.id) { cancel(); history = []; $('ai-question').value=''; $('ai-conversation').querySelectorAll('.ai-bubble').forEach(node => node.remove()); $('ai-share-feelings').checked = false; current = p.id; }
      $('ai-product-name').textContent = p.short; $('ai-product-image').src = p.image; $('ai-product-image').alt = p.short;
      $('ai-product-effects').textContent = p.effects.slice(0, 2).join(' · ');
      const pending = window.GUYU_SKIN.profile(p).pending;
      $('ai-product-facts').textContent = (pending ? '这款产品的资料正在复核，专属成分与作用解释暂不展示' : `${p.ingredients.join('、')}\n${p.mechanism}\n${p.use}`).replace(/。/g, '\n');
      $('ai-product-pending').textContent = pending ? '请以产品包装与品牌最新说明为准' : '依据品牌公开资料整理，并非完整配方';
      $('ai-product-source').href = p.source;
      updateContext(); controls(); viewport();
    }

    return {render,leave:cancel,provider:()=> 'DeepSeek',
      rankReport:async(productId,message,signal)=>(await ask({productId,message,rank:true},signal)).answer};
  }
  window.GUYU_ASSISTANT={create};
})();
