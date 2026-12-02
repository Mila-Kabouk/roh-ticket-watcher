# Free cloud theatre watcher

Worker: https://theatre-ticket-watcher.ludmila-148.workers.dev/status

## Deployment status, 2 December 2026

The production Worker and its `*/15 * * * *` Cron Trigger are deployed on the
verified Cloudflare Workers Free plan. No paid upgrade is enabled. `STATE` keeps
history; both Telegram settings are encrypted runtime secrets. The temporary
single-Worker deployment token was revoked and its local copy removed.

At 22:46 UTC a production HTTP check completed both providers: 18 eligible Soho
performances and 33 Eurotrash performances, without matches. At 23:00:47 UTC the
first verified scheduled run checked Soho successfully, but Young Vic's website
calendar returned HTTP 403. The resulting Telegram health warning was accepted
by Telegram. This proves scheduled execution and server-side Telegram delivery,
but **Eurotrash is not currently a healthy scheduled check**.

The source in `worker.mjs` contains a tested fix using Young Vic's documented
public Spektrix calendar, event-level availability and Standard price-list APIs
at `book.youngvic.org/youngvic/api/v3`. It was uploaded at 23:17 UTC and is awaiting verification
from a scheduled Cloudflare invocation. The existing browser fallback remains
enabled pending a successful cloud cutover.

## Criteria and behavior

- Soho requires two ordinary, unreserved, unlocked public seats, each at most
  £80 including seat-level fees disclosed by its public inventory. Accessible,
  package-only and locked seats are excluded. Public map geometry ranks adjacent,
  nearby and separated pairs. Unknown prices or map data fail closed.
- Both providers exclude weekdays before 17:00 London time; weekends allow
  matinees. Only future performances are checked. Soho ends 19 December 2026;
  Eurotrash ends 9 January 2027.
- The prepared Eurotrash adapter validates the exact production, complete dated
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
- The prepared code caps public API requests at 42 per sweep, leaving room for
  Telegram and state operations within the Free subrequest allowance. About 96
  scheduled invocations and KV writes per day are below verified Free allowances.

No seat selection, reservation, basket, payment, challenge bypass, copied browser
cookies, proxy or paid browser service is used.

Public API documentation: https://integrate.spektrix.com/docs/Availability

Run the adapter and Free-budget regression tests with:

```bash
node cloudflare/test.mjs
```
