# Multi-theatre Ticket Watcher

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


A reusable, read-only ticket availability notifier with independent RBO and
Almeida providers. The RBO configuration can monitor multiple active
productions in the same sweep; the Almeida provider currently monitors the
public Golden Boy event card.

The project performs availability checks only. It never reserves, selects,
holds, baskets, checks out, or purchases a seat.

## Almeida: Golden Boy

The Almeida provider makes one non-following `GET` to the permitted public
[`/whats-on/`](https://almeida.co.uk/whats-on/) listing. It identifies the
Golden Boy card structurally, treating its disabled `Sold Out` control as
unavailable and its official `Book Tickets` calendar link as potentially
available. Missing, duplicated, malformed, conflicting, or unfamiliar markup
is unknown: it logs a warning, retains state, and never produces an availability
alert.

Golden Boy's public Almeida event ID is `11278`. The Stage 1 provider never
guesses ticketing production or performance IDs: it records them only if the
public card exposes a normal URL matching
`https://ticketing.almeida.co.uk/{production_id}/{performance_id}`. If several
such links appear together, the notification includes all normal public links.
An explicitly labelled Almeida For Free/under-25 performance, including the
restricted 15 October 2026 performance, is excluded.

The fallback reports an exact performance only when the public card itself
provides a performance-specific link; otherwise it does not claim one. It never
claims a seat, area, quantity, adjacency, or price. It can later be replaced by
a separately authorized calendar-feed client without changing transition or
notification logic. No admin feed, ticketing domain, booking link, seat map,
session, basket, or reservation endpoint is requested.

The future Stage 2 face-value ceiling is stored as £60, but Stage 1 never claims
that a detected ticket meets it because the public card does not expose prices.
At midnight Europe/London after 31 October 2026, the provider stops making HTTP
requests while retaining its historical state file.

Almeida state is independent at `data/almeida-state.json`. The first recognized
result establishes a quiet baseline. Telegram is sent only on a later
unavailable-to-available transition; returning to sold out arms a future alert.

## Current configuration

[`config.json`](config.json) contains:

- the shared Stalls Circle seat rules;
- production names and official RBO URLs;
- an `active` flag for each production; and
- each monitored performance's ISO date/time and performance ID.

The RBO configuration now contains 14 Magic Flute and 21 December Nutcracker performances.
Completed Manon performances were removed on 1 December 2026.

The shared seat selection is:

- Row A: 4–8 and 106–111
- Row B: 6–15 and 98–106
- Row C: 12–16 and 97–101

Only records with the configured `ScreenId` of `2` and `SeatStatusId == 0` are
available. One seat triggers an alert. Same-row adjacent groups are placed first
as the highest-priority result; single seats and multiple non-adjacent seats also
trigger alerts.

## Safety properties

- Availability uses only the documented HTTPS `GET .../Performances/{ID}/Seats`
  request and its supplied query parameters.
- Production discovery uses one `GET` of an official
  `https://www.rbo.org.uk/production/...` page and reads its public embedded
  performance metadata.
- The clients contain no reservation, seat-selection, basket, checkout, or
  purchase endpoint.
- `401`, `403`, and `429` stop safely without bypass attempts.
- CAPTCHA, queue, authentication, waiting-room, and access-interstitial responses
  stop safely.
- Ordinary transient failures get a small bounded retry; checks remain sequential
  and are spaced by 1.5 seconds by default.
- Unrecognizable seat JSON leaves previous state untouched.
- Discovery never changes configuration unless the separate interactive
  `add-production` confirmation is explicitly completed.

## Project layout

```text
roh-ticket-watcher/
├── config.json                    # seats, productions, status, performances
├── data/                          # persistent state, created on first real run
├── src/roh_ticket_watcher/
│   ├── almeida.py                 # public-page parser/client/state/watcher
│   ├── client.py                  # exact read-only seat endpoint
│   ├── discovery.py               # public production-page discovery
│   ├── config.py                  # validated/atomic configuration changes
│   ├── watcher.py                 # transition detection and sweep
│   └── notification.py            # Telegram formatting/delivery
├── tests/                         # mocked and offline tests
├── .env.example
└── pyproject.toml
```

## Local setup

Install Python 3.9 or newer; Python 3.12+ is recommended. From this directory:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -e '.[dev]'
```

On Windows PowerShell, activate with `.venv\Scripts\Activate.ps1` instead.

## Inspect configured productions

```bash
roh-ticket-watcher list-productions
```

Expected initial result:

```text
manon-kenneth-macmillan: Manon (Kenneth MacMillan) — active — 21 performance(s)
```

## Discover a future production safely

Use the official production page—not a seat-map or search-result URL:

```bash
roh-ticket-watcher discover-production \
  https://www.rbo.org.uk/production/example-production
```

This command only displays a review. It makes one public page `GET` and does not
change `config.json`.

The review has two sections:

```text
PUBLIC/BOOKABLE PERFORMANCES
  + 2 Jan 2027 19:30 — performance ID 9001

NOT CURRENTLY PUBLIC/BOOKABLE
  - 3 Jan 2027 13:00 — no public performance ID — no public performance ID
  - 4 Jan 2027 19:30 — performance ID 9002 — restricted activity type: young-roh
```

Dates without a public ID, restricted events, and dates whose public booking data
is not yet exposed are reported separately. They are never silently added.

If RBO changes the page schema, discovery stops with an error and leaves the
configuration unchanged.

## Add a future production

The convenient two-stage interactive command is:

```bash
roh-ticket-watcher add-production \
  https://www.rbo.org.uk/production/example-production
```

It performs the same discovery and prints the full review first. It then tells
you exactly how many public/bookable performances would be added and asks:

```text
Type 'yes' to update config.json, or press Enter to cancel:
```

Only typing `yes` writes the production. The new production is active by default,
and only the reviewed public/bookable IDs are stored. The write is validated and
atomic.

For an extra review-only step, run `discover-production` first, then run
`add-production` when satisfied.

## Disable or re-enable a production

No Python change is needed:

```bash
roh-ticket-watcher set-production-status manon-kenneth-macmillan inactive
roh-ticket-watcher set-production-status manon-kenneth-macmillan active
```

You may also carefully change a production's `active` value in `config.json` to
`false` or `true`. The watcher validates the complete file before use.

## Offline tests and dry run

All automated HTTP tests are mocked:

```bash
pytest
```

Preview one Manon notification entirely offline:

```bash
roh-ticket-watcher watch \
  --sample-file tests/fixtures/seats_available.json \
  --production manon-kenneth-macmillan \
  --performance-id 74500
```

`--sample-file` implies `--dry-run`: no Telegram message, state change, or RBO
request occurs.

Exercise the Almeida parser entirely offline:

```bash
roh-ticket-watcher watch-almeida \
  --sample-file tests/fixtures/almeida_sold_out.html
```

One live read-only Almeida preview uses only the public listing and does not
write state or send Telegram:

```bash
roh-ticket-watcher watch-almeida --dry-run --jitter-seconds 0
```

A live but still read-only availability preview is:

```bash
roh-ticket-watcher watch \
  --dry-run \
  --production manon-kenneth-macmillan \
  --performance-id 74500
```

## Telegram and normal operation

For local operation, copy `.env.example` to `.env` and set:

```text
TELEGRAM_BOT_TOKEN=...
TELEGRAM_CHAT_ID=...
```

Test only Telegram, without contacting RBO:

```bash
roh-ticket-watcher test-telegram
```

Run one normal sweep across every active production:

```bash
roh-ticket-watcher watch
```

Notifications identify the production, performance date/time and ID, new seats,
all currently available requested seats, whether an adjacent option exists, the
production URL, and the direct booking link.

Each successful performance check also logs a compact requested-seat diagnostic:
the number found versus expected, counts by `SeatStatusId`, and the exact seats
whose status is `0`. Missing requested-seat records produce a warning naming the
seats and are treated as unknown, not unavailable. Raw RBO responses are not
retained.

State is written atomically to `data/state.json`, keyed by production and
performance. Unchanged availability does not repeat. A disappearance updates
state, so a later reappearance alerts again. If Telegram delivery fails, old
state is retained so delivery can be retried on the next sweep.

## Scheduling and deployment

The program performs one sweep and exits. An external scheduler should run:

```bash
roh-ticket-watcher watch
```

when using the Python fallback. There is deliberately no internal polling loop.

Production ROH scheduling runs on Cloudflare Workers Free. Every two minutes it
checks up to five performances; all configured future dates rotate through an
approximately 14-minute cycle. Original Stalls Circle criteria are retained.
The included GitHub Actions workflow (`.github/workflows/watch.yml`) is now a
manual fallback in the repository's **Actions** tab. Its scheduled trigger was
removed after verified cloud cutover because actual GitHub schedule gaps were
several hours long.

The separate `.github/workflows/watch-almeida.yml` workflow combines three
individually valid 10-minute schedules into a nominal 3/3/4-minute cadence and
applies up to 20 seconds of runtime jitter. GitHub Actions can start scheduled
jobs late, so this is not a guaranteed exact three-minute interval. It restores
and saves only `data/almeida-state.json`. A `429` response stores and honours
`Retry-After` (or a conservative 15-minute fallback); Almeida otherwise makes
one request per run without an immediate retry. The RBO workflow, cadence,
configuration, and `data/state.json` remain independent.

Before enabling it, add these two repository secrets under **Settings → Secrets
and variables → Actions**:

```text
TELEGRAM_BOT_TOKEN
TELEGRAM_CHAT_ID
```

The workflow restores and saves `data/state.json` using the GitHub Actions cache.
This preserves transition history between temporary cloud runners, so unchanged
availability does not repeatedly alert. The local `.env` file and its secrets
are ignored by Git and are never uploaded.

## Important command summary

```text
roh-ticket-watcher list-productions
roh-ticket-watcher discover-production <official RBO production URL>
roh-ticket-watcher add-production <official RBO production URL>
roh-ticket-watcher set-production-status <slug> active|inactive
roh-ticket-watcher watch [--dry-run] [--production SLUG] [--performance-id ID]
roh-ticket-watcher watch-almeida [--dry-run] [--sample-file HTML]
roh-ticket-watcher test-telegram
```

## Cloud server watcher: ROH, Soho and Young Vic (December 2026)


Current date restrictions, updated 6 December 2026:

- Virginia Woolf and Eurotrash: 7, 8, 11, 14, 15 and 19 December only from
  17:00 London; 12, 13 and 20 December at any start time. All other dates,
  including January, are excluded. Two tickets up to £80 each and proximity
  preferences are retained. Public calendars determine which requested dates
  actually have a performance; a requested date is not invented.
- Nutcracker: future performances through 31 December 2026 inclusive, including
  weekday matinees. January performances were removed from `config.json`.
- Magic Flute: unchanged.

ROH now has 35 configured dates, 31 still future on 6 December (14 Magic Flute,
17 Nutcracker). Five-show groups every two minutes give a fourteen-minute cycle.
The public status exposes `newShowDateRules` and provider `checkedDates` so the
applied dates can be audited. The optional browser source/config uses the same
allowlist; its installed Mac LaunchAgent remains disabled.


All four productions run on **Cloudflare Workers Free**, independently of the
Mac. Production code is in `cloudflare/worker.mjs`; deployment details and the
provider-specific limitations are in `cloudflare/README.md`. The saved production
schedules are `*/15 * * * *` for Soho/Young Vic and `*/2 * * * *` for ROH groups.
Both Telegram settings are encrypted runtime secrets, and availability history
is kept under separate keys in the `STATE` KV binding.

Read-only operational status:
https://theatre-ticket-watcher.ludmila-148.workers.dev/status

@sohoplace checks two ordinary public seats at most £80 each, including stated
seat-level fees, and ranks adjacent/nearby pairs first. Both providers follow
the exact date/time allowlist above, including the evening-only Saturday 19th.
Eurotrash checks its dated public calendar using that filter. Its ticketing queue prevents
verified price/pair checks, so calendar changes produce explicit manual-check
warnings rather than confirmed £80/two-seat alerts.

Deployment verified on 3 December 2026 at 13:00 UTC: both cloud providers
completed without errors (18 Soho and 33 Eurotrash performances), and Telegram
accepted notifications. Eurotrash uses the official public Spektrix API because
its website calendar returned HTTP 403 in scheduled Cloudflare invocations.
Its ordinary-seat counts and face prices are checked; final fees and proximity
remain explicitly unverified. The Mac fallback is now persistently disabled.

ROH cloud cutover was verified on 5 December 2026: all 40 future performances
(14 Magic Flute, 26 Nutcracker) had fresh, error-free results at 08:32 UTC, after
multiple complete cycles. Native JSON decoding and skipping unused
screen records reduce CPU work; five-show groups keep the Free workload small.
The runtime excludes past dates and retains the original seat-specific alerts.
GitHub is retained for manual checks, with its automatic schedule removed.

## Optional local browser fallback

The following installation is only a local fallback. The cloud watcher above is
the primary deployment; do not run both after the cloud cutover.

GitHub-hosted Chrome was tested against both new providers and received Cloudflare
403 challenges. No challenge bypass, stealth plugin, proxy, or copied browser
cookies is used. The optional fallback runs on the Mac, using an isolated,
unsigned-in window of the installed Chrome. It never accesses the user's Chrome
profile or clicks any seat, best-ticket search, basket, or purchase control.

`browser-watches.json` is the live configuration for the separate browser checker.
Both requests are for two tickets, at most £80 per ticket. Adjacent/nearby seats
are preferred, with other pairs explicitly marked separated. Weekday starts before
17:00 London time were excluded by the original setup. The explicit date/time
allowlist above now takes precedence, including for weekends. Only future dates are
checked. The £80 ceiling applies to the price shown on the seat map; possible
additional fees are explicitly labelled unverified in alerts.

Soho: dates and performance IDs are discovered from the public calendar controls.
The checker reads the visible SVG map and the displayed price-colour legend,
without selecting any seat. It requires an available pointer-marked seat and an
unambiguous matching price. Coordinates prevent consecutive numbers across a
large gap being incorrectly called adjacent. Unknown colours, ambiguous prices,
changed markup, another calendar month, or incomplete checks produce an error,
not a sold-out result. The requested monitoring window ends on 20 December 2026.

Young Vic: the browser reads the public calendar response loaded by the Eurotrash
page for event 111, including individual dates and official booking URLs. The
monitoring now ends on 20 December 2026; January is excluded. At setup all 41 future performances were
SDO (sold out). The ticketing page redirects into a queue, so **price and pair
validation is not yet supported for Eurotrash**. A suitable date becoming bookable
produces an operational warning with its URL for manual checking, never a claim
that two £80 tickets were found. Accessible-only or sold-out states are not
ordinary ticket availability.

Install on the Mac from a Python environment with python-dotenv installed:

```bash
python scripts/install_macos_browser_watcher.py --env-file /path/to/existing/.env
```

The installer copies only this checker and its configuration into
`~/Library/Application Support/roh-ticket-watcher-browser`, creates a private
virtual environment, stores only the two existing Telegram settings in a local
mode-0600 `.env`, and installs the per-user LaunchAgent
`uk.co.kabouk.theatre-browser-watcher`. Secrets and browser diagnostics must never
be committed. The job starts at login and every 900 seconds while the Mac is
awake in a logged-in graphical session. It cannot check while the Mac is off or
asleep; Chrome windows may briefly appear. ROH runs independently in Cloudflare.
Avoid moving the installed runtime directory.

Separate state and a process lock prevent overlapping checks and repeated alerts.
A delivery failure retains old state for retry. A failed provider retains its
previous successful availability state and sends an operational warning on an
error transition; recovery also notifies. After a successful complete first run,
a one-time setup confirmation is sent through the existing Telegram bot.
Logs and state are local under the runtime's `logs/` and `data/` directories.

To stop the local job:

```bash
launchctl bootout gui/$(id -u)/uk.co.kabouk.theatre-browser-watcher
```

For an unsigned preview with no Telegram or availability-state writes:

```bash
PYTHONPATH=src python -m roh_ticket_watcher.browser_watch --dry-run
```
