#pragma once
// The playlist on the card's own page (LightweaverWeb.cpp handleRoot): play,
// pause and next, the order, how long each look stays, and the crossfade. It
// works with no internet. It reads and writes the one playlist the card holds
// (/api/client-playlist), the same one the website uses, so a change made here
// shows there and the other way round. docs/owner-looks.md
//
// Three parts, each added once to that page: style, markup and script. The
// script runs inside the page's own script and uses its helpers ($, get, post,
// patterns, swatchHtml, sceneControl, showControlError, clearControlError).
#include <Arduino.h>

static const char LW_VISITOR_PLAYLIST_CSS[] PROGMEM = R"LWPL(
html,body{background:#1a1814;color:#efe7d9}
.wrap{gap:12px;padding-bottom:0;min-height:100vh;min-height:100dvh;box-sizing:border-box}
.head{order:0}#handoff,.handoff{order:0}.card-origin{display:none}.stream-banner{order:1}.active-strip{order:2}.control-error{order:3}.tabs{order:4}
.section-row{order:5}.color-panel{order:6}.grid{order:7}.pl{order:7}.bright{order:8}.foot{order:9}.drawer{order:10}
#b-row{order:11;position:sticky;bottom:0;z-index:5;margin:auto -18px 0;border-width:1px 0 0;border-radius:0;padding:14px 18px calc(14px + env(safe-area-inset-bottom))}
.head{align-items:baseline}.head .title,.foot .set-link,.foot .lights-name,.foot .switch-state,.bright .lbl{letter-spacing:0;text-transform:none;font-size:13px}.head .title{color:#a89c89}.head .piece{order:-1;color:#efe7d9;font-size:20px;font-weight:600}.foot{gap:12px}
.active-strip,.tile,.bright,.drawer,.color-panel,.section-pill,.stream-banner{background:#25221d;border-color:#3a362f}
.tile .tile-edit{display:none}
.tile:active,.tile.active,.tile.switching{border-color:#94ad78;background:#29331f}
.section-pill.on{background:#29331f;border-color:#94ad78;color:#efe7d9}
.bright .val,.studio-link,.set-link:active{color:#a89c89}.bright .lbl,.set-link{color:#a89c89}
.active-strip .studio-edit{background:#302c26;color:#efe7d9;border:1px solid #453f36;border-radius:8px;letter-spacing:0;text-transform:none;font-size:13px;font-weight:500}
.active-strip .kicker{color:#a89c89;text-transform:none;letter-spacing:0;font-size:12px}.active-strip[data-live] .kicker{color:#e2a04f}
input[type=range]{height:6px;background:#3a362f}
input[type=range]::-webkit-slider-thumb{background:#a9c28d;box-shadow:none}input[type=range]::-moz-range-thumb{background:#a9c28d;box-shadow:none}
.switch.on .switch-track{background:#94ad78;border-color:#94ad78}
.tabs{display:grid;grid-template-columns:1fr 1fr;border-bottom:1px solid #3a362f}
.tabs button{background:none;border:0;border-bottom:2px solid transparent;margin-bottom:-1px;color:#a89c89;font:600 15px/1 inherit;font-family:inherit;padding:15px 0;cursor:pointer}
.tabs button[aria-selected=true]{color:#efe7d9;border-color:#94ad78}
.pl{display:none;flex-direction:column;gap:8px}
.pl-open .pl{display:flex}.pl-open .grid,.pl-open .section-row,.pl-open .color-panel,.pl-open #s-row,.pl-open #h-row{display:none}
.pl button,.pl select{font-family:inherit;font-size:14px;font-weight:500;color:#efe7d9;background:#302c26;border:1px solid #453f36;border-radius:8px;min-height:44px;padding:0 14px;cursor:pointer}
.pl button.go{background:#3b5227;border-color:#94ad78;min-width:88px}
.pl .quiet{background:none;border:0;color:#a89c89;padding:0 8px;font-size:13px}
.pl-bar{display:flex;align-items:center;gap:8px;padding:8px 8px 8px 14px}.pl-bar p{flex:1}
.pl p{margin:0;color:#a89c89;font-size:13px;line-height:1.45}
.pl-box,.pl-sheet{background:#25221d;border:1px solid #3a362f;border-radius:12px}
.pl-box{padding:14px;display:flex;flex-direction:column;gap:12px}.pl-sheet{overflow:hidden}
.pl-box h2{margin:0;font-size:16px;font-weight:600}
.pl-band{display:flex;height:44px;background:#0c0a08}
.pl-band span{flex:1 1 28px;margin:0 -5px;-webkit-mask-image:linear-gradient(90deg,transparent,#000 14px,#000 calc(100% - 14px),transparent);mask-image:linear-gradient(90deg,transparent,#000 14px,#000 calc(100% - 14px),transparent);opacity:.8}
.pl-band .sw,.pl-band .combo-sw{height:44px;border-radius:0}.pl-band [data-now]{opacity:1}
.pl-list{list-style:none;margin:0;padding:0}
.pl-row{border-top:1px solid #302c26;padding:4px 4px 4px 0;display:grid;grid-template-columns:32px 48px minmax(0,1fr) auto auto;gap:0 6px;align-items:center;background:#25221d}
.pl-row[data-held]{background:#29331f;position:relative;z-index:2}
.pl .pl-grip{background:none;border:0;padding:0;width:32px;color:#a89c89;font-size:18px;line-height:1;touch-action:none;cursor:grab}
.pl-row .sw,.pl-row .combo-sw{height:36px}
.pl-name{font-size:14px;line-height:1.25;font-weight:500;min-width:0;overflow-wrap:anywhere}
.pl-name span,.pl-pick span.n{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden}
.pl-name small{display:block;color:#e2a04f;font-size:12px;font-weight:500}
.pl select{padding:0 6px 0 8px}
.pl .pl-add{width:100%;background:none;border:0;border-top:1px solid #302c26;border-radius:0}
.pl-fade{display:grid;grid-template-columns:auto 1fr 3.2em;gap:12px;align-items:center;min-height:48px;padding:0 14px;border-top:1px solid #302c26;font-size:14px}.pl-fade span{color:#a89c89;text-align:right}
.pl-fade input[type=range]{width:100%;min-width:0}
.pl-pick{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;padding:0 8px 12px}
.pl .pl-pick button{padding:6px;display:flex;flex-direction:column;gap:6px;min-width:0;font-size:12px}
.pl-pick .sw,.pl-pick .combo-sw{width:100%;height:44px}
.pl-pick span.n{-webkit-line-clamp:2;overflow-wrap:anywhere;width:100%;text-align:center}
.foot .studio-link{display:none}
#s-row{margin-bottom:-12px;border-radius:12px 12px 0 0}#h-row{border-radius:0 0 12px 12px;border-top-color:#302c26}
:focus-visible{outline:2px solid #a9c28d;outline-offset:2px}
)LWPL";

static const char LW_VISITOR_PLAYLIST_HTML[] PROGMEM = R"LWPL(
<div class='tabs' role='tablist'><button type='button' role='tab' id='tab-looks' aria-selected='true'>Looks</button><button type='button' role='tab' id='tab-pl' aria-selected='false'>Playlist</button></div>
<section class='pl' id='pl' aria-label='Playlist'></section>
)LWPL";

static const char LW_VISITOR_PLAYLIST_JS[] PROGMEM = R"LWPL(
const plMax=16,plTimes=[30,60,120,300,600,900,1800,3600];
let plHeld=null,plDraft=null,plLive={},plBusy=false,plNote='',plPicking=false,plBoot='',plDrag=null;
const plWords=s=>{const m=Math.floor(s/60),r=s%60,h=Math.floor(m/60),w=(n,u)=>n+' '+u+(n===1?'':'s');return h?w(h,'hour')+(m%60?' '+w(m%60,'minute'):''):[m?w(m,'minute'):'',r||!m?w(r,'second'):''].filter(Boolean).join(' ')};
const plShort=s=>s<60?s+' sec':s<3600?Math.floor(s/60)+' min'+(s%60?' '+s%60:''):plWords(s);
const plSame=(a,b)=>JSON.stringify([a.fadeMs,a.entries])===JSON.stringify([b.fadeMs,b.entries]);
const plDirty=()=>!!(plHeld&&plDraft&&!plSame(plHeld,plDraft));
const plLook=id=>patterns.find(p=>p.id===id);
const plNode=(tag,props,...kids)=>{const n=document.createElement(tag);for(const k in props||{}){if(k==='html')n.innerHTML=props[k];else if(k in n&&k!=='list')n[k]=props[k];else n.setAttribute(k,props[k])}kids.forEach(k=>k!=null&&n.append(k));return n};
const plTake=j=>{plHeld={revision:j.revision,cardId:j.cardId,enabled:j.enabled===true,fadeMs:j.fadeMs,entries:j.entries.map(e=>({patternId:e.patternId,dwellSeconds:e.dwellSeconds}))};plDraft=JSON.parse(JSON.stringify(plHeld));plNote=''};
const plElsewhere='This playlist was just changed somewhere else. Press Save and play to use yours, or Undo to see the other one.';
const plLoad=async()=>{try{plTake(await get('/api/client-playlist'))}catch(e){plNote='The playlist could not be read. Try again.'}plRender()};
const plEdit=change=>{change(plDraft);plNote='';plRender()};
const plAct=async work=>{if(plBusy)return;plBusy=true;plNote='';plRender();try{await work()}catch(e){plNote=(e&&e.plain)||'Your piece did not answer. Try again.'}plBusy=false;plRender()};
const plSend=verb=>plAct(async()=>{const j=await controlPost({playlist:verb});if(j.playlist){plLive=j.playlist;plFollow()}});
const plPlay=()=>plAct(async()=>{
  if(plDirty()||!plHeld.enabled){
    const now=await get('/api/client-playlist');
    if(now.revision!==plHeld.revision){plHeld.revision=now.revision;const e=new Error();e.plain=plElsewhere;if(!plDirty()){plTake(now);e.plain='This playlist was just changed somewhere else. This is the new one.'}throw e}
    const j=await post('/api/client-playlist',{expectedCardId:plHeld.cardId,expectedRevision:plHeld.revision,enabled:true,fadeMs:plDraft.fadeMs,entries:plDraft.entries});
    if(j.ok!==true)throw new Error('refused');
    plHeld={revision:j.revision,cardId:j.cardId,enabled:true,fadeMs:j.fadeMs,entries:j.entries};plDraft=JSON.parse(JSON.stringify(plHeld));
  }
  const j=await controlPost({playlist:'play'});if(j.playlist){plLive=j.playlist;plFollow()}
});
const plFollow=()=>{const id=plLive.playing&&plLive.patternId;const strip=document.querySelector('.active-strip');if(id)strip.setAttribute('data-live','');else strip.removeAttribute('data-live');strip.querySelector('.kicker').textContent=id?'Playlist playing':'On your piece';if(id&&id!==currentId&&!pendingSceneId&&!sectionTarget){currentId=id;sceneControl.setConfirmed(id)}};
// While the tab is open, a playlist changed on the website shows here within a few seconds.
let plTick=0;
const plPeek=async()=>{const seen=plHeld&&plHeld.revision;if(!seen||plBusy||plDrag)return;try{const j=await get('/api/client-playlist');if(plBusy||plDrag||!plHeld||plHeld.revision!==seen||j.revision===seen)return;if(plDirty()){plHeld.revision=j.revision;plNote=plElsewhere}else plTake(j);plRender()}catch(_){}};
const plStatus=s=>{if(!s)return;if(document.body.classList.contains('pl-open')&&!document.hidden&&++plTick%4===0)plPeek();if(plBoot&&s.bootId&&s.bootId!==plBoot&&!plDirty()){location.reload();return}plBoot=s.bootId||plBoot;const before=JSON.stringify([plLive.playing,plLive.entryIndex]);plLive=s.playlist||{};plFollow();if(before!==JSON.stringify([plLive.playing,plLive.entryIndex]))plRender()};
const plTab=open=>{document.body.classList.toggle('pl-open',open);$('tab-pl').setAttribute('aria-selected',open);$('tab-looks').setAttribute('aria-selected',!open);if(open&&!plDirty())plLoad()};
$('tab-looks').onclick=()=>plTab(false);$('tab-pl').onclick=()=>plTab(true);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&document.body.classList.contains('pl-open')&&!plDirty())plLoad()});
const plMove=(from,to)=>{if(to<0||to>=plDraft.entries.length||to===from)return false;const [e]=plDraft.entries.splice(from,1);plDraft.entries.splice(to,0,e);return true};
const plGrip=(row,index)=>{const grip=plNode('button',{type:'button',className:'pl-grip','aria-label':'Move '+((plLook(plDraft.entries[index].patternId)||{}).label||'look')+'. Drag, or use the arrow keys.',html:'&#9776;',disabled:plBusy});
  grip.onkeydown=e=>{const to=index+(e.key==='ArrowUp'?-1:e.key==='ArrowDown'?1:0);if(to===index)return;e.preventDefault();if(plMove(index,to)){plRender();document.querySelectorAll('.pl-grip')[to].focus()}};
  grip.onpointerdown=e=>{e.preventDefault();grip.setPointerCapture(e.pointerId);const rows=[...document.querySelectorAll('.pl-row')];const mids=rows.map(r=>{const b=r.getBoundingClientRect();return b.top+b.height/2+scrollY});const step=rows.length>1?mids[1]-mids[0]:0;plDrag={from:index,to:index,y:e.clientY+scrollY,py:e.clientY};row.setAttribute('data-held','');
    const place=()=>{const dy=plDrag.py+scrollY-plDrag.y;row.style.transform='translateY('+dy+'px)';let to=0;rows.forEach((r,i)=>{if(i!==index&&mids[index]+dy>mids[i])to++});plDrag.to=to;rows.forEach((r,i)=>{if(i!==index)r.style.transform=i>index&&i<=to?'translateY(-'+step+'px)':i<index&&i>=to?'translateY('+step+'px)':''})};
    const edge=setInterval(()=>{const d=plDrag.py<90?-9:plDrag.py>innerHeight-130?9:0;if(d){scrollBy(0,d);place()}},16);
    grip.onpointermove=m=>{plDrag.py=m.clientY;place()};
    const end=keep=>{clearInterval(edge);grip.onpointermove=grip.onpointerup=grip.onpointercancel=null;const to=plDrag.to;plDrag=null;if(keep)plMove(index,to);plRender()};
    grip.onpointerup=()=>end(true);grip.onpointercancel=()=>end(false)};
  return grip};
const plRow=(entry,index)=>{const look=plLook(entry.patternId);const now=plLive.playing&&!plDirty()&&plLive.entryIndex===index;const row=plNode('li',{className:'pl-row'});if(now)row.setAttribute('data-now','');
  const name=plNode('span',{className:'pl-name'},plNode('span',{},look?look.label:'A look that is gone'));if(now)name.append(plNode('small',{},'Playing'));
  const time=plNode('select',{'aria-label':'How long '+(look?look.label:'this look')+' plays',disabled:plBusy,onchange:e=>plEdit(d=>{d.entries[index].dwellSeconds=+e.target.value})});
  [...new Set([...plTimes,entry.dwellSeconds])].sort((a,b)=>a-b).forEach(s=>time.append(plNode('option',{value:s,selected:s===entry.dwellSeconds},plShort(s))));
  row.append(plGrip(row,index),plNode('span',{html:look?swatchHtml(look):''}),name,time,plNode('button',{type:'button',className:'quiet',disabled:plBusy,'aria-label':'Remove '+(look?look.label:'this look'),onclick:()=>plEdit(d=>{d.entries.splice(index,1)})},'Remove'));return row};
const plRender=()=>{if(plDrag)return;const box=$('pl');const note=plNote?plNode('p',{role:'status'},plNote):null;
  if(!plDraft){box.replaceChildren(plNode('div',{className:'pl-box'},plNode('p',{role:'status'},plNote||'Reading the playlist...'),plNote?plNode('button',{type:'button',onclick:plLoad},'Try again'):null));return}
  const list=plDraft.entries,dirty=plDirty();
  if(!list.length&&!plPicking&&!dirty){box.replaceChildren(plNode('div',{className:'pl-box'},plNode('h2',{},'Looks, one after another'),plNode('p',{},'Choose an order and how long each one stays. Your piece keeps playing it with no phone near.'),plNode('button',{type:'button',className:'go',id:'pl-make',disabled:!patterns.length,onclick:()=>plEdit(d=>{d.entries=patterns.slice(0,5).map(p=>({patternId:p.id,dwellSeconds:300}));d.fadeMs=4000})},'Make a playlist')));return}
  const playing=plLive.playing&&!dirty,total=list.reduce((n,e)=>n+e.dwellSeconds,0);
  const word=list.length?(list.length===1?'1 look':list.length+' looks')+' \u00b7 '+plWords(total):'No looks yet';
  const bar=plNode('div',{className:'pl-bar'},plNode('p',{id:'pl-sum'},word),
    dirty?plNode('button',{type:'button',className:'quiet',id:'pl-undo',disabled:plBusy,onclick:()=>{plPicking=false;plLoad()}},'Undo'):playing?plNode('button',{type:'button',className:'quiet',id:'pl-next',disabled:plBusy,onclick:()=>plSend('next')},'Next'):null,
    plNode('button',{type:'button',className:'go',id:'pl-play',disabled:plBusy||!list.length,onclick:()=>playing?plSend('pause'):plPlay()},plBusy?'One moment...':playing?'Pause':dirty?'Save and play':'Play'));
  const band=plNode('div',{className:'pl-band','aria-hidden':'true'});list.forEach((e,i)=>{const look=plLook(e.patternId);const part=plNode('span',{html:look?swatchHtml(look):'',style:'flex-grow:'+e.dwellSeconds});if(playing&&plLive.entryIndex===i)part.setAttribute('data-now','');band.append(part)});
  const pick=plPicking?plNode('div',{className:'pl-pick'}):null;if(pick)patterns.forEach(p=>pick.append(plNode('button',{type:'button',disabled:plBusy||list.length>=plMax,'aria-label':'Add '+p.label,onclick:()=>plEdit(d=>{d.entries.push({patternId:p.id,dwellSeconds:300})})},plNode('span',{html:swatchHtml(p),style:'width:100%'}),plNode('span',{className:'n'},p.label))));
  const fadeWord=plNode('span',{},plDraft.fadeMs?plShort(Math.round(plDraft.fadeMs/1000)):'None');
  const fade=plNode('input',{type:'range',min:0,max:10,step:1,id:'pl-fade',disabled:plBusy,'aria-label':'Crossfade between looks'});fade.value=Math.round(plDraft.fadeMs/1000);fade.oninput=()=>{fadeWord.textContent=+fade.value?plShort(+fade.value):'None'};fade.onchange=()=>plEdit(d=>{d.fadeMs=fade.value*1000});
  const rows=plNode('ol',{className:'pl-list'});list.forEach((e,i)=>rows.append(plRow(e,i)));
  box.replaceChildren(...[note,plNode('div',{className:'pl-sheet'},list.length?band:null,bar,rows,
    plNode('button',{type:'button',className:'pl-add',id:'pl-add','aria-expanded':String(plPicking),disabled:plBusy||(!plPicking&&list.length>=plMax),onclick:()=>{plPicking=!plPicking;plRender()}},plPicking?'Done adding':list.length>=plMax?'Full at 16 looks':'+ Add a look'),pick,
    plNode('div',{className:'pl-fade'},'Crossfade',fade,fadeWord))].filter(Boolean))};
)LWPL";
