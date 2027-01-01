#pragma once
// The day on the card's own page (LightweaverWeb.cpp handleRoot): one switch, and
// what the piece is doing now. Opening the page also hands the card the time when
// it has lost it. The times themselves are set on the website. docs/day-light.md
#include <Arduino.h>

static const char LW_VISITOR_DAY_HTML[] PROGMEM = R"LWPL(
<div class='bright' id='day-row'><span class='lbl'>Follow the day</span><span class='val' id='day-now' style='flex:1;font-family:inherit'></span><button class='switch' id='day-btn' type='button' role='switch' aria-label='Follow the day' aria-checked='false' disabled><span class='switch-track'><span class='switch-knob'></span></span></button></div>
)LWPL";

static const char LW_VISITOR_DAY_JS[] PROGMEM = R"LWPL(
let dayOn=false,dayCard='',dayAsked=0;
const dayOffset=ms=>-new Date(ms).getTimezoneOffset();
const dayTime=()=>{const now=Date.now(),list=[[0,dayOffset(now)]];let from=now;for(let d=1;d<=1098&&list.length<7;d++){const to=now+d*864e5,was=list[list.length-1][1];if(dayOffset(to)!==was){let lo=from,hi=to;while(hi-lo>1000){const mid=(lo+hi)/2;if(dayOffset(mid)===was)lo=mid;else hi=mid}list.push([Math.round(hi/6e4)*60,dayOffset(to)])}from=to}return{epoch:Math.round(now/1000),offsets:list}};
const dayClock=m=>new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit',timeZone:'UTC'}).format(new Date(m*6e4));
const dayShow=r=>{if(!r)return;dayOn=r.on===true;const b=$('day-btn');b.disabled=!dayCard;b.classList.toggle('on',dayOn);b.setAttribute('aria-checked',dayOn?'true':'false');const words={off:'Resting',ember:'A low ember',soft:'Soft',bright:'Bright'};$('day-now').textContent=!dayOn||!r.known?'':(r.held?'As you set it':words[r.light]||'')+' until '+dayClock(r.nextAt)};
const daySend=async body=>{const a=await post('/api/day',{...body,time:dayTime(),expectedCardId:dayCard});if(!a||a.ok!==true)throw new Error((a&&a.error)||'The card did not answer.');dayShow(a.report)};
const dayStatus=s=>{const r=s&&s.day;if(!r)return;dayCard=s.cardId||'';dayShow(r);const off=!r.known||Math.abs(r.epoch-Date.now()/1000)>20||r.offset!==dayOffset(Date.now());if(r.on&&off&&dayCard&&Date.now()-dayAsked>6e4){dayAsked=Date.now();daySend({}).catch(()=>{})}};
$('day-btn').onclick=async()=>{const on=!dayOn;$('day-btn').disabled=true;try{await daySend({on});clearControlError('day')}catch(e){$('day-btn').disabled=false;showControlError(e.message,()=>$('day-btn').onclick(),'day')}};
)LWPL";
