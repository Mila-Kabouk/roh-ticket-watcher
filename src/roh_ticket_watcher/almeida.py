from __future__ import annotations

import json
import logging
import os
import random
import re
import tempfile
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from email.utils import parsedate_to_datetime
from enum import Enum
from html.parser import HTMLParser
from pathlib import Path
from typing import Callable, Protocol
from urllib.parse import parse_qs, urljoin, urlparse
from zoneinfo import ZoneInfo

import requests

from .client import CHALLENGE_MARKERS, TRANSIENT_STATUSES, FetchError, SafeStopError
from .notification import NotificationError
from .state import StateError
from .watcher import SweepResult


LOG = logging.getLogger(__name__)
LISTING_URL = "https://almeida.co.uk/whats-on/"
PRODUCTION_URL = "https://almeida.co.uk/whats-on/golden-boy/"
CALENDAR_URL = "https://almeida.co.uk/calendar/?e=golden-boy"
TICKETING_HOST = "ticketing.almeida.co.uk"
EVENT_ID = 11278
PRODUCTION_SLUG = "golden-boy"
PRODUCTION_NAME = "Golden Boy"
LONDON = ZoneInfo("Europe/London")
MONITORING_END = datetime(2026, 11, 1, 0, 0, tzinfo=LONDON)
FUTURE_MAX_FACE_VALUE_GBP = Decimal("60.00")
DEFAULT_RATE_LIMIT_BACKOFF_SECONDS = 15 * 60
ALMEIDA_CHALLENGE_MARKERS = CHALLENGE_MARKERS + (
    "imperva",
    "incapsula",
    "request unsuccessful",
    "incident id",
)
RESTRICTED_MARKERS = (
    "almeida for free",
    "25s & under",
    "25s and under",
    "25 and under",
    "under 25",
    "age-restricted",
    "age restricted",
)
_TICKETING_PATH = re.compile(r"^/(\d+)/(\d+)/?$")
_RESTRICTED_DATE = re.compile(
    r"(?:\b15\s+(?:oct|october)(?:\s+2026)?\b|\b2026-10-15\b)", re.IGNORECASE
)


class Availability(str, Enum):
    AVAILABLE = "available"
    UNAVAILABLE = "unavailable"
    UNKNOWN = "unknown"


@dataclass(frozen=True)
class AlmeidaBookingOption:
    url: str
    label: str | None = None
    production_id: int | None = None
    performance_id: int | None = None
    performance_datetime: str | None = None
    restricted: bool = False

    @property
    def performance_specific(self) -> bool:
        return self.production_id is not None and self.performance_id is not None


@dataclass(frozen=True)
class AlmeidaObservation:
    availability: Availability
    label: str | None = None
    date_range: str | None = None
    booking_options: tuple[AlmeidaBookingOption, ...] = ()
    warning: str | None = None

    @property
    def booking_url(self) -> str | None:
        return self.booking_options[0].url if self.booking_options else None


@dataclass
class _Node:
    tag: str
    attrs: dict[str, str]
    children: list["_Node"] = field(default_factory=list)
    text_parts: list[str] = field(default_factory=list)
    parent: "_Node | None" = field(default=None, repr=False, compare=False)

    @property
    def classes(self) -> set[str]:
        return set(self.attrs.get("class", "").split())

    @property
    def text(self) -> str:
        values = list(self.text_parts)
        values.extend(child.text for child in self.children)
        return " ".join(" ".join(values).split())

    def descendants(self) -> list["_Node"]:
        found: list[_Node] = []
        for child in self.children:
            found.append(child)
            found.extend(child.descendants())
        return found


class _EventCardParser(HTMLParser):
    _VOID_ELEMENTS = {
        "area",
        "base",
        "br",
        "col",
        "embed",
        "hr",
        "img",
        "input",
        "link",
        "meta",
        "param",
        "source",
        "track",
        "wbr",
    }

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.cards: list[_Node] = []
        self._stack: list[_Node] = []
        self.malformed = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = {name: value or "" for name, value in attrs}
        classes = set(values.get("class", "").split())
        if not self._stack:
            if tag not in {"article", "div", "li"} or "c-event-card" not in classes:
                return
            self._stack.append(_Node(tag, values))
            return

        node = _Node(tag, values)
        node.parent = self._stack[-1]
        self._stack[-1].children.append(node)
        if tag not in self._VOID_ELEMENTS:
            self._stack.append(node)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if not self._stack:
            return
        values = {name: value or "" for name, value in attrs}
        node = _Node(tag, values, parent=self._stack[-1])
        self._stack[-1].children.append(node)

    def handle_endtag(self, tag: str) -> None:
        if not self._stack:
            return
        if self._stack[-1].tag != tag:
            self.malformed = True
            self._stack.clear()
            return
        node = self._stack.pop()
        if not self._stack:
            self.cards.append(node)

    def handle_data(self, data: str) -> None:
        if self._stack and data.strip():
            self._stack[-1].text_parts.append(data)

    def close(self) -> None:
        super().close()
        if self._stack:
            self.malformed = True
            self._stack.clear()


def _safe_calendar_url(href: str) -> str | None:
    absolute = urljoin(LISTING_URL, href)
    parsed = urlparse(absolute)
    if (
        parsed.scheme == "https"
        and parsed.hostname == "almeida.co.uk"
        and parsed.path.rstrip("/") == "/calendar"
        and parse_qs(parsed.query).get("e") == [PRODUCTION_SLUG]
    ):
        return absolute
    return None


def _nearest_context(node: _Node, card: _Node) -> str:
    values = [node.attrs.get("aria-label", ""), node.attrs.get("title", ""), node.text]
    parent = node.parent
    while parent is not None and parent is not card:
        text = parent.text
        if text and text != node.text and len(text) <= 240:
            values.append(text)
            break
        parent = parent.parent
    return " ".join(" ".join(values).split())


def _performance_datetime(node: _Node, card: _Node) -> str | None:
    parent = node.parent
    while parent is not None and parent is not card:
        candidates = [parent, *parent.descendants()]
        for candidate in candidates:
            if candidate.tag == "time":
                value = candidate.attrs.get("datetime") or candidate.text
                if value:
                    return " ".join(value.split())
        parent = parent.parent
    return None


def _is_restricted(context: str, performance_datetime: str | None) -> bool:
    combined = f"{context} {performance_datetime or ''}".casefold()
    return any(marker in combined for marker in RESTRICTED_MARKERS) or bool(
        _RESTRICTED_DATE.search(combined)
    )


def _safe_booking_option(node: _Node, card: _Node) -> AlmeidaBookingOption | None:
    href = node.attrs.get("href", "")
    calendar_url = _safe_calendar_url(href)
    if calendar_url:
        return AlmeidaBookingOption(url=calendar_url, label=node.text or "Book Tickets")

    absolute = urljoin(LISTING_URL, href)
    parsed = urlparse(absolute)
    match = _TICKETING_PATH.fullmatch(parsed.path)
    if (
        parsed.scheme != "https"
        or parsed.hostname != TICKETING_HOST
        or parsed.query
        or parsed.fragment
        or match is None
    ):
        return None
    context = _nearest_context(node, card)
    performance_datetime = _performance_datetime(node, card)
    if _is_restricted(context, performance_datetime):
        return AlmeidaBookingOption(
            url=absolute,
            label=context or node.text or "Restricted performance",
            production_id=int(match.group(1)),
            performance_id=int(match.group(2)),
            performance_datetime=performance_datetime,
            restricted=True,
        )
    return AlmeidaBookingOption(
        url=absolute,
        label=context or node.text or "Book Tickets",
        production_id=int(match.group(1)),
        performance_id=int(match.group(2)),
        performance_datetime=performance_datetime,
    )


def parse_golden_boy_listing(html: str) -> AlmeidaObservation:
    parser = _EventCardParser()
    try:
        parser.feed(html)
        parser.close()
    except Exception as exc:  # HTMLParser can surface malformed entity/input errors.
        return AlmeidaObservation(
            Availability.UNKNOWN,
            warning=f"Could not parse Almeida listing HTML: {type(exc).__name__}",
        )

    matching: list[tuple[_Node, list[_Node]]] = []
    for card in parser.cards:
        nodes = card.descendants()
        titles = [node for node in nodes if "c-event-card__title" in node.classes]
        if any(title.text.casefold() == PRODUCTION_NAME.casefold() for title in titles):
            matching.append((card, nodes))

    if parser.malformed:
        return AlmeidaObservation(
            Availability.UNKNOWN,
            warning="Almeida listing HTML contains an incomplete or malformed event card",
        )
    if len(matching) != 1:
        return AlmeidaObservation(
            Availability.UNKNOWN,
            warning=f"Expected one Golden Boy event card; found {len(matching)}",
        )

    _, nodes = matching[0]
    dates = [node.text for node in nodes if "c-event-card__daterange" in node.classes]
    date_range = dates[0] if len(dates) == 1 and dates[0] else None
    sold_out = [
        node
        for node in nodes
        if "c-btn--disabled" in node.classes and node.text.casefold() == "sold out"
    ]
    booking_options: list[AlmeidaBookingOption] = []
    restricted_options: list[AlmeidaBookingOption] = []
    for node in nodes:
        if node.tag != "a":
            continue
        option = _safe_booking_option(node, matching[0][0])
        if option is None:
            continue
        if option.restricted:
            restricted_options.append(option)
        else:
            booking_options.append(option)

    # Preserve source order, but do not notify twice for duplicate links. If
    # performance-specific links are exposed, they are more useful than the
    # generic calendar link and are the only options reported.
    deduplicated: list[AlmeidaBookingOption] = []
    seen_urls: set[str] = set()
    for option in booking_options:
        if option.url not in seen_urls:
            deduplicated.append(option)
            seen_urls.add(option.url)
    specific = [option for option in deduplicated if option.performance_specific]
    if specific:
        deduplicated = specific

    if sold_out and deduplicated:
        return AlmeidaObservation(
            Availability.UNKNOWN,
            date_range=date_range,
            warning="Golden Boy card contains conflicting sold-out and booking states",
        )
    if deduplicated and not sold_out:
        return AlmeidaObservation(
            Availability.AVAILABLE,
            label="Book Tickets",
            date_range=date_range,
            booking_options=tuple(deduplicated),
        )
    if sold_out and not deduplicated:
        return AlmeidaObservation(
            Availability.UNAVAILABLE,
            label="Sold Out",
            date_range=date_range,
        )
    if restricted_options:
        return AlmeidaObservation(
            Availability.UNAVAILABLE,
            label="Restricted performance only",
            date_range=date_range,
            warning="Only explicitly restricted Golden Boy booking links were exposed",
        )
    return AlmeidaObservation(
        Availability.UNKNOWN,
        date_range=date_range,
        warning="Golden Boy card has no recognized public booking or sold-out state",
    )


class AlmeidaPageClient:
    def __init__(
        self,
        *,
        timeout_seconds: float = 15.0,
        retries: int = 1,
        jitter_seconds: float = 0.0,
        session: requests.Session | None = None,
        sleep: Callable[[float], None] = time.sleep,
        random_delay: Callable[[float, float], float] = random.uniform,
    ) -> None:
        self.timeout_seconds = timeout_seconds
        self.retries = retries
        self.jitter_seconds = jitter_seconds
        self.session = session or requests.Session()
        self.sleep = sleep
        self.random_delay = random_delay
        self.session.headers.update(
            {
                "Accept": "text/html,application/xhtml+xml",
                "User-Agent": "roh-ticket-watcher/2.1 (read-only public-page availability notifier)",
            }
        )

    def fetch(self) -> AlmeidaObservation:
        parsed = urlparse(LISTING_URL)
        if parsed.scheme != "https" or parsed.hostname != "almeida.co.uk" or parsed.path != "/whats-on/":
            raise RuntimeError("Refusing an unexpected Almeida URL")
        if self.jitter_seconds:
            delay = self.random_delay(0.0, self.jitter_seconds)
            LOG.info("Applying %.1fs Almeida schedule jitter", delay)
            self.sleep(delay)

        for attempt in range(1, self.retries + 1):
            try:
                # This public listing GET is intentionally the only Almeida request.
                response = self.session.get(
                    LISTING_URL,
                    timeout=self.timeout_seconds,
                    allow_redirects=False,
                )
            except (requests.ConnectionError, requests.Timeout) as exc:
                if attempt == self.retries:
                    raise FetchError(
                        f"Almeida network error after {attempt} attempts: {type(exc).__name__}"
                    ) from exc
                self._wait_before_retry(attempt, type(exc).__name__)
                continue

            if response.status_code == 429:
                retry_after = response.headers.get("Retry-After")
                seconds = _retry_after_seconds(retry_after)
                detail = "Almeida returned HTTP 429"
                if retry_after:
                    detail += f" (Retry-After: {retry_after})"
                raise AlmeidaRateLimitError(detail, seconds)
            if response.status_code in {401, 403}:
                detail = f"Almeida returned HTTP {response.status_code}"
                raise SafeStopError(f"{detail}; stopping without bypass attempts")
            if 300 <= response.status_code < 400:
                raise SafeStopError("Almeida listing redirected; stopping without following it")
            if response.status_code in TRANSIENT_STATUSES:
                if attempt == self.retries:
                    raise FetchError(
                        f"Almeida returned HTTP {response.status_code} after {attempt} attempts"
                    )
                self._wait_before_retry(attempt, f"HTTP {response.status_code}")
                continue
            if not 200 <= response.status_code < 300:
                raise FetchError(f"Almeida returned unexpected HTTP {response.status_code}")

            content_type = response.headers.get("Content-Type", "").lower()
            body = response.text
            body_preview = body[:50_000].lower()
            if any(marker in body_preview for marker in ALMEIDA_CHALLENGE_MARKERS):
                raise SafeStopError(
                    "Almeida CAPTCHA, queue, authentication, or access interstitial detected; stopping safely"
                )
            if "html" not in content_type:
                raise SafeStopError(
                    f"Almeida returned non-HTML content ({content_type or 'no Content-Type'}); stopping safely"
                )
            return parse_golden_boy_listing(body)

        raise AssertionError("retry loop ended unexpectedly")

    def _wait_before_retry(self, attempt: int, reason: str) -> None:
        delay = min(2 ** (attempt - 1), 8)
        LOG.warning("Transient Almeida error (%s); retrying in %ss", reason, delay)
        self.sleep(delay)


class AlmeidaRateLimitError(SafeStopError):
    def __init__(self, message: str, retry_after_seconds: int) -> None:
        super().__init__(message)
        self.retry_after_seconds = retry_after_seconds


def _retry_after_seconds(value: str | None) -> int:
    if value:
        try:
            return max(1, int(value))
        except ValueError:
            try:
                deadline = parsedate_to_datetime(value)
                if deadline.tzinfo is None:
                    deadline = deadline.replace(tzinfo=timezone.utc)
                return max(
                    1,
                    int((deadline - datetime.now(timezone.utc)).total_seconds()),
                )
            except (TypeError, ValueError, OverflowError):
                pass
    return DEFAULT_RATE_LIMIT_BACKOFF_SECONDS


class AlmeidaStateStore:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.data: dict[str, object] = {
            "version": 1,
            "provider": "almeida",
            "productions": {},
        }

    def load(self) -> None:
        if not self.path.exists():
            return
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise StateError(f"Cannot read Almeida state file {self.path}: {exc}") from exc
        if (
            not isinstance(raw, dict)
            or raw.get("version") != 1
            or raw.get("provider") != "almeida"
            or not isinstance(raw.get("productions"), dict)
        ):
            raise StateError(f"Unsupported or malformed Almeida state file: {self.path}")
        self.data = raw

    def availability(self) -> bool | None:
        productions = self.data["productions"]
        assert isinstance(productions, dict)
        entry = productions.get(PRODUCTION_SLUG)
        if entry is None:
            return None
        if not isinstance(entry, dict) or not isinstance(entry.get("available"), bool):
            raise StateError(f"Malformed Almeida availability state for {PRODUCTION_SLUG}")
        return entry["available"]

    def update(self, observation: AlmeidaObservation, checked_at: datetime) -> None:
        if observation.availability == Availability.UNKNOWN:
            raise ValueError("Unknown Almeida observations must not change state")
        productions = self.data["productions"]
        assert isinstance(productions, dict)
        productions[PRODUCTION_SLUG] = {
            "available": observation.availability == Availability.AVAILABLE,
            "availability_label": observation.label,
            "date_range": observation.date_range,
            "booking_urls": [option.url for option in observation.booking_options],
            "checked_at": checked_at.astimezone(timezone.utc).isoformat(),
        }

    def backoff_until(self) -> datetime | None:
        value = self.data.get("backoff_until")
        if value is None:
            return None
        if not isinstance(value, str):
            raise StateError("Malformed Almeida rate-limit backoff state")
        try:
            parsed = datetime.fromisoformat(value)
        except ValueError as exc:
            raise StateError("Malformed Almeida rate-limit backoff timestamp") from exc
        if parsed.tzinfo is None:
            raise StateError("Almeida rate-limit backoff timestamp has no timezone")
        return parsed

    def set_backoff(self, until: datetime) -> None:
        self.data["backoff_until"] = until.astimezone(timezone.utc).isoformat()

    def clear_backoff(self) -> None:
        self.data.pop("backoff_until", None)

    def save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temp_path: Path | None = None
        try:
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=self.path.parent,
                prefix=f".{self.path.name}.",
                suffix=".tmp",
                delete=False,
            ) as handle:
                temp_path = Path(handle.name)
                json.dump(self.data, handle, indent=2, sort_keys=True)
                handle.write("\n")
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temp_path, self.path)
        except OSError as exc:
            if temp_path is not None:
                try:
                    temp_path.unlink(missing_ok=True)
                except OSError:
                    pass
            raise StateError(f"Cannot save Almeida state file {self.path}: {exc}") from exc


class AlmeidaClient(Protocol):
    def fetch(self) -> AlmeidaObservation: ...


class Notifier(Protocol):
    def send(self, message: str) -> None: ...


def format_almeida_notification(observation: AlmeidaObservation, detected_at: datetime) -> str:
    lines = [
        "GOLDEN BOY — TICKET MAY BE AVAILABLE",
        f"Detected: {detected_at.astimezone(LONDON).strftime('%d %b %Y %H:%M:%S %Z')}",
        f"Production: {PRODUCTION_NAME}",
    ]
    if observation.date_range:
        lines.append(f"Public listing: {observation.date_range}")
    if observation.label:
        lines.append(f"Availability shown: {observation.label}")
    specific = [
        option for option in observation.booking_options if option.performance_specific
    ]
    if specific:
        for index, option in enumerate(specific, start=1):
            performance = option.performance_datetime or option.label
            lines.append(f"Performance {index}: {performance or option.performance_id}")
            lines.append(f"Booking link {index}: {option.url}")
    else:
        lines.append(
            "The public event card does not identify a specific performance, seat, area, quantity, or price."
        )
        lines.append(f"Official calendar: {observation.booking_url or CALENDAR_URL}")
    lines.extend(
        [
            "No seat, row, area, quantity, adjacency, or price has been verified.",
            f"Production page: {PRODUCTION_URL}",
        ]
    )
    return "\n".join(lines)


class AlmeidaWatcher:
    def __init__(
        self,
        *,
        client: AlmeidaClient,
        notifier: Notifier | None,
        state: AlmeidaStateStore,
        dry_run: bool = False,
        now: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
    ) -> None:
        self.client = client
        self.notifier = notifier
        self.state = state
        self.dry_run = dry_run
        self.now = now

    def run(self) -> SweepResult:
        result = SweepResult()
        checked_at = self.now()
        if checked_at.astimezone(LONDON) >= MONITORING_END:
            LOG.info(
                "Golden Boy monitoring expired at %s; historical state retained",
                MONITORING_END.isoformat(),
            )
            return result
        backoff_until = self.state.backoff_until()
        if backoff_until is not None and checked_at < backoff_until:
            LOG.warning(
                "Almeida check skipped during rate-limit backoff until %s",
                backoff_until.isoformat(),
            )
            return result
        try:
            observation = self.client.fetch()
        except AlmeidaRateLimitError as exc:
            until = checked_at + timedelta(seconds=exc.retry_after_seconds)
            LOG.error("Almeida rate limit: %s; backing off until %s", exc, until.isoformat())
            if not self.dry_run:
                self.state.set_backoff(until)
                self.state.save()
            result.safe_stop = True
            result.errors = 1
            return result
        except SafeStopError as exc:
            LOG.error("Almeida safe stop: %s", exc)
            result.safe_stop = True
            result.errors = 1
            return result
        except FetchError as exc:
            LOG.error("Could not check Almeida: %s", exc)
            result.errors = 1
            return result

        result.checked = 1
        LOG.info(
            "Golden Boy public card: %s (%s)",
            observation.availability.value,
            observation.label or "no label",
        )
        if observation.availability == Availability.UNKNOWN:
            LOG.warning(
                "Golden Boy availability is unknown; state retained and no alert sent: %s",
                observation.warning or "unrecognized HTML",
            )
            result.errors = 1
            return result

        previous = self.state.availability()
        current = observation.availability == Availability.AVAILABLE
        transitioned = previous is False and current

        if transitioned:
            message = format_almeida_notification(observation, checked_at)
            if self.dry_run:
                LOG.info("DRY RUN Almeida notification preview:\n%s", message)
                result.alerts = 1
            else:
                assert self.notifier is not None
                try:
                    self.notifier.send(message)
                except NotificationError as exc:
                    LOG.error("Almeida notification failed: %s", exc)
                    result.errors = 1
                    return result
                result.alerts = 1

        if previous is None:
            LOG.info("Recorded initial Golden Boy baseline; no transition alert sent")
        elif previous and not current:
            LOG.info("Golden Boy returned to sold out; a later return can alert again")

        if not self.dry_run:
            self.state.clear_backoff()
            self.state.update(observation, checked_at)
            self.state.save()
        return result
