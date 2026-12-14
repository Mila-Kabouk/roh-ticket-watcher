// Public GET availability only. Never call validation, basket or reservation endpoints.
export const CHERRY_RULES={timezone:'Europe/London',dates:['2026-12-17','2026-12-21','2026-12-22','2026-12-28','2026-12-29','2027-01-02','2027-01-04','2027-01-05','2027-01-06','2027-01-07','2027-01-08','2027-01-09'],quantity:2,maxPairPence:17000,adjacentRequired:true,weekdayEarliestHour:17,weekendsAllowMatinees:true};
const LTD='https://www.londontheatredirect.com',SPDP='https://spdp.londontheatredirect.com';
const PAGE=LTD+'/play/the-cherry-orchard-tickets';
export function cherryEligible(start,now){
 if(typeof start!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(start))throw Error('Unknown Cherry Orchard date');
 const d=new Date(start+'Z'); // All requested dates are London GMT.
 return Number.isFinite(+d)&&+d>now&&CHERRY_RULES.dates.includes(start.slice(0,10))&&([0,6].includes(d.getUTCDay())||d.getUTCHours()>=17);
}
export function cherryCalendar(html){
 const m=html.match(/React\.createElement\(LTD\.Event, (\{.*?\})\), document.getElementById/);
 // Component name can vary between site releases, but identity is mandatory.
 const candidates=m?[m]:[...html.matchAll(/React\.createElement\(LTD\.\w+, (\{.*?\})\), document.getElementById/g)];
 for(const row of candidates){const d=JSON.parse(row[1]);if(d.eventId!==6178||d.eventName!=='The Cherry Orchard'||d.venueUrlId!=='harold-pinter-theatre-london')continue;
  const events=d.bookingCalendarData?.performances;
  if(!Array.isArray(events)||!events.length||d.bookingUrlPattern&&d.bookingUrlPattern!=='/booking/the-cherry-orchard-tickets/{date}/{performanceId}')continue;
  const seen=new Set();for(const e of events){if(!Number.isInteger(e.performanceId)||seen.has(e.performanceId)||typeof e.performanceDate!=='string')throw Error('Ambiguous Cherry Orchard calendar');seen.add(e.performanceId);}
  return events;
 }
 throw Error('Cherry Orchard production calendar unavailable');
}
export function cherryPairs(data,scheme){
 if(!Array.isArray(data.Ts)||!Array.isArray(data.Ats)||!Array.isArray(data.GAs)||data.GAs.length||!Array.isArray(scheme.Seats))throw Error('Unknown Cherry Orchard inventory');
 const geo=new Map(),seats=new Map(),alerts=new Map(data.Ats.map(a=>[a.AtId,a.D]));
 for(const g of scheme.Seats){if(geo.has(g.Iid))throw Error('Duplicate map seat');geo.set(g.Iid,g);}
 for(const s of data.Ts){
  if(typeof s.Iid!=='string'||typeof s.A!=='string'||typeof s.R!=='string'||!Number.isInteger(s.N)||typeof s.SP!=='number'||!Number.isFinite(s.SP)||s.SP<0||!geo.has(s.Iid)||!alerts.has(s.AtId)||seats.has(s.Iid))throw Error('Incomplete seat/price data');
  const note=alerts.get(s.AtId);if(typeof note!=='string')throw Error('Unknown seat condition');
  if(/wheelchair|companion|carer|accessible|standing|package/i.test(note+' '+s.A+' '+(s.Pr||'')))continue;
  const g=geo.get(s.Iid);if(g.Row!==s.R||Number(g.Seat)!==s.N||!Number.isFinite(g.X)||!Number.isFinite(g.Y))throw Error('Seat map mismatch');
  seats.set(s.Iid,{key:s.Iid,area:s.A,row:s.R,number:s.N,pence:Math.round(s.SP*100),note,x:g.X,y:g.Y});
 }
 const found=[];const byLabel=new Map([...seats.values()].map(s=>[`${s.area}|${s.row}|${s.number}`,s]));
 for(const a of seats.values()){
  const b=byLabel.get(`${a.area}|${a.row}|${a.number+1}`);if(!b)continue;
  const distance=Math.hypot(a.x-b.x,a.y-b.y),total=a.pence+b.pence;
  if(distance>25||distance<1||total>CHERRY_RULES.maxPairPence)continue;
  found.push({seats:[a,b].map(({x,y,...s})=>s),total,proximity:'два соседних места по схеме'});
 }
 return found.sort((a,b)=>a.total-b.total||a.seats[0].key.localeCompare(b.seats[0].key));
}
export async function cherrySweep(now,get){
 if(now>=Date.parse('2027-01-10T00:00:00Z'))return {expired:true,checked:0,checkedDates:[],matches:{}};
 const events=cherryCalendar(await get(PAGE,true));let scheme;const matches={},checkedDates=[];
 for(const e of events){
  if(!cherryEligible(e.performanceDate,now))continue;
  const data=await get(SPDP+'/seating-plan/availability?'+new URLSearchParams({p:String(e.performanceId),locale:'en-GB'}));
  scheme ||= await get(SPDP+'/GetSeatingPlanScheme.ashx?'+new URLSearchParams({performanceId:String(e.performanceId),locale:'en-GB'}));
  const pairs=cherryPairs(data,scheme);checkedDates.push(e.performanceDate);
  // One cheapest adjacent pair per performance; unchanged results stay quiet.
  if(pairs.length){const pair=pairs[0],key=[e.performanceId,...pair.seats.map(s=>s.key+':'+s.pence)].join('|');matches[key]={id:e.performanceId,date:e.performanceDate,pair,url:LTD+'/booking/the-cherry-orchard-tickets/'+e.performanceDate.slice(5,7)+'-'+e.performanceDate.slice(0,4)+'/'+e.performanceId};}
 }
 return {checked:checkedDates.length,checkedDates,matches,scope:'two adjacent seats; combined public selling prices at most £170; seat restrictions included in alerts',source:'London Theatre Direct public calendar, seat availability and geometry'};
}
