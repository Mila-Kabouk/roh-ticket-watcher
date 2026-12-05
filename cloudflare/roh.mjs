// Original ROH seat criteria, copied from config.json; regression-tested for equality.
export const ROH_CONFIG={"version":1,"seat_selection":{"screen_id":2,"rows":{"A":[[4,8],[106,111]],"B":[[6,15],[98,106]],"C":[[12,16],[97,101]]}},"productions":[{"slug":"the-magic-flute-david-mcvicar","name":"The Magic Flute","url":"https://www.rbo.org.uk/production/the-magic-flute-david-mcvicar","active":true,"performances":[{"datetime":"2026-12-13T15:00:00+00:00","id":74797},{"datetime":"2026-12-17T19:15:00+00:00","id":74798},{"datetime":"2026-12-30T12:00:00+00:00","id":74799},{"datetime":"2027-01-01T19:00:00+00:00","id":74800},{"datetime":"2027-01-06T19:15:00+00:00","id":74803},{"datetime":"2027-01-08T12:00:00+00:00","id":74869},{"datetime":"2027-01-14T19:15:00+00:00","id":74802},{"datetime":"2027-01-16T19:00:00+00:00","id":75494},{"datetime":"2027-01-23T19:15:00+00:00","id":74795},{"datetime":"2027-02-06T19:15:00+00:00","id":74806},{"datetime":"2027-02-09T19:15:00+00:00","id":74804},{"datetime":"2027-02-11T19:15:00+00:00","id":74809},{"datetime":"2027-02-14T15:00:00+00:00","id":74808},{"datetime":"2027-02-17T19:15:00+00:00","id":74807}]},{"slug":"the-nutcracker-peter-wright","name":"The Nutcracker","url":"https://www.rbo.org.uk/production/the-nutcracker-peter-wright","active":true,"performances":[{"datetime":"2026-12-03T19:30:00+00:00","id":74567},{"datetime":"2026-12-04T19:00:00+00:00","id":74537},{"datetime":"2026-12-05T14:00:00+00:00","id":74547},{"datetime":"2026-12-05T19:30:00+00:00","id":74578},{"datetime":"2026-12-08T19:30:00+00:00","id":74564},{"datetime":"2026-12-09T19:30:00+00:00","id":74553},{"datetime":"2026-12-11T19:30:00+00:00","id":74559},{"datetime":"2026-12-14T19:00:00+00:00","id":74577},{"datetime":"2026-12-16T13:30:00+00:00","id":74572},{"datetime":"2026-12-16T19:00:00+00:00","id":74554},{"datetime":"2026-12-19T19:00:00+00:00","id":74573},{"datetime":"2026-12-21T19:30:00+00:00","id":74574},{"datetime":"2026-12-22T13:30:00+00:00","id":74551},{"datetime":"2026-12-22T19:00:00+00:00","id":74558},{"datetime":"2026-12-23T13:30:00+00:00","id":74562},{"datetime":"2026-12-23T19:00:00+00:00","id":74575},{"datetime":"2026-12-24T12:30:00+00:00","id":74570},{"datetime":"2026-12-29T13:30:00+00:00","id":74552},{"datetime":"2026-12-29T19:00:00+00:00","id":74560},{"datetime":"2026-12-30T19:30:00+00:00","id":74556},{"datetime":"2026-12-31T14:30:00+00:00","id":74550},{"datetime":"2027-01-02T13:30:00+00:00","id":74549},{"datetime":"2027-01-02T19:00:00+00:00","id":74555},{"datetime":"2027-01-05T19:30:00+00:00","id":74576},{"datetime":"2027-01-07T19:30:00+00:00","id":74563},{"datetime":"2027-01-08T19:30:00+00:00","id":74566},{"datetime":"2027-01-12T19:30:00+00:00","id":74571},{"datetime":"2027-01-13T19:30:00+00:00","id":74561}]}]};

export const ROH_CRON='*/2 * * * *';
export const ROH_STATE='roh-state-v1';
const ROH_STEP=120000, ROH_BATCH=5;
const ROH_TARGETS=ROH_CONFIG.productions.filter(p=>p.active).flatMap(p=>p.performances.map(t=>({...t,name:p.name,slug:p.slug})));
const ROH_SHARDS=Math.ceil(ROH_TARGETS.length/ROH_BATCH);
const ROH_REQUESTED=new Set(Object.entries(ROH_CONFIG.seat_selection.rows).flatMap(([row,ranges])=>ranges.flatMap(([a,b])=>Array.from({length:b-a+1},(_,i)=>row+':'+(a+i)))));
export function rohBatch(time){const shard=Math.floor(time/ROH_STEP)%ROH_SHARDS;return ROH_TARGETS.slice(shard*ROH_BATCH,(shard+1)*ROH_BATCH).filter(t=>Date.parse(t.datetime)>time);}
function rohInt(value){return typeof value==='number'&&Number.isInteger(value)?value:typeof value==='string'&&/^[+-]?\d+$/.test(value.trim())?Number(value):null;}
export function rohSeats(payload){
 // The live endpoint returns a flat authoritative seat array. Fail closed if it changes.
 if(!Array.isArray(payload)||!payload.length)throw Error('Unknown ROH seat format');
 const observed={},available=[];
 for(const s of payload){
  // Reject interstitial/error objects, then skip other screens before parsing
  // their unused seat fields. Most of the 2,342 live records are other screens.
  if(!s||typeof s!=='object'||s.ScreenId==null)throw Object.assign(Error('Unknown ROH record; stopping safely'),{safeStop:true});
  const screen=typeof s.ScreenId==='number'?s.ScreenId:rohInt(s.ScreenId);
  if(screen!==ROH_CONFIG.seat_selection.screen_id||typeof s.SeatRow!=='string')continue;
  const key=s.SeatRow.trim().toUpperCase()+':'+rohInt(s.SeatNumber);if(!ROH_REQUESTED.has(key))continue;
  const status=rohInt(s.SeatStatusId);
  if(status===null)throw Error('Invalid ROH requested seat status; availability unknown');
  if(Object.hasOwn(observed,key)&&observed[key]!==status)throw Error('Conflicting ROH seat statuses');
  observed[key]=status;
 }
 if(!Object.keys(observed).length)throw Error('ROH requested seats not recognized; availability unknown');
 for(const [key,status] of Object.entries(observed))if(status===0)available.push(key);
 return {available:available.sort(),observed:Object.keys(observed)};
}
export async function rohFetch(id,get=fetch){
 if(!ROH_TARGETS.some(t=>t.id===id))throw Error('Unknown ROH performance');
 let r;
 try{r=await get(`https://www.rbo.org.uk/api/v2-proxy/TXN/Performances/${id}/Seats?performanceId=${id}&modeOfSaleId=4&constituentId=0`,{headers:{Accept:'application/json','User-Agent':'roh-ticket-watcher/2.2 (read-only availability notifier)'},redirect:'manual',signal:AbortSignal.timeout(15000)});}catch{throw Error('ROH network error');}
 if([401,403,429].includes(r.status)||r.status>=300&&r.status<400){
  const retry=r.headers.get('retry-after');
  const retryAfterMs=retry&&/^\d+$/.test(retry)?Number(retry)*1000:Math.max(0,Date.parse(retry)-Date.now())||0;
  await r.body?.cancel();throw Object.assign(Error('ROH access stop: HTTP '+r.status),{safeStop:true,retryAfterMs});
 }
 if(!r.ok){await r.body?.cancel();throw Error('ROH HTTP '+r.status);}
 if(!(r.headers.get('content-type')||'').includes('json')){await r.body?.cancel();throw Object.assign(Error('ROH returned non-JSON; stopping safely'),{safeStop:true});}
 // Native JSON decoding avoids materializing and rescanning the entire text.
 // HTML, redirected responses and JSON error/challenge objects fail closed.
 let data;try{data=await r.json();}catch{throw Error('ROH invalid JSON');}
 if(!Array.isArray(data))throw Object.assign(Error('Unknown ROH seat format; stopping safely'),{safeStop:true});
 return rohSeats(data);
}
export function rohMessage(target,newSeats,current){
 const rows=new Map();for(const s of current){const [row,n]=s.split(':');if(!rows.has(row))rows.set(row,[]);rows.get(row).push(Number(n));}
 const adjacent=[];for(const [row,numbers] of rows){numbers.sort((a,b)=>a-b);for(let i=1;i<numbers.length;i++)if(numbers[i]===numbers[i-1]+1)adjacent.push(row+numbers[i-1]+'–'+row+numbers[i]);}
 return `🎟️ ROH: ${target.name}\n${target.datetime.replace('T',' ')} — Лондон\nStalls Circle, выбранные места\n${adjacent.length?'⭐ Рядом: '+adjacent.join(', '):'Пары рядом среди выбранных мест нет'}\nНовые: ${newSeats.join(', ')}\nВсе доступные выбранные: ${current.join(', ')}\nhttps://www.rbo.org.uk/seatmap?performanceId=${target.id}`;
}
export async function rohStatus(env,now=Date.now()){
 const state=await env.STATE.get(ROH_STATE,'json');
 if(!state)return {configured:true,active:false,intervalMinutes:ROH_SHARDS*2,state:null};
 const productions=ROH_CONFIG.productions.filter(p=>p.active).map(p=>{
  const targets=p.performances.filter(t=>Date.parse(t.datetime)>now),entries=targets.map(t=>state.performances?.[t.id]);
  const times=entries.map(x=>x?.lastSuccess).filter(Boolean);
  const lastSuccess=times.length===targets.length&&times.length?times.sort()[0]:null;
  return {name:p.name,expected:targets.length,checked:times.length,lastSuccess,stale:targets.length>0&&(!lastSuccess||now-Date.parse(lastSuccess)>(ROH_SHARDS*2+4)*60000),errors:targets.filter((t,i)=>entries[i]?.error).map((t,i)=>({id:t.id,error:state.performances[t.id].error})),available:targets.flatMap(t=>(state.performances?.[t.id]?.available||[]).length?[{id:t.id,date:t.datetime,seats:state.performances[t.id].available}]:[])};
 });
 return {configured:true,active:true,intervalMinutes:ROH_SHARDS*2,productions,state};
}
export async function rohSweep(env,{scheduledTime=Date.now(),send,get=fetch,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
 if(!env.STATE||!env.TELEGRAM_BOT_TOKEN||!env.TELEGRAM_CHAT_ID)throw Error('ROH storage/Telegram not configured');
 const now=Date.now(),stamp=new Date(now).toISOString();
 const old=await env.STATE.get(ROH_STATE,'json')||{performances:{}};
 if(old.pauseUntil>now||now-(old.attemptAt||0)<90000)return old;
 const state=structuredClone(old);state.attemptAt=now;state.scheduledTime=new Date(scheduledTime).toISOString();
 const targets=rohBatch(scheduledTime).filter(t=>Date.parse(t.datetime)>now),notices=[];let checked=0,errors=0;
 for(const [index,t] of targets.entries()){
  if(index)await sleep(1500);
  const previous=old.performances[t.id]||{};
  try{
   const result=await rohFetch(t.id,get);
   const before=previous.available||[],fresh=result.available.filter(s=>!before.includes(s));
   const available=[...new Set([...result.available,...before.filter(s=>!result.observed.includes(s))])].sort();
   if(fresh.length)notices.push(rohMessage(t,fresh,result.available));
   state.performances[t.id]={name:t.name,date:t.datetime,available,lastSuccess:stamp,found:result.observed.length};checked++;
  }catch(error){
   const message=String(error.message||'ROH check failed').slice(0,200);errors++;
   state.performances[t.id]={...previous,name:t.name,date:t.datetime,error:message,lastAttempt:stamp};
   if(previous.error!==message)notices.push(`⚠️ ROH: проверка ${t.name}, ${t.datetime} не завершена. Наличие билетов неизвестно.\n${message}`);
   if(error.safeStop){state.pauseUntil=now+Math.max(3600000,error.retryAfterMs||0);break;}
  }
 }
 if(!old.announced&&checked&&!errors)notices.unshift(`✅ Серверная проверка ROH запущена бесплатно в Cloudflare, независимо от Mac. Все выбранные показы проверяются примерно раз в ${ROH_SHARDS*2} минут. Критерии мест ROH сохранены.`);
 else if(old.announced&&old.intervalMinutes!==ROH_SHARDS*2&&checked&&!errors)notices.unshift(`ℹ️ ROH: полный цикл проверки всех будущих показов — примерно ${ROH_SHARDS*2} минут. Размер группы уменьшен для стабильной работы на бесплатном тарифе. Критерии мест сохранены.`);
 try{
  // Keep each message whole; never silently truncate a ticket alert.
  let batch='';for(const notice of notices){if(batch.length+notice.length>3500){if(batch)await send(batch);batch='';}batch+=(batch?'\n\n':'')+notice;}if(batch)await send(batch);
  if(!errors&&checked)state.announced=true;
 }catch{
  // Preserve all old transitions on delivery failure so the next pass retries.
  old.attemptAt=now;old.notificationError='Telegram delivery failed';old.lastAttempt=stamp;
  await env.STATE.put(ROH_STATE,JSON.stringify(old));return old;
 }
 state.checked=checked;state.errors=errors;state.updatedAt=new Date().toISOString();delete state.notificationError;
 state.intervalMinutes=ROH_SHARDS*2;
 await env.STATE.put(ROH_STATE,JSON.stringify(state));return state;
}
