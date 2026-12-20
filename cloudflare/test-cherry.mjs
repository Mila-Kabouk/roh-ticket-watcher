import assert from 'node:assert/strict';
import fs from 'node:fs';
import {cherryEligible,cherryCalendar,cherryPairs,cherrySweep,CHERRY_RULES} from './cherry.mjs';
const now=Date.parse('2026-12-14T12:00:00Z');
for(const date of CHERRY_RULES.dates)for(const hour of [14,17,19]){
 const start=date+'T'+hour+':30:00';
 assert.equal(cherryEligible(start,now),[0,6].includes(new Date(start+'Z').getUTCDay())||hour>=17);
}
assert(!cherryEligible('2026-12-18T19:30:00',now));
assert(!cherryEligible('2027-01-03T19:30:00',now));
assert(!cherryEligible('2027-01-09T19:30:00',Date.parse('2027-01-10T00:00:00Z')));
const scheme={Seats:[{Iid:'Stalls-A-1',Row:'A',Seat:'1',X:0,Y:0},{Iid:'Stalls-A-2',Row:'A',Seat:'2',X:20,Y:0}]};
const data={Ts:[1,2].map((N)=>({Iid:'Stalls-A-'+N,A:'Stalls',R:'A',N,SP:N===1?79:91,AtId:1})),Ats:[{AtId:1,D:'Clear View'}],GAs:[]};
assert.equal(cherryPairs(data,scheme)[0].total,17000,'Mixed prices allowed up to combined £170');
data.Ts[1].SP=91.01;assert.equal(cherryPairs(data,scheme).length,0);data.Ts[1].SP=79;
scheme.Seats[1].X=50;assert.equal(cherryPairs(data,scheme).length,0,'Consecutive seats across aisle excluded');scheme.Seats[1].X=20;
data.Ats[0].D='Wheelchair companion';assert.equal(cherryPairs(data,scheme).length,0);data.Ats[0].D='Restricted view';assert(cherryPairs(data,scheme)[0].seats[0].note);
assert.throws(()=>cherryPairs({...data,Ts:[{...data.Ts[0],SP:null}]},scheme));
const calendar={eventId:6178,eventName:'The Cherry Orchard',venueUrlId:'harold-pinter-theatre-london',bookingCalendarData:{performances:[{performanceId:780946,performanceDate:'2026-12-17T19:30:00'},{performanceId:780963,performanceDate:'2027-01-06T14:30:00'}]}};
const html='React.createElement(LTD.EventDetail, '+JSON.stringify(calendar)+'), document.getElementById';
assert.equal(cherryCalendar(html).length,2);assert.throws(()=>cherryCalendar(html.replace('6178','9999')));
const urls=[];const result=await cherrySweep(now,async(url,isHtml)=>{urls.push(url);return isHtml?html:url.includes('Scheme')?scheme:data;});
assert.equal(result.checked,1);assert.equal(Object.keys(result.matches).length,1);assert(urls.every(u=>!u.includes('basket')&&!u.includes('Validate')));assert.equal(urls.length,3);
console.log('Cherry Orchard: date whitelist, weekends, strict adjacency, mixed pair budget, identity, restrictions, no booking passed');
// Production disable behavior is tested in test.mjs; adapter tests remain for historical correctness.
