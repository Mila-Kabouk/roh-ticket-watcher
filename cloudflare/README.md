# Free cloud theatre watcher

## 20 December 2026 — Cherry Orchard disable pending publication

User cancelled this watch. Code disables all Cherry Orchard public requests and
ticket/health/recovery alerts, including saved historical errors. Cloudflare sign-in
is required to publish this prepared change. Earlier active descriptions below
are historical. ROH and other providers are unchanged.


## Cherry Orchard — active 14 December 2026

Added public London Theatre Direct GET-only calendar/inventory/geometry adapter.
Two strictly adjacent seats, combined selling prices <= £170. Only 17, 21, 22,
28, 29 December 2026 and 2, 4, 5, 6, 7, 8, 9 January 2027. Weekdays from
17:00 London, weekends any time. Fourteen eligible performances verified live;
Cloudflare version `7c1d204f` verified at the scheduled run starting
13:15:47 UTC on 14 December and completing at 13:15:49: 14 checks, zero
matching pairs, no provider errors. Restrictions are included in alerts.
No seat selection, validation, basket or reservation calls. Existing ROH/Soho
criteria and Eurotrash disabled state are unchanged. Same free 15-minute cron.


## Active update, 14 December 2026

- Eurotrash is disabled: no calendar, inventory, price or Telegram operations.
- Who's Afraid of Virginia Woolf? watches all future performances through
  **19 December 2026 inclusive**, weekdays from 17:00 London and weekends at
  any start time. The previous exact-date allowlist is removed. Two ordinary
  tickets at most £80 each and proximity preferences are retained.
- The official theatre and production websites confirm 19 December as the
  final day, not 9 January: https://sohoplace.org/shows/whos-afraid-of-virginia-woolf-2026/
- ROH criteria and its free server scheduling are unchanged.

Published to Cloudflare production on 14 December 2026, version `b6b79f02`.
The public status endpoint confirms Eurotrash disabled and the all-remaining-date
Virginia Woolf rules. Regression tests pass. The scheduled sweep at
12:45:47 UTC on 14 December succeeded: seven eligible Soho performances
(14–18 December evenings, 19 December matinee and evening), no matching
pairs, no provider errors; Eurotrash recorded disabled with zero checks.
The older date restrictions below are historical and superseded by this update.


Worker: https://theatre-ticket-watcher.ludmila-148.workers.dev/status

## Deployment status, 3 December 2026

Production is verified on Cloudflare Workers Free ($0), with `*/15 * * * *`
server scheduling, an existing `STATE` KV binding and encrypted Telegram secrets.
The latest verified scheduled sweep started at **13:00:47 UTC on 3 December**
and completed at 13:00:51: 18 Soho performances and 33 Eurotrash performances,
without provider errors. Telegram accepted notifications; `announced` is true.
The Mac fallback has been unloaded and persistently disabled after cutover.

Young Vic's website calendar returned HTTP 403 from scheduled Cloudflare runs.
The deployed fix uses its documented public Spektrix calendar, event availability
and Standard price-list APIs. Final-day completeness and budget/access exclusions
are tested. Soho pairing uses indexed adjacency and spatial buckets: full-map
pairing improved from about 44 ms to about 1 ms in the local benchmark.

## Criteria and behavior

- Soho requires two ordinary, unreserved, unlocked public seats, each at most
  £80 including seat-level fees disclosed by its public inventory. Accessible,
  package-only and locked seats are excluded. Public map geometry ranks adjacent,
  nearby and separated pairs. Unknown prices or map data fail closed.
- Both providers use the explicit December date/time allowlist below. Only
  future performances are checked; all January dates are excluded.
- The Eurotrash adapter validates the exact production, complete dated
  inventory and at least two ordinary Standard seats with face prices at most
  £80. Accessible-only seats and Lucky Dip are excluded. Final fees and proximity
  are not verified, so it emits explicit manual-check warnings, never a confirmed
  price/pair match. The final day's full range is included.
- Repeated unchanged results do not repeat alerts. Failures retain prior state
  and produce health warnings. HTTP previews do not consume alert transitions.
- `GET /status` returns saved state; `GET /check` is a rate-limited read-only
  preview without Telegram. Preview calls postpone another sweep for ten minutes.
- `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` must never appear in source, KV,
  repository history, logs or browser-visible status.
- The code caps public API requests at 42 per sweep, leaving room for
  Telegram and state operations within the Free subrequest allowance. About 96
  scheduled invocations and KV writes per day are below verified Free allowances.

No seat selection, reservation, basket, payment, challenge bypass, copied browser
cookies, proxy or paid browser service is used.

Public API documentation: https://integrate.spektrix.com/docs/Availability

Run the adapter and Free-budget regression tests with:

```bash
node cloudflare/test.mjs
```

## ROH server scheduler: verified on 5 December 2026

GitHub Actions had multi-hour gaps despite a valid quarter-hour cron. ROH now
uses a separate `*/2 * * * *` Cloudflare cron. Each invocation checks up to five
of the current 35 performance IDs, rotating through seven groups. Every future
performance is checked approximately every fourteen minutes; past dates are
excluded. The existing fifteen-minute Soho/Young Vic handler and its state are
separate. The last manual GitHub sweep on 4 December at 22:57 UTC completed all
42 configured dates with zero alerts and errors before cloud cutover.

All 40 future ROH dates were covered without errors, and a repeat cycle was
verified. At 08:32 UTC on 5 December, all 14 Magic Flute and 26 Nutcracker dates
remained fresh after multiple eighteen-minute cycles. Telegram accepted the
setup and interval-change notifications (`announced` and `intervalMinutes`).
The GitHub workflow now provides only a manual fallback.

`roh.mjs` retains the exact seat selection and productions from `config.json`.
Tests compare the two configurations so later edits cannot silently drift.
Only explicit `SeatStatusId: 0` in the selected screen/rows counts as available.
Missing seat records retain prior state. Unknown/malformed data is an error;
access restrictions stop the group and pause ROH for at least one hour (longer
when Retry-After requires it). Telegram failure retains unconsumed transitions.
The public status reports per-production coverage and flags results older than
18 minutes; success for one small group cannot hide an incomplete round.

CPU checks in production motivated native response JSON decoding, filtering out
unused screens before inspecting seat fields, and reducing groups from six to
five. The two schedulers use separate KV keys. Their normal combined budget is
**816 writes/day** (720 ROH + 96 existing), below Free's 1,000/day quota. Each
ROH invocation performs at most five ordinary GETs, spaced by 1.5 seconds, plus
Telegram delivery. No booking, basket, login, proxy or challenge bypass is used.

Run `node cloudflare/test-roh.mjs` and `node cloudflare/test.mjs`. Tests cover all
future dates in a full cycle, expired-date exclusion, original seat criteria,
invalid data, safe stops, Retry-After, notification retry/deduplication, separate
provider state, deployed-handler routing and Free KV budget.

## Date update, 6 December 2026

Both new shows now use an explicit December allowlist: evenings from 17:00 on
7, 8, 11, 14, 15 and 19; any start on 12, 13 and 20. No other dates or January
are eligible. Saturday 19 December is explicitly evening-only. Eurotrash's
availability query ends at midnight 21 December to include all of the 20th.
The public Soho calendar remains authoritative about which requested days have
shows. Empty filtered sets are healthy `noEligiblePerformances`, not API errors.
Prices, quantity and proximity preferences are unchanged.

Nutcracker is limited to December (21 configured, 17 future on 6 December),
while all 14 Magic Flute dates are retained. ROH's seven groups now give a
14-minute cycle. The original cutover observations above are historical; current
state and actual eligible `checkedDates` are visible at `/status`.
