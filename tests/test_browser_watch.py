from datetime import datetime
from decimal import Decimal
import pytest
from roh_ticket_watcher.browser_watch import (BrowserCheckError, LONDON, PricedSeat, best_pair, decode_seats, eligible, money)

NOW=datetime(2026,12,1,20,0,tzinfo=LONDON)

@pytest.mark.parametrize('start,wanted',[
 ('2026-12-02T13:30:00',False),('2026-12-02T19:00:00',True),
 ('2026-12-05T13:30:00',True),('2026-12-06T14:00:00',True),
 ('2026-12-01T19:00:00',False),('2026-12-04T16:59:00',False),
 ('2026-12-04T17:00:00',True),('2026-12-02T19:30:00Z',True)])
def test_dates(start,wanted):
 assert eligible(start,NOW)==wanted

@pytest.mark.parametrize('start,wanted',[
 ('2026-12-07T19:00:00',True),('2026-12-08T14:00:00',False),
 ('2026-12-09T19:00:00',False),('2026-12-19T14:00:00',False),
 ('2026-12-19T17:00:00',True),('2026-12-12T14:00:00',True),
 ('2026-12-13T14:00:00',True),('2026-12-20T14:00:00',True),
 ('2026-12-26T19:00:00',False),('2027-01-09T19:00:00',False)])
def test_requested_dates(start,wanted):
 rules={'evening_only':['2026-12-'+str(n).zfill(2) for n in [7,8,11,14,15,19]],
        'any_time':['2026-12-'+str(n).zfill(2) for n in [12,13,20]],'evening_earliest_hour':17}
 assert eligible(start,NOW,17,rules)==wanted

def test_budget_is_per_ticket_and_prefers_adjacent_over_cheaper_separated():
 seats=[PricedSeat('Stalls-A-1',Decimal('80'),0,0),PricedSeat('Stalls-A-2',Decimal('80'),10,0),
        PricedSeat('Balcony-A-9',Decimal('20'),100,200),PricedSeat('Balcony-C-20',Decimal('20'),900,200)]
 a,b,kind=best_pair(seats,Decimal('80'),10)
 assert {a.label,b.label}=={'Stalls-A-1','Stalls-A-2'}
 assert kind=='рядом по схеме'

def test_two_seats_each_must_be_under_limit():
 seats=[PricedSeat('Stalls-A-1',Decimal('81'),0,0),PricedSeat('Stalls-A-2',Decimal('20'),10,0)]
 assert best_pair(seats,Decimal('80'),10) is None

def test_consecutive_numbers_across_gap_are_not_claimed_adjacent():
 seats=[PricedSeat('Stalls-A-1',Decimal('70'),0,0),PricedSeat('Stalls-A-2',Decimal('70'),100,0)]
 assert best_pair(seats,Decimal('80'),10)[2]=='раздельные места'

def test_unknown_seat_colour_is_not_sold_out():
 with pytest.raises(BrowserCheckError):
  decode_seats({'prices':[{'text':'£70.00','fill':'red'}],
                'seats':[{'id':'Stalls-A-1','available':True,'fill':'blue','x':'1','y':'2'}]})

def test_conflicting_colours_are_not_accepted():
 with pytest.raises(BrowserCheckError):
  decode_seats({'prices':[{'text':'£70.00','fill':'red'},{'text':'£90.00','fill':'red'}],'seats':[]})

@pytest.mark.parametrize('label',['from £50','£50–£100','£NaN','50','£50 + fee'])
def test_ambiguous_prices_are_not_budget_matches(label):
 with pytest.raises(BrowserCheckError): money(label)


def test_current_watch_activation_and_soho_full_run():
 import json
 from pathlib import Path
 requests=json.loads((Path(__file__).parents[1]/'browser-watches.json').read_text())['requests']
 by_slug={r['slug']:r for r in requests}
 assert by_slug['eurotrash-young-vic']['enabled'] is False
 soho=by_slug['virginia-woolf-sohoplace']
 assert soho['enabled'] is True and soho['end_date']=='2026-12-19'
 assert 'date_rules' not in soho
 assert soho['weekday_earliest_hour']==17 and soho['weekends_allow_matinees'] is True
