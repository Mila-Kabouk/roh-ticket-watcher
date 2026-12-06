"""Read-only browser checks for nLiven and the public Young Vic listing.

Never click a seat, a best-ticket search, or a purchase/reservation control.
Unknown or blocked pages are errors, never evidence of sold-out tickets.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal, InvalidOperation
import itertools
import json
import logging
import math
import os
from pathlib import Path
import re
import statistics
import shutil
import sys
from zoneinfo import ZoneInfo

from .notification import TelegramNotifier
from filelock import FileLock, Timeout

LOG = logging.getLogger(__name__)
LONDON = ZoneInfo('Europe/London')


class BrowserCheckError(RuntimeError):
    pass


@dataclass(frozen=True)
class PricedSeat:
    label: str
    price: Decimal
    x: float
    y: float


def eligible(start: str, now: datetime, earliest_weekday_hour: int = 17, date_rules: dict | None = None) -> bool:
    dt = datetime.fromisoformat(start.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=LONDON)
    dt = dt.astimezone(LONDON)
    if date_rules is not None:
        day = dt.date().isoformat()
        return dt > now and (day in date_rules['any_time'] or
                             (day in date_rules['evening_only'] and dt.hour >= date_rules['evening_earliest_hour']))
    return dt > now and (dt.weekday() >= 5 or dt.hour >= earliest_weekday_hour)


def money(label: str) -> Decimal:
    match = re.fullmatch(r'\s*£([\d,]+(?:\.\d{2})?)\s*', label)
    if not match:
        raise BrowserCheckError('Unrecognized or ambiguous GBP price')
    try:
        amount = Decimal(match[1].replace(',', ''))
    except InvalidOperation as exc:
        raise BrowserCheckError('Invalid GBP price') from exc
    if not amount.is_finite() or amount < 0:
        raise BrowserCheckError('Invalid GBP price')
    return amount


def decode_seats(snapshot: dict) -> list[PricedSeat]:
    prices = {}
    for p in snapshot['prices']:
        amount = money(p['text'])
        if p['fill'] in prices and prices[p['fill']] != amount:
            raise BrowserCheckError('One seat colour has conflicting prices')
        prices[p['fill']] = amount
    seats = []
    seen = set()
    for s in snapshot['seats']:
        if not s['available']:
            continue
        if s['fill'] not in prices:
            raise BrowserCheckError('Available seat has no verified price')
        if s['id'] in seen or not re.fullmatch(r'.+-.+-\d+', s['id']):
            raise BrowserCheckError('Duplicate or unrecognized seat label')
        seen.add(s['id'])
        x, y = float(s['x']), float(s['y'])
        if not math.isfinite(x) or not math.isfinite(y):
            raise BrowserCheckError('Invalid seat position')
        seats.append(PricedSeat(s['id'], prices[s['fill']], x, y))
    return seats


def best_pair(seats: list[PricedSeat], ceiling: Decimal, spacing: float):
    affordable = [s for s in seats if s.price <= ceiling]
    ranked = []
    for a, b in itertools.combinations(affordable, 2):
        a_section, a_row, a_num = a.label.rsplit('-', 2)
        b_section, b_row, b_num = b.label.rsplit('-', 2)
        distance = math.hypot(a.x-b.x, a.y-b.y)
        adjacent = (a_section == b_section and a_row == b_row
                    and abs(int(a_num)-int(b_num)) == 1 and distance <= 1.6*spacing)
        near = a_section == b_section and distance <= 3*spacing
        kind = 'рядом по схеме' if adjacent else 'близко по схеме' if near else 'раздельные места'
        rank = 0 if adjacent else 1 if near else 2
        ranked.append(((rank, a.price+b.price, distance, a.label, b.label), (a, b, kind)))
    return min(ranked, key=lambda r:r[0])[1] if ranked else None


SEAT_SNAPSHOT = """() => {
 const priceNodes = [...document.querySelectorAll('[data-test^="view-series-shop-by-seat-map-price-level-"]')];
 const seats = [...document.querySelectorAll('#map-container circle[id]')].filter(x=>x.id!=='scalingCursor');
 return {prices:priceNodes.map(x=>({text:x.innerText,fill:getComputedStyle(x.querySelector('circle')).fill})),
 seats:seats.map(x=>({id:x.id,x:x.getAttribute('cx'),y:x.getAttribute('cy'),
 fill:getComputedStyle(x).fill,available:getComputedStyle(x).cursor==='pointer'}))};
}"""


def check_access(page, response=None):
    title = page.title().lower()
    body = page.locator('body').inner_text().lower()
    if (response and response.status in (401,403,429)) or any(
        s in title for s in ('just a moment', 'access denied', 'attention required')
    ) or any(s in body for s in ('verify you are human', 'checking your browser', 'you are in a queue')):
        raise BrowserCheckError('Site denied browser access or requires a human check; no bypass attempted')


def open_page(page, url):
    response = page.goto(url, wait_until='domcontentloaded', timeout=45000)
    check_access(page, response)
    return response


def soho_check(page, request: dict, now: datetime) -> dict:
    open_page(page, request['url'])
    page.get_by_role('heading', name='Who’s Afraid of Virginia Woolf?', exact=True).wait_for(timeout=30000)
    consent=page.get_by_role('button',name='Decline All',exact=True)
    if consent.is_visible(): consent.click()
    # Each calendar day is expanded to discover the actual public performance buttons.
    days = page.get_by_role('button', name=re.compile(r'^Open events list for ')).all()
    day_names = [b.get_attribute('aria-label') for b in days]
    if not day_names:
        raise BrowserCheckError('No public performance calendar found')
    result = {'checked':0,'skipped':0,'matches':{},'errors':[], 'scope':'current calendar month'}
    seen_starts = set()
    for day in day_names:
        check_access(page)
        day_match=re.search(r'for the (\d+)(?:st|nd|rd|th) of (\w+) (\d{4})',day or '')
        if not day_match: raise BrowserCheckError('Unknown calendar day label')
        day_iso=datetime.strptime(' '.join(day_match.groups()),'%d %B %Y').date().isoformat()
        visible_names=[b.get_attribute('aria-label') or '' for b in page.get_by_role('button',name=re.compile(r'^Select event ')).all()]
        if not any(' on '+day_iso+'T' in n for n in visible_names):
            page.get_by_role('button',name=day,exact=True).click()
            page.wait_for_timeout(1600)
        events = page.get_by_role('button',name=re.compile(r'^Select event ')).all()
        names = [b.get_attribute('aria-label') for b in events]
        if not names or any(' on '+day_iso+'T' not in (n or '') for n in names):
            raise BrowserCheckError('Calendar day did not reveal its performances')
        for name in names:
            date_match = re.search(r' on (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})$', name or '')
            if not date_match:
                raise BrowserCheckError('Event date not explicitly exposed')
            start = date_match[1]
            if start in seen_starts:
                continue
            seen_starts.add(start)
            if not eligible(start,now,request['weekday_earliest_hour'],request.get('date_rules')):
                result['skipped'] += 1
                continue
            try:
                page.get_by_role('button',name=name,exact=True).click()
                page.wait_for_timeout(1800)
                check_access(page)
                if 'active' not in (page.get_by_role('button',name=name,exact=True).get_attribute('class') or '').split():
                    raise BrowserCheckError('Selected event could not be verified')
                if page.get_by_role('heading',name='Performance Sold Out',exact=True).is_visible():
                    result['checked'] += 1
                    LOG.info('%s | %s | sold out',request['name'],start)
                    continue
                page.locator('#map-container').wait_for(timeout=15000)
                # Header must refer to the requested date/time before reading the map.
                dt = datetime.fromisoformat(start.replace("Z", "+00:00"))
                header = page.locator('[data-test="view-series-header-event-info"]').inner_text()
                time_label = dt.strftime('%I:%M %p').lstrip('0')
                if time_label not in header or dt.strftime('%d %B %Y') not in header:
                    raise BrowserCheckError('Selected performance header could not be verified')
                snap = page.evaluate(SEAT_SNAPSHOT)
                seats = decode_seats(snap)
                if not snap['seats'] or not snap['prices']:
                    raise BrowserCheckError('No readable seat map/prices; not treated as unavailable')
                # Typical spacing from the public map, including unavailable seats.
                positions = [(float(s['x']),float(s['y'])) for s in snap['seats']]
                nearest = [min(math.hypot(x-u,y-v) for j,(u,v) in enumerate(positions) if i!=j)
                           for i,(x,y) in enumerate(positions)]
                spacing = statistics.median(d for d in nearest if d>0)
                pair = best_pair(seats,Decimal(str(request['max_price_per_ticket_gbp'])),spacing)
                result['checked'] += 1
                LOG.info('%s | %s | available=%d | affordable=%d | match=%s',request['name'],start,
                         len(seats),sum(s.price<=Decimal(str(request['max_price_per_ticket_gbp'])) for s in seats),bool(pair))
                if pair:
                    a,b,kind=pair
                    key=start+'|'+a.label+'|'+b.label+'|'+str(a.price)+'|'+str(b.price)
                    result['matches'][key]={'start':start,'seats':[a.label,b.label],
                        'prices':[str(a.price),str(b.price)],'proximity':kind,'url':page.url}
            except Exception as exc:
                result['errors'].append(start+': '+str(exc)[:250])
    if page.get_by_role('button',name="Navigate to next month's events",exact=True).is_enabled():
        result['errors'].append('Additional calendar months exist and require traversal')
    if not result['checked']:
        raise BrowserCheckError('No eligible performances were successfully checked')
    return result


def young_check(page, request:dict, now:datetime) -> dict:
    payloads=[]
    def calendar_response(response):
        if '/api/attendable/v1/instances/' in response.url and 'child_of=111' in response.url and response.status==200:
            payloads.append(response.json())
    page.on('response',calendar_response)
    open_page(page,request['url'])
    page.locator('#masthead-title').wait_for(timeout=30000)
    if page.locator('#masthead-title').inner_text().strip()!='Eurotrash':
        raise BrowserCheckError('Wrong Young Vic production')
    for _ in range(20):
        if payloads: break
        page.wait_for_timeout(500)
    if not payloads or not isinstance(payloads[-1].get('items'),list):
        raise BrowserCheckError('Public Young Vic calendar could not be read')
    result={'checked':0,'skipped':0,'matches':{},'errors':[], 'scope':'dated public calendar; price/pair not confirmed'}
    for item in payloads[-1]['items']:
        if item.get('event_title')!='Eurotrash':
            raise BrowserCheckError('Calendar contains an unexpected production')
        start=item['start_datetime']
        if not eligible(start,now,request['weekday_earliest_hour'],request.get('date_rules')):
            result['skipped']+=1
            continue
        result['checked']+=1
        status=item.get('status')
        if status in ('SDO','CAN'):
            LOG.info('Eurotrash | %s | %s',start,status)
            continue
        # A general availability transition is useful but is never a £80/two-seat match.
        # The ticketing site currently redirects to a queue; do not guess inventory.
        if status not in ('LAV','ONS','AVL','ON'):
            raise BrowserCheckError('Unrecognized Young Vic calendar status: '+str(status))
        result['errors'].append('Eurotrash '+start+' is listed as available; two seats and price need manual verification: '+item.get('booking_url',request['url']))
    if not result['checked']:
        raise BrowserCheckError('No eligible Eurotrash performances in the public calendar')
    return result


def main(argv=None):
    parser=argparse.ArgumentParser()
    parser.add_argument('--config',type=Path,default=Path('browser-watches.json'))
    parser.add_argument('--state-file',type=Path,default=Path('data/browser-state.json'))
    parser.add_argument('--dry-run',action='store_true')
    parser.add_argument('--env-file',type=Path)
    parser.add_argument('--announce-startup',action='store_true')
    args=parser.parse_args(argv)
    if args.env_file:
        from dotenv import load_dotenv
        load_dotenv(args.env_file,override=False)
    logging.basicConfig(level=logging.INFO,format='%(asctime)s %(levelname)s %(message)s')
    args.state_file.parent.mkdir(parents=True,exist_ok=True)
    try:
        with FileLock(str(args.state_file)+'.lock',timeout=0):
            return run(args)
    except Timeout:
        LOG.warning('A browser sweep is already running; no overlapping check started')
        return 0


def run(args):
    config=json.loads(args.config.read_text())
    state=json.loads(args.state_file.read_text()) if args.state_file.exists() else {'version':1,'providers':{}}
    notifier=None if args.dry_run else TelegramNotifier(os.environ.get('TELEGRAM_BOT_TOKEN',''),os.environ.get('TELEGRAM_CHAT_ID',''))
    from playwright.sync_api import sync_playwright
    now=datetime.now(LONDON)
    errors=0
    with sync_playwright() as p:
        chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' if sys.platform=='darwin' else shutil.which('google-chrome') or shutil.which('chromium')
        browser=p.chromium.launch(executable_path=chrome,headless=sys.platform!='darwin') if chrome else p.chromium.launch()
        context=browser.new_context(locale='en-GB',timezone_id='Europe/London')
        for request in config['requests']:
            slug=request['slug']
            if not request['enabled'] or now.date()>datetime.fromisoformat(request['end_date']).date():
                continue
            page=context.new_page()
            previous=state['providers'].get(slug,{})
            current=dict(previous)
            try:
                observation=(soho_check if request['provider']=='nliven' else young_check)(page,request,now)
                if observation['errors']:
                    raise BrowserCheckError('; '.join(observation['errors']))
                old=previous.get('matches',{})
                for key,match in observation['matches'].items():
                    if key not in old:
                        message=(f"🎟️ {request['name']}\n{match['start'].replace('T',' ')} (Лондон)\n"
                                 f"2 билета: {', '.join(match['seats'])}\n"
                                 f"£{match['prices'][0]} + £{match['prices'][1]} — {match['proximity']}\n"
                                 f"Цена показана на схеме; возможные дополнительные сборы не подтверждены.\n{match['url']}")
                        if notifier: notifier.send(message)
                        LOG.info('MATCH %s',message)
                current={'matches':observation['matches'],'last_success':now.isoformat(),'scope':observation['scope']}
                if previous.get('error') and notifier:
                    notifier.send(f"✅ Проверка {request['name']} снова работает. Область проверки: {observation['scope']}.")
                LOG.info('%s complete: checked=%d skipped=%d matches=%d scope=%s',slug,observation['checked'],observation['skipped'],len(observation['matches']),observation['scope'])
            except Exception as exc:
                errors+=1
                error=str(exc)[:700]
                LOG.error('%s: %s',slug,error)
                if previous.get('error')!=error and notifier:
                    notifier.send(f"⚠️ Проверка {request['name']} не завершена. Нельзя считать, что билетов нет.\n{error}")
                current['error']=error
            finally:
                page.close()
            if not args.dry_run:
                state['providers'][slug]=current
                args.state_file.parent.mkdir(parents=True,exist_ok=True)
                temporary=args.state_file.with_suffix('.tmp')
                temporary.write_text(json.dumps(state,ensure_ascii=False,indent=2)+'\n')
                temporary.replace(args.state_file)
        browser.close()
    if not errors and not args.dry_run and args.announce_startup and not state.get('startup_announced'):
        notifier.send('✅ Локальный watcher запущен на Mac.\n@sohoplace: поиск 2 билетов до £80 каждый; рядом/близко в приоритете.\nEurotrash: отслеживаются изменения по отдельным подходящим датам; цена и пара пока требуют ручной проверки.\nПн–пт только с 17:00, выходные — любое время.\nПроверки каждые 15 минут, пока Mac включён и не спит. Билеты не бронируются.')
        state['startup_announced']=True
        args.state_file.write_text(json.dumps(state,ensure_ascii=False,indent=2)+'\n')
    return 1 if errors else 0

if __name__=='__main__':
    raise SystemExit(main())
