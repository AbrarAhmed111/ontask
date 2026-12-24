"""
Unit tests for `_find_unsupported_numeric_claims`, the piece of the Daily Report validator
that decides whether a digit sequence in the AI narrative is an unsupported metric claim
(a duration, count, or percentage -- which the app owns) versus a digit that merely happens
to appear inside an identifier (an email address, a quoted title, a version/username token).

Regression context: the validator used to reject ANY digit outside the reporting window's own
calendar day/month/year, which meant invitation narration mentioning an email address like
"araysh55@gmail.com" was rejected as an "unsupported numeric claim '55'" even though no metric
was actually being stated.
"""

from src.app.services.summary_service import _find_unsupported_numeric_claims


def test_email_addresses_are_never_flagged():
    text = "Abrar invited araysh55@gmail.com and rachesmith11@gmail.com to the workspace."
    assert _find_unsupported_numeric_claims(text, allowed_numbers=set()) == []


def test_version_and_username_identifiers_are_never_flagged():
    for text in [
        "The change was tested against API v2.",
        "user123 joined the workspace.",
        "Integration with API2 was mentioned in passing.",
    ]:
        assert _find_unsupported_numeric_claims(text, allowed_numbers=set()) == [], text


def test_quoted_task_title_containing_digits_is_not_flagged():
    text = 'Abrar completed "Task 55" and started "Module 2" today.'
    assert _find_unsupported_numeric_claims(text, allowed_numbers=set()) == []


def test_bare_number_with_no_unit_context_is_not_flagged():
    """A stray digit with no attached unit word is not confidently a metric claim -- this
    mirrors the "Task 55" example when it isn't quoted, and avoids reintroducing false
    positives for incidental digits."""
    text = "Task 55 was mentioned without further detail."
    assert _find_unsupported_numeric_claims(text, allowed_numbers=set()) == []


def test_duration_phrases_are_flagged():
    assert _find_unsupported_numeric_claims("The team logged 55 minutes today.", set()) == ["55 minutes"]
    assert _find_unsupported_numeric_claims("Work continued for 11 hours.", set()) == ["11 hours"]


def test_percentage_is_flagged():
    assert _find_unsupported_numeric_claims("Progress reached 55% complete.", set()) == ["55%"]


def test_count_phrases_are_flagged():
    assert _find_unsupported_numeric_claims("Abrar finished 11 tasks.", set()) == ["11 tasks"]
    assert _find_unsupported_numeric_claims("2 members were active this period.", set()) == ["2 members"]
    assert _find_unsupported_numeric_claims("Rachel completed 3 completed tasks.", set()) == ["3 completed"]


def test_compact_duration_shorthand_is_flagged():
    claims = _find_unsupported_numeric_claims("The workspace logged 4h 48m of focused work.", set())
    assert "4h" in claims
    assert "48m" in claims


def test_allowed_calendar_day_is_not_flagged_but_unrelated_ordinal_is():
    allowed = {"16", "17", "9", "2026"}
    assert _find_unsupported_numeric_claims("Work spanned the 16th and the 17th.", allowed) == []
    assert _find_unsupported_numeric_claims("Work continued from the 25th.", allowed) == ["25th"]


def test_mixed_text_flags_only_the_genuine_claim():
    """A narrative that both references an email AND states an unsupported duration should
    flag only the duration -- the email must never contribute a false positive."""
    text = (
        "Abrar invited araysh55@gmail.com, which remains pending, and separately logged "
        "11 hours of focused work."
    )
    assert _find_unsupported_numeric_claims(text, set()) == ["11 hours"]


def test_uuids_urls_and_timestamps_are_never_flagged():
    """Identifiers and formats are not metric claims, however many digits they hold."""
    for text in (
        "The task 3f2a9c1e-1234-4bcd-9876-0123456789ab was mentioned in passing.",
        "See https://example.com/tasks/12345 for details, or www.example.com/report/2026 09.",
        "It was last touched at 2026-09-18T14:45:00Z and again on 2026-09-19 09:30.",
        "Cf. 11 22 33 44 in the identifier 8d1e-1234-5678-9abc-def012345678 (a raw UUID tail).",
    ):
        assert _find_unsupported_numeric_claims(text, allowed_numbers=set()) == [], text


def test_a_count_next_to_an_identifier_is_still_caught():
    """Stripping identifiers must not blind the check to a real claim beside them."""
    text = "Task 3f2a9c1e-1234-4bcd-9876-0123456789ab took 55 minutes."
    assert _find_unsupported_numeric_claims(text, allowed_numbers=set()) == ["55 minutes"]
