"""Bounded public, anonymous GETs. No cookies, credentials, or browser challenges."""
import json
import urllib.request
import urllib.error
from urllib.parse import urlencode
from pathlib import Path

HOST='https://ticketing.sohoplace.org'
CHECKS=[
 ('soho-event',HOST+'/api/events/2020502'),
 ('soho-month',HOST+'/api/consumer/events/v2/getbymonth/SPVWF01M?'+urlencode({'requestedTime':'2026/12/01','salesChannel':'Web','promoCode':''})),
 ('soho-inventory',HOST+'/api/consumer/eventinventory/2020534'),
 ('young-calendar','https://www.youngvic.org/api/attendable/v1/instances/?'+urlencode({'limit':'1000','fields':'title,status,accessible_seating_available,duration,booking_url,start_datetime,end_datetime,notes,event_title,instance_types,access_types,venue,venue_display_name,tags','order':'start_datetime','child_of':'111'})),
]

def main():
 out=Path('public-api-probe');out.mkdir(exist_ok=True)
 for name,url in CHECKS:
  req=urllib.request.Request(url,headers={'User-Agent':'roh-ticket-watcher/2.1 (read-only availability checker)','Accept':'application/json'})
  try:
   with urllib.request.urlopen(req,timeout=25) as r:
    d=json.load(r)
    (out/(name+'.json')).write_text(json.dumps(d))
    print(json.dumps({'name':name,'status':r.status,'keys':list(d),'items':len(d.get('items',d.get('events',d.get('mapSeats',[]))))}),flush=True)
  except urllib.error.HTTPError as exc:
   print(json.dumps({'name':name,'status':exc.code,'blocked':True}),flush=True)
  except Exception as exc:
   print(json.dumps({'name':name,'error':type(exc).__name__}),flush=True)

if __name__=='__main__':main()
