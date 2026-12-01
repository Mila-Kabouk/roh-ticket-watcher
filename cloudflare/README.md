# Free cloud theatre watcher

Cloudflare Workers Free. No paid plan, browser service, proxy, CAPTCHA solver,
reservation, or purchase call is required. Anonymous public theatre JSON
endpoints return HTTP 200 here; GitHub-hosted requests received HTTP 403.

Worker: `theatre-ticket-watcher.ludmila-148.workers.dev`

- Scheduled handler: every 15 minutes, independent of the Mac.
- `STATE` KV binding retains availability and notification history.
- `GET /status`: last recorded results, no secrets.
- `GET /check`: bounded preview, no Telegram. Repeated calls within ten minutes
  return stored state rather than repeatedly querying theatres.
- `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` must be encrypted runtime secrets;
  never put their values in source, KV, Git, logs or browser-visible status.
- Telegram is delivered only by scheduled checks. Errors retain prior state and
  generate a distinct health warning, never an availability claim.

Soho: 2 ordinary, unreserved, unlocked seats, each at most £80 including the
seat-level fees disclosed by the public inventory. Package-only and accessible
seats are excluded. Geometry from the public current-production SVG data ranks
adjacent, nearby, then separated seats. Unknown prices or map data fail closed.
Weekdays before 17:00 London time are excluded; weekends permit matinees.
The run ends on 19 December 2026.

Eurotrash: the public dated calendar is checked with the same date/time filter.
A change from sold out triggers a clearly labelled manual-verification warning;
price and a pair of seats are not yet verified because the ticketing site
redirects into its normal queue. This run ends on 9 January 2027.

There are around 96 scheduled invocations and 96 KV writes per day, within the
account's verified Free allowances (100,000 requests and 1,000 KV writes/day).
The code has fewer than 50 subrequests in a normal sweep. No upgrade is enabled.
If the account plan changes later, re-check pricing before increasing usage.

The local Mac checker remains a temporary fallback until the cloud checks and
Telegram delivery have both been verified. Disable that local job only after
successful cutover to avoid duplicate notifications.
