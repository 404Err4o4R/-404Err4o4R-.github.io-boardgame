import assert from "node:assert/strict";
import { test } from "node:test";
import { registerHooks } from "node:module";
import { GAME12_QUESTIONS as bank, GAME12_CATEGORIES as cats } from "../question-bank/game12.js";
import { g12Start,g12Act,g12FinishSpin,g12Public,g12Filters,g12Round } from "../games/spin-and-tell.js";
const fixture=(n=4,rounds=20)=>({game:"game12",hostId:"p0",players:Array.from({length:n},(_,i)=>({id:"p"+i,connected:true,ready:true})),filters:cats,language:"zh",g12Rounds:rounds});
const msg=(room,type,fields={})=>({type:"g12:"+type,seq:room.gameState.seq,matchId:room.gameState.matchId,...fields});
const act=(room,id,type,fields={},now=1000)=>g12Act(room,id,msg(room,type,fields),now,()=>0);
const spin=(room)=>{assert(act(room,room.hostId,"spin"));assert(!g12FinishSpin(room,4199));assert(g12FinishSpin(room,4200));return room.gameState.selectedId};
test("720 unique bilingual questions, 90 per category, serious/playful balanced",()=>{
  assert.equal(bank.length,720);assert.equal(new Set(bank.map(q=>q.id)).size,720);
  for(const lang of ["zh","yue"])assert.equal(new Set(bank.map(q=>q.text[lang])).size,720);
  for(const c of cats)for(const tone of ["serious","playful"])assert.equal(bank.filter(q=>q.category===c&&q.tone===tone).length,45);
  assert(!g12Filters([]).includes("大膽私密"));assert.deepEqual(g12Filters(["大膽私密","BAD"]),["大膽私密"]);
  assert.equal(g12Round(0),0);assert.equal(g12Round(10),10);assert.equal(g12Round(999),20);
});
test("each size 2–6 gets one draw per player per cycle; fixed rounds end",()=>{
  for(let n=2;n<=6;n++){const r=fixture(n,30);g12Start(r,()=>0);
    for(let cycle=0;cycle<3;cycle++){const seen=new Set();for(let j=0;j<n;j++){
      const id=spin(r);assert(!seen.has(id));seen.add(id);assert(act(r,id,"done"));assert(act(r,r.hostId,"next"));
    }assert.equal(seen.size,n);}
  }
  const r=fixture(2,10);g12Start(r,()=>0);for(let i=0;i<10;i++){spin(r);assert(act(r,r.hostId,"next"));}
  assert.equal(r.gameState.phase,"gameover");assert.equal(r.gameState.completed,10);
});
test("skip, selected player permission, stale messages, local language, pass and unlimited mode",()=>{
  const r=fixture(2,0);g12Start(r,()=>0);
  const old=msg(r,"spin"), q=g12Public(r).question.id;
  assert(!act(r,"p1","spin"));assert(act(r,"p0","skip"));assert.notEqual(g12Public(r).question.id,q);
  assert(!g12Act(r,"p0",old));const id=spin(r);assert.equal(id,"p0");
  assert(!act(r,"p1","answer",{text:"invalid"}));assert(act(r,id,"answer",{text:"a".repeat(700)}));
  assert.equal(g12Public(r).answer.length,500);assert(!act(r,id,"answer",{text:"duplicate"}));
  assert(act(r,"p0","skip"));assert.equal(r.gameState.selectedId,id);assert.equal(r.gameState.round,1);assert(!r.gameState.done);assert.equal(r.gameState.answer,null);
  const prev=g12Public(r).question;
  assert(!act(r,"p1","language",{language:"yue"}));assert(act(r,"p0","language",{language:"yue"}));
  assert.equal(g12Public(r).question.id,prev.id);assert.notEqual(g12Public(r).question.text,prev.text);
  assert(act(r,id,"pass"));assert(r.gameState.passed);assert(act(r,"p0","next"));assert.equal(r.gameState.round,2);
  for(let i=0;i<35;i++){spin(r);act(r,"p0","next");}
  assert.notEqual(r.gameState.phase,"gameover");assert(act(r,"p0","end"));assert.equal(r.gameState.phase,"gameover");
});
test("question pool exhaustion and disconnect recovery",()=>{
 const r=fixture(3,0);r.filters=["無厘頭"];g12Start(r,()=>0);
 const seen=new Set([r.gameState.question.id]);for(let i=1;i<80;i++){assert(act(r,"p0","skip"));assert(!seen.has(r.gameState.question.id));seen.add(r.gameState.question.id);}
 const previous=r.gameState.question.id;assert(act(r,"p0","skip"));assert.notEqual(r.gameState.question.id,previous);
 assert(act(r,"p0","spin"));r.players[0].connected=false;assert(g12FinishSpin(r,4200));assert.equal(r.gameState.phase,"question");assert.equal(r.gameState.served.length,0);
 r.hostId="p1";assert.equal(spin(r),"p1");r.players[1].connected=false;r.hostId="p2";assert(act(r,"p2","skip"));assert.equal(r.gameState.phase,"question");
 assert(!act(r,"p2","spin"));
});
// Exercise the original Worker and GameRoom using an in-memory Durable Object platform shim.
// Requires Node 22.15+; no Cloudflare credentials or network needed.
test("Worker API + GameRoom host/guest, WebSocket dispatch, alarm, sync, replay and old game",async()=>{
 const hooks=registerHooks({resolve(s,c,next){if(s==="cloudflare:workers")return {url:"data:text/javascript,export class DurableObject {}",shortCircuit:true};return next(s,c);}});
 globalThis.WebSocketRequestResponsePair=class {};
 try{
  const {default:worker,GameRoom}=await import("../index.js");
  const make=()=>{
    const map=new Map(),sockets=[];let alarm=null;
    const ctx={storage:{get:async k=>map.get(k),put:async(k,v)=>map.set(k,structuredClone(v)),setAlarm:async n=>{alarm=n},deleteAlarm:async()=>{alarm=null},deleteAll:async()=>map.clear()},blockConcurrencyWhile(fn){return fn()},setWebSocketAutoResponse(){},getWebSockets:()=>sockets};
    const obj=new GameRoom(ctx,{});
    const socket=()=>{const ws={msgs:[],serializeAttachment(a){this.a=a},deserializeAttachment(){return this.a},send(s){this.msgs.push(JSON.parse(s))}};sockets.push(ws);return ws;};
    return {obj,socket,alarm:()=>alarm};
  };
  const rooms=new Map(),env={GAME_ROOM:{idFromName:n=>n,get(n){if(!rooms.has(n))rooms.set(n,make());return {fetch:(url,opts)=>rooms.get(n).obj.fetch(new Request(url,opts))}}}};
  const create=async(game,code)=>worker.fetch(new Request("https://test/api/rooms",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({game,code,language:"zh",filters:{categories:game==="game12"?["人生哲學"]:[]},g12Rounds:10})}),env);
  const catsRes=await worker.fetch(new Request("https://test/api/categories?game=game12"),env);assert.deepEqual((await catsRes.json()).categories,cats);
  assert.equal((await (await create("game12","G12AAA")).json()).roomCode,"G12AAA");
  const {obj,socket,alarm}=rooms.get("G12AAA"), a=socket(), b=socket();
  const send=(ws,message)=>obj.webSocketMessage(ws,JSON.stringify(message));
  const state=ws=>ws.msgs.filter(x=>x.type==="state").at(-1).room;
  await send(a,{type:"hello",mode:"create",nickname:"Host"});
  await send(b,{type:"hello",mode:"join",nickname:"Guest"});
  await send(a,{type:"start"});assert.equal(state(a).gameState.phase,"waiting");
  await send(b,{type:"ready",ready:true});await send(a,{type:"start"});
  assert.equal(state(a).gameState.phase,"question");assert.equal(state(a).g12Settings.rounds,10);
  assert.equal(state(a).gameState.question.category,"人生哲學");assert.deepEqual(state(a).gameState,state(b).gameState);
  const command=(type,fields={})=>msg(obj.room,type,fields);
  await send(b,command("spin"));assert.equal(state(a).gameState.phase,"question");
  await send(a,command("spin"));assert.equal(state(a).gameState.phase,"spinning");assert.equal(alarm(),obj.room.gameState.endsAt);
  obj.room.gameState.endsAt=Date.now()-1;await obj.alarm();
  assert.equal(state(a).gameState.phase,"answering");assert.deepEqual(state(a).gameState,state(b).gameState);
  const chosen=a.a.playerId===state(a).gameState.selectedId?a:b, wrong=chosen===a?b:a;
  await send(wrong,command("answer",{text:"no"}));assert.equal(state(a).gameState.answer,null);
  await send(chosen,command("answer",{text:"<test>"}));assert.equal(state(b).gameState.answer,"<test>");
  await send(a,command("skip"));assert.equal(state(b).gameState.answer,null);
  await send(a,command("next"));assert.equal(state(a).gameState.round,2);
  await send(a,command("end"));assert.equal(state(a).gameState.phase,"gameover");
  await send(a,{type:"game:restart"});assert.equal(state(a).gameState.round,1);
  // Regression smoke: create another game and confirm its original lobby/public state still works.
  assert.equal((await (await create("game1","G1AAAA")).json()).roomCode,"G1AAAA");
  const old=rooms.get("G1AAAA"), host=old.socket();await old.obj.webSocketMessage(host,JSON.stringify({type:"hello",mode:"create",nickname:"Old"}));
  assert.equal(state(host).game,"game1");assert.equal(state(host).gameState.phase,"waiting");
 }finally{hooks.deregister();}
});
