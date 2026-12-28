import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
const code=readFileSync(new URL("../spin-and-tell-ui.js",import.meta.url),"utf8");
class Element{
  constructor(){this.innerHTML="";this.value="";this.dataset={};this.disabled=false;}
  querySelectorAll(sel){
    if(sel==="[data-g12-action]")return [...this.innerHTML.matchAll(/<button[^>]*data-g12-action="([^"]+)"[^>]*>/g)].map(m=>Object.assign(new Element(),{dataset:{g12Action:m[1]},disabled:m[0].includes("disabled")}));
    if(sel==="[data-round]"||sel==="[data-cat]")return [];
    return [];
  }
  querySelector(sel){
    if(sel===".g12-root")return this.innerHTML.includes('class="g12-root"')?this:null;
    if(sel==="#g12Answer"){
      if(!this.innerHTML.includes('id="g12Answer"'))return null;
      return this.answer??=new Element();
    }
    return this.querySelectorAll("[data-g12-action]").find(e=>sel.includes(e.dataset.g12Action))||null;
  }
  addEventListener(type,fn){this[type]=fn}
  focus(){}
  setSelectionRange(){}
}
test("UI host, guest, answer escape, settings and phase rendering",()=>{
  const elements={"#gamePanel":new Element(),"#roomPanel":new Element(),"#g12Section":new Element()};
  const room={game:"game12",code:"A12345",hostId:"a",language:"zh",players:[{id:"a",nickname:"<Host>",connected:true},{id:"b",nickname:"Guest",connected:true}]};
  const S={room,playerId:"a"},sent=[];
  const ctx=vm.createContext({window:{},document:{querySelector:s=>elements[s],activeElement:null},S,esc:v=>String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])),lz:(y,z)=>z,send:m=>sent.push(m),askConfirm:async()=>true,Date,console});
  vm.runInContext(code,ctx);const ui=ctx.window.G12UI;
  ui.setup();assert(elements["#g12Section"].innerHTML.includes("640 題"));
  assert.equal(ui.categories().length,7);assert.equal(ui.rounds(),20);
  const g={phase:"question",matchId:"M",seq:1,round:1,totalRounds:20,question:{id:"q",category:"個人經歷",text:"<question>"},wheelIds:["a","b"],served:[],selectedId:null};
  const panel=elements["#gamePanel"];room.gameState=g;
  ui.render(g);assert(panel.innerHTML.includes("SPIN"));assert(panel.innerHTML.includes("&lt;question&gt;"));assert(!panel.innerHTML.includes("<question>"));
  assert(panel.innerHTML.match(/data-g12-action="spin"[^>]*>/)[0].includes("disabled")===false);
  S.playerId="b";ui.render(g);assert(panel.innerHTML.match(/data-g12-action="spin"[^>]*>/)[0].includes("disabled"));
  Object.assign(g,{phase:"spinning",targetId:"b",spinAt:Date.now()});ui.render(g);assert(panel.innerHTML.includes("g12-spinning"));
  Object.assign(g,{phase:"answering",selectedId:"b",served:["b"],done:false});ui.render(g);assert(panel.innerHTML.includes('id="g12Answer"'));assert(panel.innerHTML.includes("口頭分享完畢"));
  g.answer="<img src=x onerror=alert(1)>";g.done=true;ui.render(g);assert(panel.innerHTML.includes("&lt;img"));assert(!panel.innerHTML.includes("<img"));assert(!panel.innerHTML.includes('id="g12Answer"'));
  ui.players(room);assert(elements["#roomPanel"].innerHTML.includes("PLAYERS"));
  g.phase="gameover";ui.render(g);assert(panel.innerHTML.includes("分享完畢"));
});
