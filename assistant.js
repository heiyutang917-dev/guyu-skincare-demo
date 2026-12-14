(() => {
  'use strict';
  const labels = { comfortable: '状态平稳', dry: '有些干燥', irritated: '刺痛 / 明显泛红' };
  function create({ product, feelings, navigate }) {
    document.querySelector('.main-content').insertAdjacentHTML('beforeend', `
      <section class="page assistant-page" id="page-assistant" aria-labelledby="assistant-title">
        <div class="focus-header"><button type="button" class="round-button" data-focus-back aria-label="返回">‹</button><h1 id="assistant-title">知肤答疑</h1><span style="width:44px"></span></div>
        <div class="assistant-scroll" id="assistant-scroll">
          <div class="ai-product-hero"><img id="ai-product-image" alt=""><div><span class="ai-eyebrow">围绕你的这一款</span><h2 id="ai-product-name"></h2><span id="ai-product-effects"></span><button type="button" class="ai-change" id="ai-change-product">更换产品 ↗</button></div></div>
          <details class="ai-facts"><summary>先看看产品资料 <span>＋</span></summary><p id="ai-product-facts"></p><small id="ai-product-pending"></small><a id="ai-product-source" target="_blank" rel="noopener">品牌资料 ↗</a></details>
          <div class="ai-conversation" id="ai-conversation" role="log" aria-label="与知肤助手的对话" aria-live="polite"><div class="ai-intro"><span class="ai-spark" aria-hidden="true">✧</span><h2>这一款，你想了解什么</h2><p>看懂成分，也照顾真实的肤感</p></div></div>
          <div class="ai-suggestions"><button type="button" data-ai-question="这款产品的公开核心成分分别有什么作用？">成分如何起作用</button><button type="button" data-ai-question="这款产品怎样使用，需要注意什么？">怎么用更合适</button><button type="button" data-ai-question="请结合我选择分享的肤感记录，解释护理时要注意什么；没有记录时请先问我">结合我的肤感</button></div>
        </div>
        <div class="ai-compose-area"><div class="ai-connection-line"><span>谷雨知肤助手 · 参赛原型</span></div><label class="ai-share"><input id="ai-share-feelings" type="checkbox"> 使用最近 7 天肤感 <span id="ai-feeling-count"></span></label><details class="ai-context"><summary>本次会发送哪些信息</summary><p id="ai-context-preview"></p><small>不自动发送照片、睡眠、HRV、运动或生活备注<br>你在问题中主动输入的内容也会发送</small></details><form id="ai-form" class="ai-composer"><label class="sr-only" for="ai-question">输入护理问题</label><textarea id="ai-question" rows="1" maxlength="800" placeholder="想了解这款产品的什么" enterkeyhint="send"></textarea><button type="submit" id="ai-send" aria-label="发送问题" disabled>↑</button><button type="button" id="ai-cancel" aria-label="取消回答" hidden>×</button></form><p id="ai-status" role="status">问题与选定信息由 DeepSeek 处理</p><span class="ai-disclaimer">AI 回答供护理参考，不能代替诊断</span></div>
      </section>`);
    const $ = id => document.getElementById(id);
    let current,controller,history=[];
    const base=window.GUYU_AI_CONFIG.endpoint;
    function viewport() { if (document.body.dataset.screen === 'assistant') $('page-assistant').style.setProperty('--assistant-viewport', `${window.visualViewport?.height || window.innerHeight}px`); }
    window.visualViewport?.addEventListener('resize', viewport);
    $('ai-change-product').onclick = () => navigate('products');
    function updateContext() {
      const rows = feelings(), shared = $('ai-share-feelings').checked;
      $('ai-feeling-count').textContent = rows.length ? `${rows.length} 天` : '暂无记录';
      $('ai-context-preview').textContent = `产品：${product()?.short || '未选择'}\n本次问题与本页最近 3 轮对话\n` + (!shared ? '肤感：不发送' : !rows.length ? '肤感：没有可用记录' : rows.map(row => `${row.date}：${[labels[row.feeling], row.dry === undefined ? '' : `干燥 ${row.dry}/4`, row.dull === undefined ? '' : `暗沉 ${row.dull}/4`].filter(Boolean).join('、')}`).join('\n'));
    }

    function controls(){
      $('ai-send').disabled=!!controller||!$('ai-question').value.trim();
      $('ai-send').hidden=!!controller;
      $('ai-cancel').hidden=!controller;
      $('ai-question').readOnly=$('ai-share-feelings').disabled=!!controller;
      document.querySelectorAll('[data-ai-question]').forEach(b=>b.disabled=!!controller);
    }
    function cancel(){
      controller?.abort();controller=null;controls();
      $('ai-status').textContent='问题与选定信息由 DeepSeek 处理';
    }
    $('ai-cancel').onclick = cancel;
    $('ai-share-feelings').onchange = () => { history = []; updateContext(); };
    $('ai-question').addEventListener('input', controls);
    $('ai-question').addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); $('ai-form').requestSubmit(); } });
    document.querySelectorAll('[data-ai-question]').forEach(button => button.onclick = () => { $('ai-question').value = button.dataset.aiQuestion; controls(); $('ai-question').focus(); });
    function bubble(role, value) { const node = document.createElement('div'); node.className = 'ai-bubble ' + role; const label = document.createElement('small'); label.textContent = role === 'user' ? '你' : '知肤助手 · DeepSeek'; const text = document.createElement('p'); text.textContent = value.replace(/。/g, '\n'); node.append(label, text); $('ai-conversation').append(node);return node; }

    async function ask(payload,signal){
      const run=new AbortController(),stop=()=>run.abort();
      const timer=setTimeout(stop,26000);
      signal?.addEventListener('abort',stop,{once:true});
      try{
        const res=await fetch(base+'/api/ask',{method:'POST',headers:{'Content-Type':'application/json'},
          credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',signal:run.signal,body:JSON.stringify(payload)});
        const data=await res.json();
        if(!res.ok||data.provider!=='DeepSeek'||!data.answer?.trim())throw new Error(data.error||'答疑服务暂不可用');
        return data;
      }finally{clearTimeout(timer);signal?.removeEventListener('abort',stop);}
    }
    $('ai-form').onsubmit=async e=>{
      e.preventDefault();
      const input=$('ai-question'),message=input.value.trim();
      if(!message||controller)return;
      const run=controller=new AbortController();
      controls();updateContext();
      const user=bubble('user',message);
      $('ai-status').textContent='正在整理回答…';
      try{
        const data=await ask({message,productId:product().id,feelings:$('ai-share-feelings').checked?feelings():[],history},run.signal);
        if(controller!==run)return;
        const reply=bubble('assistant',data.answer);
        if(/^https:\/\/(www\.)?guyu\.com\.cn\//.test(data.source)){
          const a=document.createElement('a');a.href=data.source;a.target='_blank';a.rel='noopener noreferrer';
          a.textContent='品牌资料 ↗';a.style.color='inherit';reply.append(a);
        }
        history=[...history,{role:'user',content:message},{role:'assistant',content:data.answer.slice(0,1000)}].slice(-6);
        input.value='';$('ai-status').textContent='可以继续追问';
        $('assistant-scroll').scrollTop=$('assistant-scroll').scrollHeight;
      }catch(err){
        user.remove();
        if(controller===run){
          $('ai-status').textContent=(err.name==='AbortError'?'回答超时':/^[\u4e00-\u9fff]/.test(err.message)?err.message:'服务暂不可用，请检查网络')+' · 再次发送可重试';
          document.querySelector('.ai-facts').open=true;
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
