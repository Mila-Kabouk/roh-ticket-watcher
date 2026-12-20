import {cherrySweep,CHERRY_RULES} from './cherry.mjs';
import {rohSweep,rohStatus,ROH_CRON} from './roh.mjs';
const SOHO='https://ticketing.sohoplace.org';
const YOUNG='https://www.youngvic.org';
const YOUNG_API='https://book.youngvic.org/youngvic/api/v3';
const YOUNG_EVENT='10601APSKMRRDLKDGKBKNPNLTDRGCSHLR';
const HEADERS={'User-Agent':'roh-ticket-watcher/2.1 (read-only availability checker)','Accept':'application/json'};
const STATE_KEY='theatre-state-v1';
export const DATE_RULES={timezone:'Europe/London',eveningEarliestHour:17,weekendsAllowMatinees:true,allRemainingDates:true,endDate:'2026-12-19',januaryIncluded:false};
export const MONITORING={soho:true,young:false,cherry:false};
const tz=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});

export function londonParts(value){const parts=Object.fromEntries(tz.formatToParts(new Date(value)).map(x=>[x.type,x.value]));return {...parts,date:`${parts.year}-${parts.month}-${parts.day}`};}
export function eligible(start,now=Date.now()){
 const d=new Date(/[Zz]|[+-]\d\d:\d\d$/.test(start)?start:start+'Z');
 if(!Number.isFinite(d.getTime()))throw Error('Invalid performance date');
 const p=londonParts(d);
 return d.getTime()>now&&p.date<=DATE_RULES.endDate&&(['Sat','Sun'].includes(p.weekday)||Number(p.hour)>=DATE_RULES.eveningEarliestHour);
}
function amount(value){if(typeof value!=='number'||!Number.isFinite(value)||value<0)throw Error('Unknown ticket price');return Math.round(value*100);}
export function pricedSeats(data,eventId){
 if(data.eventId!==eventId||!Array.isArray(data.mapSeats)||!Array.isArray(data.priceMaps))throw Error('Unknown inventory format');
 if(data.mapGASections?.length)throw Error('General admission requires a separate quantity check');
 const prices=new Map();
 for(const p of data.priceMaps){
  if(p.requirePackagePurchase||p.hasPackages)continue;
  const total=Math.max(amount(p.discountedDisplayPrice),amount(p.discountedPrice)+amount(p.feeTotal));
  if(prices.has(p.priceKey)&&prices.get(p.priceKey)!==total)throw Error('Conflicting prices');
  prices.set(p.priceKey,total);
 }
 const kill=new Set(data.killSeatKeys||[]),seen=new Set(),seats=[];
 for(const s of data.mapSeats){
  if(s.eventId!==eventId)throw Error('Inventory event mismatch');
  if(s.isReserved!==false||s.isKill!==false||s.holdSubclassId!=null||s.adaType!=='None'||s.lockedPromotionIds?.length||s.packageIds?.length||kill.has(s.key))continue;
  if(!prices.has(s.priceKey))throw Error('Available seat has no ordinary public price');
  if(seen.has(s.key))throw Error('Duplicate seat');seen.add(s.key);
  if(prices.get(s.priceKey)<=8000)seats.push({key:s.key,pence:prices.get(s.priceKey),alert:s.seatAlertId});
 }
 return data.orderTicketLimit!=null&&data.orderTicketLimit<2?[]:seats;
}
export function pair(seats,geometry){
 const map=new Map(geometry.map(x=>[x[3],{x:Number(x[0]),y:Number(x[1]),group:x[4]}]));
 const labels=new Map(),points=seats.map((seat,index)=>{
  const point=map.get(seat.key),m=seat.key.match(/^(.*)-([^-]+)-(\d+)$/);
  if(!point||!m||!Number.isFinite(point.x)||!Number.isFinite(point.y))throw Error('Unknown seat label or public map');
  const label=m[1]+'\0'+m[2]+'\0'+Number(m[3]);
  if(labels.has(label))throw Error('Ambiguous seat numbering');labels.set(label,index);
  return {...point,section:m[1],row:m[2],number:Number(m[3])};
 });
 let best=null;
 function consider(i,j,rank,d2){
  if(i>j)[i,j]=[j,i];const total=seats[i].pence+seats[j].pence;
  if(!best||rank<best.rank||(rank===best.rank&&(total<best.total||(total===best.total&&(d2<best.d2||(d2===best.d2&&(i<best.i||(i===best.i&&j<best.j))))))))best={i,j,rank,total,d2};
 }
 // Find adjacent seats in linear time before considering any separated pairs.
 for(let i=0;i<points.length;i++){
  const p=points[i],j=labels.get(p.section+'\0'+p.row+'\0'+(p.number+1));
  if(j===undefined)continue;const q=points[j],d2=(p.x-q.x)**2+(p.y-q.y)**2;
  if(p.group===q.group&&d2<=625)consider(i,j,0,d2);
 }
 if(!best){
  const buckets=new Map();
  for(let i=0;i<points.length;i++){
   const p=points[i],x=Math.floor(p.x/40),y=Math.floor(p.y/40);
   for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(const j of buckets.get(p.section+'\0'+(x+dx)+'\0'+(y+dy))||[]){
    const q=points[j],d2=(p.x-q.x)**2+(p.y-q.y)**2;if(d2<=1600)consider(i,j,1,d2);
   }
   const key=p.section+'\0'+x+'\0'+y;if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(i);
  }
 }
 if(!best)for(let i=0;i<points.length;i++)for(let j=i+1;j<points.length;j++){
  const p=points[i],q=points[j],d2=(p.x-q.x)**2+(p.y-q.y)**2;
  consider(i,j,2,d2);
 }
 if(!best)return null;
 return {seats:[seats[best.i],seats[best.j]],rank:best.rank,total:best.total,distance:Math.sqrt(best.d2),proximity:['рядом по схеме','близко по схеме','раздельные места'][best.rank]};
}
async function jsonGet(url,budget){
 if(budget&&++budget.used>42)throw Error('Public request budget reached; check incomplete');
 const r=await fetch(url,{headers:HEADERS,redirect:'manual',signal:AbortSignal.timeout(20000)});
 if(!r.ok||!(r.headers.get('content-type')||'').includes('application/json')){await r.body?.cancel();throw Error(`Public data unavailable: HTTP ${r.status}`);}
 return await r.json();
}
async function cherry(now,budget){
 return cherrySweep(now,async(url,html=false)=>{
  if(!html)return jsonGet(url,budget);
  if(++budget.used>42)throw Error('Public request budget reached; check incomplete');
  const r=await fetch(url,{headers:{...HEADERS,Accept:'text/html'},redirect:'manual',signal:AbortSignal.timeout(20000)});
  if(!r.ok||!(r.headers.get('content-type')||'').includes('text/html')){await r.body?.cancel();throw Error('Cherry Orchard calendar HTTP '+r.status);}
  return r.text();
 });
}
async function soho(now,budget){
 const local=londonParts(now);if(local.date>DATE_RULES.endDate)return {checked:0,skipped:0,matches:{},checkedDates:[],expired:true};
 const query=new URLSearchParams({requestedTime:`${local.year}/${local.month}/01`,salesChannel:'Web',promoCode:''});
 const calendar=await jsonGet(SOHO+'/api/consumer/events/v2/getbymonth/SPVWF01M?'+query,budget);
 if(!Array.isArray(calendar.events)||!calendar.events.length)throw Error('No public Soho calendar');
 let checked=0,skipped=0,map=null;const matches={},checkedDates=[];
 for(const event of calendar.events){
  if(event.eventTemplateCode!=='SPVWF01M'||!Number.isInteger(event.id))throw Error('Wrong Soho production');
  if(!eligible(event.localDate,now)||event.beforeOnSaleDate||event.isPresale){skipped++;continue;}
  const inventory=await jsonGet(SOHO+'/api/consumer/eventinventory/'+event.id,budget);
  const seats=pricedSeats(inventory,event.id);checked++;checkedDates.push(event.localDate);
  if(seats.length<2)continue;
  const meta=await jsonGet(SOHO+'/api/events/'+event.id,budget);
  if(meta.ID!==event.id||meta.LocalDate!==event.localDate||meta.Venue?.IsoCurrencyCode!=='GBP'||meta.RequireRecaptcha||meta.HideFeesUntilCheckout)throw Error('Date/currency/final-price validation unavailable');
  map ||= await jsonGet(SOHO+'/api/svg/svgdata/11515',budget);
  if(!Array.isArray(map))throw Error('Unknown public map');
  const found=pair(seats,map);
  if(found){const key=[event.id,...found.seats.map(x=>`${x.key}:${x.pence}`)].join('|');matches[key]={id:event.id,date:event.localDate,pair:found,url:SOHO+'/shop/tickets/series/SPVWF01M/'+event.urlSafeName};}
 }
 return {checked,skipped,matches,checkedDates,...(!checked?{noEligiblePerformances:true}:{}),scope:'two tickets at most £80 each; stated seat-level fees included'};
}
export function youngResult(items,now){
 if(!Array.isArray(items)||!items.length)throw Error('No public Young Vic calendar');
 let checked=0,skipped=0;const returns={};
 for(const item of items){
  if(item.event_title!=='Eurotrash')throw Error('Wrong Young Vic production');
  if(!eligible(item.start_datetime,now)){skipped++;continue;}
  checked++;
  if(item.status==='SDO'||item.status==='CAN')continue;
  if(typeof item.status!=='string'||!/^https:\/\/tickets\.youngvic\.org\/events\//.test(item.booking_url||''))throw Error('Unknown Young Vic booking status');
  returns[String(item.id)]={date:item.start_datetime,url:item.booking_url,status:item.status};
 }
 return {checked,skipped,matches:{},returns,scope:'dated calendar; price and two-seat availability require manual verification'};
}
async function young(now,budget){
 if(londonParts(now).date>'2026-12-20')return {checked:0,skipped:0,matches:{},returns:{},expired:true};
 const start=londonParts(now).date;
 const instances=await jsonGet(YOUNG_API+'/events/'+YOUNG_EVENT+'/instances?'+new URLSearchParams({start_from:start}),budget);
 // The API's upper date bound is midnight; include the entire final day.
 const availability=await jsonGet(YOUNG_API+'/events/'+YOUNG_EVENT+'/availability?'+new URLSearchParams({start_from:start,start_to:'2026-12-21'}),budget);
 return await youngPublicResult(instances,availability,now,async item=>jsonGet(YOUNG_API+'/instances/'+encodeURIComponent(item.id)+'/price-list',budget));
}
export async function youngPublicResult(instances,data,now,getPrices){
 if(!Array.isArray(instances)||!instances.length||!Array.isArray(data.data))throw Error('No public Eurotrash ticketing calendar');
 const rows=new Map();for(const row of data.data){if(rows.has(row.eventInstanceId))throw Error('Duplicate Eurotrash inventory');rows.set(row.eventInstanceId,row);}
 let checked=0,skipped=0;const returns={},priceCache=new Map(),checkedDates=[];
 for(const item of instances){
  if(item.event?.id!==YOUNG_EVENT||!/^\d+[A-Z]+$/.test(item.id||'')||item.attribute_ProjectName!=='Main House Show - Eurotrash')throw Error('Wrong Eurotrash ticketing production');
  if(!eligible(item.startUtc,now)||item.start.slice(0,10)>'2026-12-20'||item.cancelled||!item.isOnSale){skipped++;continue;}
  const row=rows.get(item.id);
  if(!row||!Number.isInteger(row.capacity)||row.capacity<=0||!Array.isArray(row.availability)||new Date(row.startUtc).getTime()!==new Date(item.startUtc+'Z').getTime())throw Error('Incomplete Eurotrash inventory');
  const counts=new Map();
  for(const band of row.availability){
   if(!Number.isInteger(band.count)||band.count<0||!['Available','Unavailable'].includes(band.status)||typeof band.priceBand!=='string')throw Error('Unknown Eurotrash availability');
   if(band.status==='Available'){if(counts.has(band.priceBand))throw Error('Duplicate Eurotrash price band');counts.set(band.priceBand,band.count);}
  }
  checked++;checkedDates.push(item.start);
  if([...counts.values()].reduce((a,b)=>a+b,0)<2)continue;
  if(!item.priceList?.id)throw Error('Unknown Eurotrash price list');
  let priceList=priceCache.get(item.priceList.id);if(!priceList){priceList=await getPrices(item);priceCache.set(item.priceList.id,priceList);}
  if(priceList.id!==item.priceList.id||!Array.isArray(priceList.prices))throw Error('Wrong Eurotrash prices');
  const ordinary=new Map();
  for(const p of priceList.prices){
   if(p.ticketType?.name!=='Standard'||p.isBandDefault!==true||!/^Zone [A-Z]$/.test(p.priceBand?.name||''))continue;
   const pence=amount(p.amount);if(pence>8000)continue;
   if(ordinary.has(p.priceBand.id)&&ordinary.get(p.priceBand.id)!==pence)throw Error('Ambiguous Eurotrash ordinary price');ordinary.set(p.priceBand.id,pence);
  }
  const bands=[...ordinary].filter(([id])=>counts.get(id)>0).map(([id,pence])=>({id,pence,count:counts.get(id)}));
  const count=bands.reduce((n,b)=>n+b.count,0);
  if(count>=2)returns[item.id]={date:item.start,status:'Standard seats available',available:count,bands,url:'https://tickets.youngvic.org/events/'+YOUNG_EVENT+'/'+item.id+'/'};
 }
 return {checked,skipped,matches:{},returns,checkedDates,...(!checked?{noEligiblePerformances:true}:{}),source:'official public Spektrix API',scope:'at least two ordinary Standard seats with face prices at most £80; total fees and proximity require manual verification'};
}
async function telegram(env,message){
 const r=await fetch('https://api.telegram.org/bot'+env.TELEGRAM_BOT_TOKEN+'/sendMessage',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:env.TELEGRAM_CHAT_ID,text:message.slice(0,4000),disable_web_page_preview:true})});
 if(!r.ok)throw Error('Telegram delivery failed: HTTP '+r.status);
 const d=await r.json();if(!d.ok)throw Error('Telegram rejected notification');
}
function fmtPence(value){return '£'+(value/100).toFixed(2);}
async function sweep(env,notify=false){
 if(!env.STATE)throw Error('State storage not configured');
 const now=Date.now();const canNotify=notify&&!!(env.TELEGRAM_BOT_TOKEN&&env.TELEGRAM_CHAT_ID);const state=await env.STATE.get(STATE_KEY,'json')||{providers:{}};
 // Disabled providers must neither fetch calendars nor produce alerts/recovery notices.
 state.providers.cherry={enabled:false,disabled:true,checked:0,matches:{},reason:'Disabled by user on 2026-12-20'};
 state.providers.young={enabled:false,disabled:true,checked:0,matches:{},returns:{},reason:'Disabled by user on 2026-12-13'};
 if(now-(state.attemptAt||0)<600000)return state; // Prevent public requests multiplying theatre checks.
 state.attemptAt=now;
 const requestBudget={used:0};
 for(const [name,check] of [['soho',soho]]){
  const old=state.providers[name]||{};
  try{
   const result=await check(now,requestBudget);const notices=[];
   for(const [key,m] of Object.entries(result.matches))if(!old.matches?.[key])notices.push(`🎟️ ${name==='cherry'?'The Cherry Orchard':'Who’s Afraid of Virginia Woolf?'}\n${m.date.replace('T',' ')} — Лондон\n${m.pair.seats.map(s=>`${s.key}: ${fmtPence(s.pence)}${s.note?' — '+s.note:''}`).join('\n')}\n${m.pair.proximity}; сумма ${fmtPence(m.pair.total)}\n${m.url}`);
   for(const [key,m] of Object.entries(result.returns||{}))if(!old.returns?.[key])notices.push(`🎭 Eurotrash: изменился статус подходящей даты — проверьте наличие\n${m.date.replace('T',' ')}\nЦена до £80 и наличие двух мест пока НЕ подтверждены — проверьте вручную.\n${m.url}`);
   if(old.error)notices.push(`✅ Серверная проверка ${name==='soho'?'@sohoplace':name==='cherry'?'The Cherry Orchard':'Eurotrash'} восстановлена.`);
   if(canNotify&&notices.length)await telegram(env,notices.join('\n\n'));
   // HTTP previews never consume notification transitions.
   if(canNotify||!notices.length)state.providers[name]={...result,lastSuccess:new Date(now).toISOString()};
   else state.providers[name]={...old,preview:result,lastPreview:new Date(now).toISOString()};
  }catch(error){
   const message=String(error.message||'Check failed').slice(0,250);
   if(canNotify&&(old.error!==message||!old.healthNotified))await telegram(env,`⚠️ Серверная проверка ${name==='soho'?'@sohoplace':name==='cherry'?'The Cherry Orchard':'Eurotrash'} не завершена. Отсутствие билетов не подтверждено.\n${message}`);
   state.providers[name]={...old,error:message,healthNotified:canNotify,lastAttempt:new Date(now).toISOString()};
  }
 }
 if(notify&&!state.announced&&env.TELEGRAM_BOT_TOKEN&&env.TELEGRAM_CHAT_ID&&Object.values(state.providers).every(p=>!p.error)){
  await telegram(env,'✅ Бесплатный серверный watcher запущен в Cloudflare. Проверки каждые 15 минут независимо от Mac.\nWho’s Afraid of Virginia Woolf?: 2 билета до £80 каждый, рядом/близко в приоритете. Все будущие даты до 19 декабря 2026 включительно; будни с 17:00, выходные — любое время.\nEurotrash отключён. Билеты не бронируются.');
  state.announced=true;
 }
 state.updatedAt=new Date().toISOString();
 await env.STATE.put(STATE_KEY,JSON.stringify(state));
 return state;
}
export default {
 async fetch(request,env){
  const path=new URL(request.url).pathname;
  if(request.method!=='GET'||!['/status','/check'].includes(path))return new Response('Theatre watcher. GET /status.',{status:404});
  try{
   const state=path==='/check'?await sweep(env,false):await env.STATE.get(STATE_KEY,'json');
   return Response.json({platform:'Cloudflare Workers Free',intervalMinutes:15,monitoring:MONITORING,newShowDateRules:DATE_RULES,cherryOrchardRules:CHERRY_RULES,telegramConfigured:!!(env.TELEGRAM_BOT_TOKEN&&env.TELEGRAM_CHAT_ID),state,roh:await rohStatus(env)},{headers:{'Cache-Control':'no-store'}});
  }catch(error){return Response.json({error:String(error.message||'Check failed')},{status:503});}
 },
 async scheduled(event,env,ctx){
  if(event.cron===ROH_CRON)ctx.waitUntil(rohSweep(env,{scheduledTime:event.scheduledTime,send:message=>telegram(env,message)}));
  else ctx.waitUntil(sweep(env,true));
 }
};
