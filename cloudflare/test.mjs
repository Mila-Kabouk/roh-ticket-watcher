import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker, {youngPublicResult,pair,eligible,DATE_RULES} from './worker.mjs';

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
const dates=['2026-12-07T19:30:00','2026-12-08T14:30:00','2026-12-20T14:30:00','2026-12-20T19:30:00'];
fixture.instances.forEach((item,i)=>{item.start=item.startUtc=dates[i];fixture.availability.data.find(row=>row.eventInstanceId===item.id).startUtc=dates[i]+'Z';});
const now=Date.parse('2026-12-06T18:00:00Z');
Date.now=()=>now;
for(let day=1;day<=31;day++)for(const hour of [12,16,17,19]){
 const date='2026-12-'+String(day).padStart(2,'0');
 const wanted=[12,13,20].includes(day)||([7,8,11,14,15,19].includes(day)&&hour>=17);
 assert.equal(eligible(date+'T'+String(hour).padStart(2,'0')+':00:00',now),wanted,`Requested date/time: ${date}, ${hour}`);
}
assert(!eligible('2026-12-19T16:59:00Z',now),'Saturday 19 December is evening-only');
assert(!eligible('2027-01-09T19:30:00Z',now),'January must be excluded');
assert(!eligible('2026-12-07T19:30:00Z',Date.parse('2026-12-07T20:00:00Z')),'Past starts must be excluded');
assert.deepEqual(DATE_RULES.anyTimeDates,['2026-12-12','2026-12-13','2026-12-20']);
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
 calls++;
 if(String(url).includes('getbymonth'))return Response.json({events:Array.from({length:43},(_,i)=>({id:100+i,eventTemplateCode:'SPVWF01M',localDate:'2026-12-07T19:00:00'}))});
 return Response.json({eventId:Number(String(url).split('/').pop()),mapSeats:[],priceMaps:[]});
};
const env={STATE:{async get(){return null},async put(_,value){saved=JSON.parse(value)}}};
await worker.fetch(new Request('https://example.com/check'),env);
assert.equal(calls,42,'Sweep must stay below the Free public subrequest allowance');
assert.match(saved.providers.soho.error,/budget/);
assert.match(saved.providers.young.error,/budget/);
console.log('Eurotrash public API, complete dates, price/access exclusions and Free request budget: passed');
