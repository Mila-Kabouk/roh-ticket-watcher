import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker, {youngPublicResult,pair,eligible,DATE_RULES,MONITORING} from './worker.mjs';

const geometry=[[0,0,0,'Floor-A-1',1],[10,0,0,'Floor-A-2',1],[100,0,0,'Floor-B-1',1],[120,0,0,'Floor-C-1',2]];
const seats=geometry.map(x=>({key:x[3],pence:x[3].includes('-A-')?7000:2000}));
assert.equal(pair(seats,geometry).rank,0,'Adjacent pair takes priority over cheaper separated seats');
assert.equal(pair(seats.slice(2),geometry).rank,1,'Nearby seats in different rows are eligible');
const aisle=structuredClone(geometry);aisle[1][4]=2;
assert.equal(pair(seats.slice(0,2),aisle).rank,1,'Aisle groups must not be called adjacent');
const gap=structuredClone(geometry);gap[1][0]=100;
assert.equal(pair(seats.slice(0,2),gap).rank,2,'Consecutive numbers across a large gap are separated');

const fixture=JSON.parse(fs.readFileSync(new URL('./fixtures/eurotrash-public.json',import.meta.url)));
const originalFixture=structuredClone(fixture);
const dates=['2026-12-07T19:30:00','2026-12-08T14:30:00','2026-12-19T14:30:00','2026-12-19T19:30:00'];
fixture.instances.forEach((item,i)=>{item.start=item.startUtc=dates[i];fixture.availability.data.find(row=>row.eventInstanceId===item.id).startUtc=dates[i]+'Z';});
const now=Date.parse('2026-12-06T18:00:00Z');
Date.now=()=>now;
for(let day=1;day<=31;day++)for(const hour of [12,16,17,19]){
 const date='2026-12-'+String(day).padStart(2,'0');
 const start=Date.parse(date+'T'+String(hour).padStart(2,'0')+':00:00Z');
 const weekday=new Date(start).getUTCDay();
 const wanted=start>now&&day<=19&&([0,6].includes(weekday)||hour>=17);
 assert.equal(eligible(date+'T'+String(hour).padStart(2,'0')+':00:00',now),wanted,`Requested date/time: ${date}, ${hour}`);
}
assert(eligible('2026-12-19T16:59:00Z',now),'All weekend start times now eligible');
assert(eligible('2026-12-16T19:00:00Z',now),'Previously excluded weekday is now eligible');
assert(!eligible('2026-12-19T20:00:00Z',Date.parse('2026-12-20T00:00:00Z')),'Monitoring ends after official final day');
assert(!eligible('2027-01-09T19:30:00Z',now),'January must be excluded');
assert(!eligible('2026-12-07T19:30:00Z',Date.parse('2026-12-07T20:00:00Z')),'Past starts must be excluded');
assert.equal(DATE_RULES.endDate,'2026-12-19');
assert.equal(MONITORING.young,false);
const noPrices=async()=>{throw Error('Sold out must not request prices');};
const empty=await youngPublicResult(fixture.instances,fixture.availability,now,noPrices);
assert.equal(empty.checked,3,'Both final-day shows must be checked');
assert.equal(empty.skipped,1,'Weekday matinee must be excluded');
assert.deepEqual(empty.returns,{});
const january=await youngPublicResult(originalFixture.instances.slice(2),originalFixture.availability,now,noPrices);
assert.equal(january.checked,0,'Excluded January dates require no price requests');
assert(january.noEligiblePerformances);

const incomplete=structuredClone(fixture.availability);
incomplete.data.pop();
await assert.rejects(youngPublicResult(fixture.instances,incomplete,now,noPrices),/Incomplete/);

const positive=structuredClone(fixture.availability);
const target=positive.data.find(x=>x.eventInstanceId===fixture.instances[0].id);
const zoneB='395AJGLVBKBRNNPQKBQCQSLCMKNKCQTCL';
target.availability.find(x=>x.priceBand===zoneB).count=2;
const result=await youngPublicResult(fixture.instances,positive,now,async()=>fixture.prices);
assert.equal(Object.keys(result.returns).length,1);
assert.deepEqual(result.matches,{},'Unverified fees/proximity must never become a confirmed match');
const expensive=structuredClone(fixture.prices);
for(const p of expensive.prices)p.amount=81;
assert.deepEqual((await youngPublicResult(fixture.instances,positive,now,async()=>expensive)).returns,{});

const accessible=structuredClone(fixture.availability);
accessible.data.find(x=>x.eventInstanceId===target.eventInstanceId).availability.find(x=>x.priceBand==='369ALKJMJJHJCQJKTSSQRRDQBMHPSVSKM').count=2;
assert.deepEqual((await youngPublicResult(fixture.instances,accessible,now,async()=>fixture.prices)).returns,{},'Accessible-only inventory must not alert as ordinary availability');

let calls=0,saved;
globalThis.fetch=async url=>{
 assert(!String(url).includes('youngvic'),'Disabled Eurotrash must never be requested');
 calls++;
 if(String(url).includes('getbymonth'))return Response.json({events:Array.from({length:43},(_,i)=>({id:100+i,eventTemplateCode:'SPVWF01M',localDate:'2026-12-07T19:00:00'}))});
 return Response.json({eventId:Number(String(url).split('/').pop()),mapSeats:[],priceMaps:[]});
};
const env={STATE:{async get(){return null},async put(_,value){saved=JSON.parse(value)}}};
await worker.fetch(new Request('https://example.com/check'),env);
assert.equal(calls,42,'Sweep must stay below the Free public subrequest allowance');
assert.match(saved.providers.soho.error,/budget/);
assert.equal(saved.providers.young.disabled,true);
assert.equal(saved.providers.young.checked,0);
console.log('Eurotrash public API, complete dates, price/access exclusions and Free request budget: passed');

// Disabling Eurotrash also silences previously saved errors and return alerts.
let disabledCalls=0,disabledSaved,disabledWork;
globalThis.fetch=async url=>{
 disabledCalls++;
 if(String(url).includes('/play/the-cherry-orchard-tickets'))return new Response('React.createElement(LTD.EventDetail, '+JSON.stringify({eventId:6178,eventName:'The Cherry Orchard',venueUrlId:'harold-pinter-theatre-london',bookingCalendarData:{performances:[{performanceId:780963,performanceDate:'2027-01-06T14:30:00'}]}})+'), document.getElementById',{headers:{'content-type':'text/html'}});
 assert(String(url).includes('getbymonth'),'No Eurotrash requests or Telegram messages for disabled historical state');
 return Response.json({events:[{id:999,eventTemplateCode:'SPVWF01M',localDate:'2026-12-08T13:00:00'}]});
};
const disabledEnv={TELEGRAM_BOT_TOKEN:'test',TELEGRAM_CHAT_ID:'test',STATE:{
 async get(){return {attemptAt:now-700000,announced:true,providers:{young:{error:'old provider error',returns:{old:{date:'2026-12-14T19:30:00'}}}}};},
 async put(_,value){disabledSaved=JSON.parse(value);}
}};
await worker.scheduled({cron:'*/15 * * * *'},disabledEnv,{waitUntil:p=>{disabledWork=p;}});
await disabledWork;
assert.equal(disabledCalls,2);
assert.equal(disabledSaved.providers.young.disabled,true);
assert.equal(disabledSaved.providers.young.error,undefined);
assert.equal(disabledSaved.providers.soho.checked,0);
console.log('Eurotrash disable suppresses all requests and historical alerts; full-run Soho dates passed.');
