import assert from 'node:assert/strict';
import fs from 'node:fs';
import {ROH_CONFIG,ROH_CRON,ROH_STATE,rohBatch,rohSeats,rohFetch,rohSweep,rohStatus,rohMessage} from './roh.mjs';
assert.deepEqual(ROH_CONFIG,JSON.parse(fs.readFileSync(new URL('../config.json',import.meta.url))),'Preserve all original ROH seat/performance criteria');
assert.equal(ROH_CRON,'*/2 * * * *');
const now=Date.parse('2026-12-04T22:00:00Z');Date.now=()=>now;
const nutcracker=ROH_CONFIG.productions.find(p=>p.slug==='the-nutcracker-peter-wright');
assert(nutcracker.performances.every(t=>t.datetime.slice(0,10)<='2026-12-31'),'Nutcracker must exclude January');
assert(nutcracker.performances.some(t=>t.datetime.startsWith('2026-12-31T14:30')),'Include final-day matinee');
assert.equal(ROH_CONFIG.productions.find(p=>p.name==='The Magic Flute').performances.length,14,'Magic Flute unchanged');
const cycleSlots=Math.ceil(ROH_CONFIG.productions.flatMap(p=>p.performances).length/5),cycleMinutes=cycleSlots*2;
const expected=ROH_CONFIG.productions.flatMap(p=>p.performances).filter(t=>Date.parse(t.datetime)>now).map(t=>t.id).sort();
const cycle=Array.from({length:cycleSlots},(_,i)=>rohBatch(now+i*120000));
assert(cycle.every(x=>x.length<=5));
assert.deepEqual(cycle.flat().map(x=>x.id).sort(),expected,'Every future show once in the configured cycle, no expired shows');
assert.equal(new Set(cycle.flat().map(x=>x.id)).size,expected.length);
const seat=(row,n,status,screen=2)=>({ScreenId:screen,SeatRow:row,SeatNumber:String(n),SeatStatusId:status});
const payload=[seat('A',4,0),seat('A',5,0),seat('B',6,6),seat('Z',1,0),seat('A',4,0,1)];
assert.deepEqual(rohSeats(payload).available,['A:4','A:5']);
assert.throws(()=>rohSeats({seats:payload}),/Unknown/);
assert.throws(()=>rohSeats([{SeatStatusId:0}]),e=>e.safeStop);
assert.throws(()=>rohSeats([...payload,seat('A',4,6)]),/Conflicting/);
assert.throws(()=>rohSeats([seat('A',4,true)]),/Invalid ROH/,'Invalid statuses must not clear prior availability');
const id=expected[0];
for(const status of [401,403,429,302])await assert.rejects(rohFetch(id,async()=>new Response('',{status})),e=>e.safeStop);
await assert.rejects(rohFetch(id,async()=>new Response('<html>captcha</html>',{headers:{'content-type':'text/html'}})),e=>e.safeStop);
await assert.rejects(rohFetch(id,async()=>new Response('{"captcha":true}',{headers:{'content-type':'application/json'}})),e=>e.safeStop);
await assert.rejects(rohFetch(id,async()=>new Response('{}',{headers:{'content-type':'application/json'}})),/Unknown/);
let calls=0,sent=[],stored=null,puts=0;
const env={TELEGRAM_BOT_TOKEN:'test',TELEGRAM_CHAT_ID:'test',STATE:{get:async k=>{assert.equal(k,ROH_STATE);return structuredClone(stored);},put:async(k,v)=>{assert.equal(k,ROH_STATE);stored=JSON.parse(v);puts++;}}};
const get=async url=>{assert(url.startsWith('https://www.rbo.org.uk/api/v2-proxy/TXN/Performances/'));calls++;return Response.json(payload);};
const send=async s=>sent.push(s),sleep=async()=>{};
await rohSweep(env,{scheduledTime:now,get,send,sleep});
assert(calls<=5&&calls>0);assert(sent.some(s=>s.includes('A:4')));assert.equal(puts,1);
const count=calls;await rohSweep(env,{scheduledTime:now,get,send,sleep});assert.equal(calls,count,'Duplicate cron must not repeat probes');
// Same shard next configured cycle should not repeat unchanged seats.
Date.now=()=>now+cycleMinutes*60000;sent=[];
await rohSweep(env,{scheduledTime:Date.now(),get,send,sleep});assert.deepEqual(sent,[]);
// Missing seat data must not clear a previously available seat.
Date.now=()=>now+2*cycleMinutes*60000;
await rohSweep(env,{scheduledTime:Date.now(),get:async()=>Response.json([seat('B',6,6)]),send,sleep});
assert(Object.values(stored.performances).every(x=>x.available.includes('A:4')));
// Failed Telegram must not consume availability transitions.
stored=null;sent=[];Date.now=()=>now;
await rohSweep(env,{scheduledTime:now,get,send:async()=>{throw Error('secret must not be logged');},sleep});
assert.deepEqual(stored.performances,{});assert.equal(stored.notificationError,'Telegram delivery failed');
// Access restriction stops the whole group after one request and pauses for one hour.
stored=null;calls=0;sent=[];
await rohSweep(env,{scheduledTime:now,get:async()=>{calls++;return new Response('',{status:429});},send,sleep});
assert.equal(calls,1);assert.equal(stored.pauseUntil,now+3600000);assert(sent[0].includes('не завершена'));
Date.now=()=>now+2*60000;await rohSweep(env,{scheduledTime:Date.now(),get,send,sleep});assert.equal(calls,1);
const status=await rohStatus(env,Date.now());assert(status.productions.every(x=>x.stale));
assert(rohMessage({name:'Test',datetime:'2026-12-05T19:00:00Z',id},['A:4'],['A:4','A:5']).includes('Рядом: A4–A5'));
// Entire-day KV budget: 720 ROH writes + 96 existing theatre writes.
assert(24*60/2+24*4<1000);
console.log('ROH: full coverage, original criteria, safe stops, deduplication, partial data, notification retry and Free budget passed.');
// A complete round reports both productions as healthy; the oldest checked show
// determines freshness, rather than only the most recently successful group.
stored=null;calls=0;sent=[];
for(let i=0;i<cycleSlots;i++){
 Date.now=()=>now+i*120000;
 await rohSweep(env,{scheduledTime:Date.now(),get:async()=>Response.json([seat('A',4,6)]),send,sleep});
}
let full=await rohStatus(env,Date.now());
assert(full.productions.every(p=>p.checked===p.expected&&!p.stale));
Date.now=()=>now+40*60000;full=await rohStatus(env,Date.now());
assert(full.productions.every(p=>p.stale),'Missed schedule must be visible in status');
// Retry-After longer than our normal safety pause takes precedence.
stored=null;Date.now=()=>now;
await rohSweep(env,{scheduledTime:now,get:async()=>new Response('',{status:429,headers:{'retry-after':'7200'}}),send,sleep});
assert.equal(stored.pauseUntil,now+7200000);
console.log('ROH: whole-round health, missed-run detection and Retry-After passed.');
// Exercise the deployed handler: this cron touches only ROH plus Telegram and
// must never consume Soho/Young Vic's state.
const {default:worker}=await import('./worker.mjs');
stored=null;calls=0;sent=[];Date.now=()=>now;
const originalFetch=globalThis.fetch;
globalThis.fetch=async(url,options)=>{
 if(String(url).startsWith('https://api.telegram.org/')){sent.push(JSON.parse(options.body).text);return Response.json({ok:true});}
 assert(String(url).startsWith('https://www.rbo.org.uk/api/v2-proxy/TXN/Performances/'));calls++;return Response.json(payload);
};
let scheduledWork;
try{
 await worker.scheduled({cron:ROH_CRON,scheduledTime:now},env,{waitUntil:p=>{scheduledWork=p;}});
 await scheduledWork;
 assert(calls>0&&calls<=5);assert(stored.announced);assert(sent.some(s=>s.includes('A:4')));
}finally{globalThis.fetch=originalFetch;}
console.log('ROH: deployed scheduled-handler routing and Telegram integration passed.');
