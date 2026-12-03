# Free cloud theatre watcher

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
- Both providers exclude weekdays before 17:00 London time; weekends allow
  matinees. Only future performances are checked. Soho ends 19 December 2026;
  Eurotrash ends 9 January 2027.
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
