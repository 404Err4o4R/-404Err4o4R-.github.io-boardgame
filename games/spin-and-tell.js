// 独立 Game 12 state machine. The Durable Object owns random selection and all state transitions.
import { GAME12_QUESTIONS, GAME12_CATEGORIES } from "../question-bank/game12.js";
export const G12_SPIN_MS = 3200;
export const G12_ROUNDS = [10,20,30,0];
export function g12Round(value) {
  return value !== null && value !== undefined && G12_ROUNDS.includes(Number(value)) ? Number(value) : 20;
}
export function g12Filters(value) {
  const chosen = GAME12_CATEGORIES.filter(c => Array.isArray(value) && value.includes(c));
  return chosen.length ? chosen : GAME12_CATEGORIES.filter(c=>c!=="大膽私密");
}
const live = room => room.players.filter(p=>p.connected).map(p=>p.id);
const pick = (arr, random) => arr[Math.min(arr.length-1, Math.floor(random()*arr.length))];
function draw(room,g,random) {
  const pool=GAME12_QUESTIONS.filter(q=>room.filters.includes(q.category));
  // Avoid repetitions until the selected pool is exhausted, then restart it.
  let available=pool.filter(q=>!g.usedQuestions.includes(q.id));
  if (!available.length) {
    const last=g.question?.id;
    g.usedQuestions=[];
    available=pool.filter(q=>q.id!==last);
    if(!available.length) available=pool;
  }
  const preferred=available.filter(q=>q.tone===(g.drawCount%2 ? "playful":"serious"));
  const q=pick(preferred.length?preferred:available,random);
  if(!q) return false;
  g.question=q;
  g.usedQuestions.push(q.id);
  g.drawCount++;
  g.seq++;
  g.answer=null;
  g.done=false;
  g.passed=false;
  return true;
}
export function g12Start(room,random=Math.random) {
  room.filters=g12Filters(room.filters);
  const g={game:"game12",matchId:crypto.randomUUID(),phase:"question",round:1,totalRounds:g12Round(room.g12Rounds),seq:0,drawCount:0,usedQuestions:[],served:[],wheelIds:[],selectedId:null,targetId:null,spinAt:null,endsAt:null,spinId:0,answer:null,done:false,passed:false,completed:0};
  draw(room,g,random);room.gameState=g;return g;
}
export function g12Act(room,playerId,msg,now=Date.now(),random=Math.random) {
  const g=room.gameState;
  if(room.game!=="game12"||!g||g.game!=="game12"||g.phase==="gameover")return false;
  // All actions carry the exact question identity. Ignore stale/repeated client actions.
  if(msg.seq!==g.seq || msg.matchId!==g.matchId)return false;
  const isHost=playerId===room.hostId;
  const isSpeaker=g.phase==="answering" && playerId===g.selectedId;
  if(msg.type==="g12:language" && isHost && ["zh","yue"].includes(msg.language)){
    room.language=msg.language;return true;
  }
  if(msg.type==="g12:spin" && isHost && g.phase==="question"){
    const online=live(room);
    if(online.length<2)return false;
    let eligible=online.filter(id=>!g.served.includes(id));
    if(!eligible.length){g.served=[];eligible=online;}
    g.wheelIds=online;
    g.targetId=pick(eligible,random);
    g.selectedId=null;
    g.spinId++;
    g.spinAt=now;g.endsAt=now+G12_SPIN_MS;g.phase="spinning";
    return true;
  }
  if(msg.type==="g12:answer" && isSpeaker && !g.passed && !g.done){
    const answer=Array.from(String(msg.text??"").trim()).slice(0,500).join("");
    if(!answer)return false;
    g.answer=answer;g.done=true;return true;
  }
  if(msg.type==="g12:done" && isSpeaker && !g.done && !g.passed){
    g.done=true;return true;
  }
  if(msg.type==="g12:pass" && isSpeaker && !g.done){
    g.passed=true;g.done=true;return true;
  }
  if(msg.type==="g12:skip" && isHost && ["question","answering"].includes(g.phase)){
    // Same speaker, same counted round. If disconnected, let host draw another speaker.
    if(g.selectedId&&!live(room).includes(g.selectedId)){
      g.selectedId=null;g.targetId=null;g.wheelIds=[];g.phase="question";
    }
    return draw(room,g,random);
  }
  if(msg.type==="g12:next" && isHost && g.phase==="answering"){
    g.completed++;
    if(g.totalRounds && g.round>=g.totalRounds){
      g.phase="gameover";g.endsAt=null;g.seq++;g.answer=null;return true;
    }
    g.round++;g.phase="question";g.selectedId=null;g.targetId=null;g.wheelIds=[];g.spinAt=null;g.endsAt=null;
    return draw(room,g,random);
  }
  if(msg.type==="g12:end" && isHost){
    if(g.phase==="answering")g.completed++;
    g.phase="gameover";g.endsAt=null;g.seq++;g.answer=null;return true;
  }
  return false;
}
export function g12FinishSpin(room,now=Date.now()) {
  const g=room.gameState;
  if(room.game!=="game12"||g?.phase!=="spinning"||now<g.endsAt)return false;
  if(!live(room).includes(g.targetId)){
    g.phase="question";g.targetId=null;g.selectedId=null;g.wheelIds=[];g.spinAt=null;g.endsAt=null;g.seq++;
    return true;
  }
  g.selectedId=g.targetId;
  if(!g.served.includes(g.selectedId))g.served.push(g.selectedId);
  g.phase="answering";g.endsAt=null;return true;
}
export function g12Public(room) {
  const g=room.gameState;
  const lang=room.language==="zh"?"zh":"yue";
  const wheel=(g.phase==="spinning"||g.phase==="answering") ? g.wheelIds : live(room);
  return {phase:g.phase,matchId:g.matchId,round:g.round,totalRounds:g.totalRounds,seq:g.seq,spinId:g.spinId,
    question:{id:g.question.id,category:g.question.category,text:g.question.text[lang]},
    served:g.served, wheelIds:wheel, targetId:g.targetId,selectedId:g.selectedId,spinAt:g.spinAt,endsAt:g.endsAt,
    answer:g.answer,done:g.done,passed:g.passed,completed:g.completed};
}
