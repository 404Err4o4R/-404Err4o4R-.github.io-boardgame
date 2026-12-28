/* Spin & Tell (Game 12): isolated frontend; the room server owns the draw. */
(function () {
  const cats=["個人經歷","自我探索","日常生活","友情社交","戀愛感情","人生哲學","無厘頭","大膽私密"];
  const selected=new Set(cats.slice(0,-1));
  let rounds=20, lastKey="", lastQuestion="", draft="", previousRoom="";
  const palette=["#C5AFE8","#F8E5A1","#E5D8F8","#EAD5ED","#EDE6AE","#B9CEE9"];
  const $g=(s)=>document.querySelector(s);
  function setup(){
    const root=$g("#g12Section");
    if(!root)return;
    root.innerHTML=`<div class="label-row"><span>題庫分類</span><span class="label-hint">640 題 · 每類 80 題</span></div>
      <div class="filter-box g12-cats">${cats.map((c,i)=>`<button type="button" class="filter-chip g12-chip ${selected.has(c)?"active":""}" data-cat="${i}" aria-pressed="${selected.has(c)}">${c}</button>`).join("")}</div>
      <p class="notice g12-hint">大膽私密題預設不選取，按需要開啟。</p>
      <div class="label-row"><span>回合數</span></div>
      <div class="filter-box g12-cats">${[10,20,30,0].map(n=>`<button type="button" data-round="${n}" class="filter-chip g12-chip ${n===rounds?"active":""}" aria-pressed="${n===rounds}">${n?n+" 題":"無限"}</button>`).join("")}</div>
      <p class="notice g12-hint">2–6 人 · 不限時間 · 口頭或文字回答</p>`;
    root.querySelectorAll("[data-cat]").forEach(b=>b.onclick=()=>{
      const c=cats[+b.dataset.cat];
      if(selected.has(c)){if(selected.size===1)return;selected.delete(c);}else selected.add(c);
      setup();
    });
    root.querySelectorAll("[data-round]").forEach(b=>b.onclick=()=>{rounds=+b.dataset.round;setup()});
  }
  function reset(){lastKey="";lastQuestion="";draft="";previousRoom=""}
  function action(type, fields={}){
    const g=S.room?.gameState;
    if(!g||S.room.game!=="game12")return;
    send({type:"g12:"+type,matchId:g.matchId,seq:g.seq,...fields});
  }
  function players(room){
    const root=$g("#roomPanel"), g=room.gameState;
    const online=room.players.filter(p=>p.connected);
    root.innerHTML=`<div class="g12-side-head"><b>PLAYERS</b><span>${online.length} / 6 人</span></div>
      <div class="g12-list">${room.players.map((p,i)=>{
        const picked=g.phase==="answering"&&g.selectedId===p.id, served=g.served?.includes(p.id);
        return `<div class="g12-player ${picked?"g12-picked":""}">
          <span class="g12-avatar" style="--av:${palette[i%palette.length]}">${esc(Array.from(p.nickname||"玩家")[0])}</span>
          <div class="g12-person"><b>${esc(p.nickname)}</b><small>${p.id===room.hostId?"房主 · ":""}${p.id===S.playerId?"你":p.connected?"在線":"離線"}</small></div>
          <span class="g12-player-status">${!p.connected?"離線":picked?(g.done?"✓ 已完成":"回答中"):served?"✓ 已抽中":"待抽選"}</span>
        </div>`;
      }).join("")}</div>
      <p class="g12-fair">${online.length&&online.every(p=>g.served?.includes(p.id))?"所有在線玩家已抽中，下次重置。":"公平抽選 · 每人都被抽中一次後重置。"}</p>
      ${room.hostId===S.playerId&&g.phase!=="gameover"?'<button type="button" class="g12-btn g12-side-btn" data-g12-action="end">結束遊戲</button>':""}`;
    root.querySelector("[data-g12-action=end]")?.addEventListener("click",async()=>{
      const matchId=g.matchId;
      if(await askConfirm(lz("確定結束遊戲？","確定結束遊戲？"))&&S.room?.gameState?.matchId===matchId)action("end");
    });
  }
  function wheel(room,g){
    const ids=g.wheelIds||[], n=Math.max(1,ids.length), step=360/n;
    const segments=ids.length?ids.map((id,i)=>`${palette[i%palette.length]} ${i*step}deg ${(i+1)*step-1.1}deg,#FFFDF4 ${(i+1)*step-1.1}deg ${(i+1)*step}deg`).join(","):"#E5D8F8 0deg 360deg";
    const target=ids.indexOf(g.targetId);
    const angle=target<0?0:(360-target*step)%360, spinning=g.phase==="spinning";
    const elapsed=Math.max(0,Math.min(3200,Date.now()-(g.spinAt||Date.now())));
    const eligible=ids.filter(id=>g.served?.includes(id)).length;
    return `<div class="g12-wheel-wrap">
      <div class="g12-wheel-frame"><div class="g12-wheel ${spinning?"g12-spinning":""}" style="background:conic-gradient(from ${-step/2}deg,${segments});--stop:${1800+angle}deg;--delay:-${elapsed}ms;transform:rotate(${angle}deg)">
        ${ids.map((id,i)=>{
          const p=room.players.find(p=>p.id===id), used=g.served?.includes(id)&&g.selectedId!==id;
          return `<span class="g12-wheel-name ${used?"g12-used":""}" style="--a:${i*step}deg" title="${esc(p?.nickname||"玩家")}"><span>${esc(Array.from(p?.nickname||"玩家").slice(0,8).join(""))}</span><i></i></span>`;
        }).join("")}
      </div><span class="g12-pointer" aria-hidden="true"></span><span class="g12-hub" aria-hidden="true">✦</span></div>
      <div class="g12-wheel-note"><span class="g12-cycle-dots">${ids.map((_,i)=>`<i class="${i<eligible?"g12-filled":""}"></i>`).join("")}</span><span>本輪 ${eligible} / ${ids.length} 人已抽中</span></div>
    </div>`;
  }
  function render(g){
    const room=S.room, panel=$g("#gamePanel");
    if(!panel||!g.question)return;
    if(previousRoom!==room.code){reset();previousRoom=room.code;}
    const qkey=g.matchId+":"+g.seq;
    const isNew=qkey!==lastQuestion;
    if(isNew){draft="";lastQuestion=qkey;}
    const key=JSON.stringify([room.code,room.hostId,room.language,S.playerId,g,room.players.map(p=>[p.id,p.nickname,p.connected])]);
    if(key===lastKey&&panel.querySelector(".g12-root"))return;
    const oldInput=panel.querySelector("#g12Answer");
    const wasFocused=document.activeElement===oldInput&&!!oldInput;
    if(!isNew&&oldInput)draft=oldInput.value;
    lastKey=key;
    const host=room.hostId===S.playerId, speaker=room.players.find(p=>p.id===g.selectedId);
    const me=g.selectedId===S.playerId, answering=g.phase==="answering", spinning=g.phase==="spinning", over=g.phase==="gameover";
    const online=room.players.filter(p=>p.connected).length;
    const btn=(label,type,cls="",disabled=false)=>`<button type="button" data-g12-action="${type}" class="g12-btn ${cls}" ${disabled?"disabled":""}>${label}</button>`;
    const turn=over?`<div class="g12-turn-icon">✓</div><h3>分享完畢！</h3><p>已完成 ${g.completed} 個回合</p>`:
      answering?`<div class="g12-turn-icon">${g.done?"✓":"✦"}</div><div class="g12-eyebrow">${g.passed?"PASSED":g.done?"SHARED":"IT'S YOUR TURN"}</div>
        <h3>${me?lz("輪到你喇！","輪到你了！"):esc(speaker?.nickname||"玩家")}</h3>
        <p>${g.passed?"已略過回答":g.done?"已完成分享":!speaker?.connected?"玩家已離線，房主可換題重新抽人。":me?lz("可以口頭講，或者打字回答。","可以口頭分享，或輸入文字回答。"):lz("留心聽佢分享。","聆聽這位玩家的分享。")}</p>
        ${me&&!g.done?btn(lz("口頭分享完畢","口頭分享完畢"),"done","g12-primary")+btn("略過回答","pass","g12-plain"):""}`:
      `<div class="g12-turn-icon">${spinning?"⟳":"?"}</div><div class="g12-eyebrow">WHO'S NEXT?</div><h3>${spinning?"抽選中…":"下一個是誰？"}</h3>
        <p>${spinning?"轉盤正在抽選。":online<2?"至少需要兩位在線玩家。":host?"轉動轉盤，決定回答者。":"等待房主轉動轉盤。"}</p>
        ${btn("⟳ &nbsp; SPIN","spin","g12-primary",!host||spinning||online<2)}`;
    panel.innerHTML=`<div class="g12-root">
      <div class="g12-head"><h1>輪到你了<span>Spin &amp; Tell</span></h1><div class="g12-head-right">
        <div class="g12-round">ROUND <strong>${g.round}</strong> / ${g.totalRounds||"∞"}</div>
        <div class="g12-progress"><i style="width:${g.totalRounds?Math.min(g.round/g.totalRounds,1)*100:100}%"></i></div>
        ${host&&!over?`<button class="g12-language" data-g12-action="language" type="button" aria-label="切換房間題目語言">${room.language==="zh"?"繁中 → 粵語":"粵語 → 繁中"}</button>`:`<span class="g12-lang-label">${room.language==="zh"?"繁中":"粵語"}</span>`}
      </div></div>
      ${over?`<div class="g12-turn g12-over" aria-live="polite">${turn}</div>`:`<div class="g12-question ${isNew?"g12-flip":""}"><span class="g12-category">${esc(g.question.category)}</span><h2>${esc(g.question.text)}</h2></div>
      <div class="g12-play-area">${wheel(room,g)}<div class="g12-turn" aria-live="polite">${turn}</div></div>
      ${answering&&me&&!g.done?`<div class="g12-answer-box"><label for="g12Answer">文字回答（也可以口頭分享）</label><textarea id="g12Answer" maxlength="500" placeholder="在這裡分享你的想法…"></textarea>${btn("送出回答","answer","g12-purple",!draft.trim())}</div>`:""}
      ${answering&&g.answer?`<div class="g12-answer-display"><small>${esc(speaker?.nickname||"玩家")} · 回答</small><p>${esc(g.answer)}</p></div>`:""}
      <div class="g12-actions">${btn("↻ &nbsp; 跳過問題","skip","g12-secondary",!host||spinning)}${btn("下一題 &nbsp; →","next","g12-primary",!host||!answering)}</div>
      <p class="g12-actions-note">${host?"不限時 · 跳過問題不會扣除回合":"等待房主操作 · 不限時"}</p>`}</div>`;
    const input=panel.querySelector("#g12Answer");
    if(input){
      input.value=draft;
      const submit=panel.querySelector("[data-g12-action=answer]");
      input.addEventListener("input",()=>{draft=input.value;submit.disabled=!draft.trim();});
      if(wasFocused){input.focus();input.setSelectionRange(draft.length,draft.length);}
    }
    panel.querySelectorAll("[data-g12-action]").forEach(b=>b.onclick=()=>{
      const type=b.dataset.g12Action;
      if(type==="answer"){if(draft.trim())action("answer",{text:draft.trim()});}
      else if(type==="language")action(type,{language:room.language==="zh"?"yue":"zh"});
      else action(type);
    });
  }
  window.G12UI={setup,reset,categories:()=>cats.filter(c=>selected.has(c)),rounds:()=>rounds,players,render};
})();
