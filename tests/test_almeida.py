from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
import responses

from roh_ticket_watcher.almeida import (
    LISTING_URL,
    MONITORING_END,
    AlmeidaObservation,
    AlmeidaPageClient,
    AlmeidaRateLimitError,
    AlmeidaStateStore,
    AlmeidaWatcher,
    Availability,
    parse_golden_boy_listing,
)
from roh_ticket_watcher.client import SafeStopError


FIXTURES = Path(__file__).parent / "fixtures"
NOW = datetime(2026, 10, 2, 12, 34, 56, tzinfo=timezone.utc)


def fixture(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


class SequenceClient:
    def __init__(self, observations: list[AlmeidaObservation]) -> None:
        self.observations = iter(observations)

    def fetch(self) -> AlmeidaObservation:
        return next(self.observations)


class RecordingNotifier:
    def __init__(self) -> None:
        self.messages: list[str] = []

    def send(self, message: str) -> None:
        self.messages.append(message)


class CountingClient:
    def __init__(self, observation: AlmeidaObservation) -> None:
        self.observation = observation
        self.calls = 0

    def fetch(self) -> AlmeidaObservation:
        self.calls += 1
        return self.observation


def test_parses_saved_sold_out_card_without_being_confused_by_other_events() -> None:
    observed = parse_golden_boy_listing(fixture("almeida_sold_out.html"))

    assert observed.availability == Availability.UNAVAILABLE
    assert observed.label == "Sold Out"
    assert observed.date_range == "Tue 8 Sep – Sat 31 Oct 2026"
    assert observed.booking_url is None


def test_parses_saved_available_card_and_only_accepts_official_calendar_link() -> None:
    observed = parse_golden_boy_listing(fixture("almeida_available.html"))

    assert observed.availability == Availability.AVAILABLE
    assert observed.label == "Book Tickets"
    assert observed.booking_url == "https://almeida.co.uk/calendar/?e=golden-boy"


def test_parses_all_normal_performance_links_and_excludes_restricted_one() -> None:
    observed = parse_golden_boy_listing(fixture("almeida_multiple_available.html"))

    assert observed.availability == Availability.AVAILABLE
    assert [option.performance_id for option in observed.booking_options] == [99001, 99002]
    assert [option.performance_datetime for option in observed.booking_options] == [
        "2026-10-20T19:30:00+01:00",
        "2026-10-21T14:00:00+01:00",
    ]
    assert all("99003" not in option.url for option in observed.booking_options)


def test_restricted_performance_only_is_not_available() -> None:
    observed = parse_golden_boy_listing(fixture("almeida_restricted_only.html"))

    assert observed.availability == Availability.UNAVAILABLE
    assert observed.label == "Restricted performance only"
    assert observed.booking_options == ()


def test_other_bookable_production_does_not_trigger_golden_boy() -> None:
    observed = parse_golden_boy_listing(fixture("almeida_sold_out.html"))

    assert observed.availability == Availability.UNAVAILABLE
    assert observed.booking_options == ()


def test_unexpected_golden_boy_structure_is_unknown() -> None:
    observed = parse_golden_boy_listing(fixture("almeida_unexpected.html"))

    assert observed.availability == Availability.UNKNOWN


def test_missing_golden_boy_card_is_unknown() -> None:
    observed = parse_golden_boy_listing(
        '<div class="c-event-card"><h3 class="c-event-card__title">Other Show</h3>'
        '<span class="c-btn c-btn--disabled">Sold Out</span></div>'
    )

    assert observed.availability == Availability.UNKNOWN
    assert "found 0" in (observed.warning or "")


@responses.activate
def test_page_client_makes_only_the_allowlisted_public_get() -> None:
    responses.get(
        LISTING_URL,
        body=fixture("almeida_sold_out.html"),
        status=200,
        content_type="text/html; charset=UTF-8",
    )

    observed = AlmeidaPageClient(retries=1, jitter_seconds=0).fetch()

    assert observed.availability == Availability.UNAVAILABLE
    assert len(responses.calls) == 1
    assert responses.calls[0].request.method == "GET"
    assert responses.calls[0].request.url == LISTING_URL


@responses.activate
def test_page_client_does_not_follow_redirects() -> None:
    responses.get(
        LISTING_URL,
        status=302,
        headers={"Location": "https://tickets.example.invalid/session"},
    )

    with pytest.raises(SafeStopError, match="without following"):
        AlmeidaPageClient(retries=1, jitter_seconds=0).fetch()

    assert len(responses.calls) == 1


@pytest.mark.parametrize("status", [401, 403])
@responses.activate
def test_page_client_fails_closed_on_auth_or_forbidden(status: int) -> None:
    responses.get(LISTING_URL, status=status, body="blocked")

    with pytest.raises(SafeStopError, match=f"HTTP {status}"):
        AlmeidaPageClient(retries=1, jitter_seconds=0).fetch()

    assert len(responses.calls) == 1


@responses.activate
def test_page_client_respects_429_without_retrying() -> None:
    responses.get(LISTING_URL, status=429, headers={"Retry-After": "600"})

    with pytest.raises(AlmeidaRateLimitError) as caught:
        AlmeidaPageClient(retries=3, jitter_seconds=0).fetch()

    assert caught.value.retry_after_seconds == 600
    assert len(responses.calls) == 1


@pytest.mark.parametrize(
    "body",
    [
        "<html><title>Imperva</title>Request unsuccessful. Incident ID: 123</html>",
        "<html><title>CAPTCHA</title>Please complete the captcha</html>",
        "<html><title>Waiting room</title>Queue-it</html>",
    ],
)
@responses.activate
def test_page_client_fails_closed_on_challenge_or_queue(body: str) -> None:
    responses.get(LISTING_URL, status=200, body=body, content_type="text/html")

    with pytest.raises(SafeStopError, match="interstitial"):
        AlmeidaPageClient(retries=1, jitter_seconds=0).fetch()

    assert len(responses.calls) == 1


@responses.activate
def test_page_client_does_not_retry_5xx_by_default() -> None:
    responses.get(LISTING_URL, status=503, body="temporarily unavailable")

    with pytest.raises(Exception, match="HTTP 503 after 1 attempts"):
        AlmeidaPageClient(jitter_seconds=0).fetch()

    assert len(responses.calls) == 1


def test_transition_cycle_alerts_once_per_unavailable_to_available_transition(
    tmp_path: Path,
) -> None:
    sold_out = parse_golden_boy_listing(fixture("almeida_sold_out.html"))
    available = parse_golden_boy_listing(fixture("almeida_available.html"))
    client = SequenceClient([sold_out, available, available, sold_out, available])
    notifier = RecordingNotifier()
    state = AlmeidaStateStore(tmp_path / "almeida-state.json")
    watcher = AlmeidaWatcher(
        client=client,
        notifier=notifier,
        state=state,
        now=lambda: NOW,
    )

    results = [watcher.run() for _ in range(5)]

    assert [result.alerts for result in results] == [0, 1, 0, 0, 1]
    assert len(notifier.messages) == 2
    assert all(
        message.startswith("GOLDEN BOY — TICKET MAY BE AVAILABLE")
        for message in notifier.messages
    )
    assert all("02 Oct 2026 13:34:56 BST" in message for message in notifier.messages)
    assert state.availability() is True


def test_initial_available_state_is_baseline_not_a_false_transition(tmp_path: Path) -> None:
    available = parse_golden_boy_listing(fixture("almeida_available.html"))
    notifier = RecordingNotifier()
    state = AlmeidaStateStore(tmp_path / "almeida-state.json")

    result = AlmeidaWatcher(
        client=SequenceClient([available]),
        notifier=notifier,
        state=state,
        now=lambda: NOW,
    ).run()

    assert result.alerts == 0
    assert notifier.messages == []
    assert state.availability() is True


def test_malformed_html_warns_and_retains_state_without_alert(
    tmp_path: Path, caplog
) -> None:
    state = AlmeidaStateStore(tmp_path / "almeida-state.json")
    state.update(
        AlmeidaObservation(Availability.UNAVAILABLE, label="Sold Out"), NOW
    )
    state.save()
    notifier = RecordingNotifier()
    malformed = parse_golden_boy_listing(fixture("almeida_malformed.html"))

    result = AlmeidaWatcher(
        client=SequenceClient([malformed]),
        notifier=notifier,
        state=state,
        now=lambda: NOW,
    ).run()

    assert result.errors == 1
    assert result.alerts == 0
    assert notifier.messages == []
    assert state.availability() is False
    assert "state retained and no alert sent" in caplog.text


def test_multiple_performances_are_all_in_one_transition_alert(tmp_path: Path) -> None:
    sold_out = parse_golden_boy_listing(fixture("almeida_sold_out.html"))
    available = parse_golden_boy_listing(fixture("almeida_multiple_available.html"))
    notifier = RecordingNotifier()
    watcher = AlmeidaWatcher(
        client=SequenceClient([sold_out, available]),
        notifier=notifier,
        state=AlmeidaStateStore(tmp_path / "almeida-state.json"),
        now=lambda: NOW,
    )

    assert watcher.run().alerts == 0
    assert watcher.run().alerts == 1
    assert len(notifier.messages) == 1
    assert "99001" in notifier.messages[0]
    assert "99002" in notifier.messages[0]
    assert "99003" not in notifier.messages[0]
    assert "price has been verified" in notifier.messages[0]


def test_rate_limit_backoff_is_persisted_and_skips_future_request(tmp_path: Path) -> None:
    class RateLimitedClient:
        calls = 0

        def fetch(self) -> AlmeidaObservation:
            self.calls += 1
            raise AlmeidaRateLimitError("HTTP 429", 600)

    client = RateLimitedClient()
    state_path = tmp_path / "almeida-state.json"
    state = AlmeidaStateStore(state_path)
    watcher = AlmeidaWatcher(client=client, notifier=None, state=state, now=lambda: NOW)

    result = watcher.run()
    assert result.safe_stop is True
    assert client.calls == 1

    reloaded = AlmeidaStateStore(state_path)
    reloaded.load()
    later = AlmeidaWatcher(
        client=client,
        notifier=None,
        state=reloaded,
        now=lambda: NOW + timedelta(minutes=5),
    ).run()
    assert later.safe_stop is False
    assert later.checked == 0
    assert client.calls == 1


def test_monitoring_expires_without_request_or_state_deletion(tmp_path: Path) -> None:
    state_path = tmp_path / "almeida-state.json"
    state = AlmeidaStateStore(state_path)
    state.update(AlmeidaObservation(Availability.UNAVAILABLE, label="Sold Out"), NOW)
    state.save()
    client = CountingClient(parse_golden_boy_listing(fixture("almeida_available.html")))
    watcher = AlmeidaWatcher(
        client=client,
        notifier=None,
        state=state,
        now=lambda: MONITORING_END.astimezone(timezone.utc),
    )

    result = watcher.run()

    assert result.checked == 0
    assert result.alerts == 0
    assert client.calls == 0
    assert state_path.exists()
    assert state.availability() is False
