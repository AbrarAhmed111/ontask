"""
Task blockers in the Daily Report (supabase/migrations/0041_task_blockers.sql).

The SQL aggregator hands this service a `blockers` list built straight from the blocker tables.
These tests pin the contract that keeps the narrative honest about them: a blockers-only window is
real activity, the model is shown the recorded facts (people as references, the team's own words
verbatim), a quoted reason must be copied exactly, an invented one is rejected, and when the AI
fails the report still comes back with the blockers intact. Completely mocked -- no real LLM calls.
"""

import pytest
from unittest.mock import AsyncMock, patch

from src.app.schemas.summary import (
    DailyReportDraft,
    MemberEntry,
    MemberEventEntry,
    StructuredSnapshot,
)
from src.app.services.summary_service import SummaryService
from tests.factories import USAGE, blocker

GATEWAY_TARGET = "src.app.services.summary_service.gateway.generate_structured"

REASON = "Waiting for API credentials from Araysh."
NOTE = "API credentials have been provided."


def _blocker(**overrides):
    return blocker(task_id="task-1", task_title="Student API", blocked_by_user_id="user-1", blocked_by_name="Abrar", **overrides)


def _snapshot(blockers=None, members=None) -> StructuredSnapshot:
    return StructuredSnapshot(
        workspace_id="ws-1",
        workspace_name="Design Team",
        workspace_type="shared",
        report_start="2026-09-16T12:00:00+00:00",
        report_end="2026-09-17T12:00:00+00:00",
        timezone="Asia/Karachi",
        total_focused_seconds=0,
        members=members
        if members is not None
        else [
            MemberEntry(
                user_id="user-1",
                display_name="Abrar",
                focused_seconds=0,
                events=[
                    MemberEventEntry(
                        type="task_blocker_added",
                        timestamp="2026-09-16T13:00:00Z",
                        task_id="task-1",
                        task_title="Student API",
                        metadata={"reason": REASON},
                    )
                ],
            )
        ],
        blockers=[_blocker()] if blockers is None else blockers,
    )


def _draft(text: str):
    return (DailyReportDraft(paragraphs=[text]), "OpenAI", "gpt-4o-mini", USAGE, [])


def test_snapshot_from_before_blockers_still_parses():
    """Reports generated before this feature carry no `blockers` key -- the field defaults to empty."""
    snapshot = StructuredSnapshot.model_validate(
        {
            "workspace_id": "ws-1",
            "workspace_name": "Design Team",
            "report_start": "2026-09-16T12:00:00+00:00",
            "report_end": "2026-09-17T12:00:00+00:00",
            "timezone": "UTC",
            "total_focused_seconds": 0,
            "members": [],
        }
    )
    assert snapshot.blockers == []
    assert snapshot.has_activity is False


@pytest.mark.asyncio
async def test_blockers_alone_are_activity_and_reach_the_model():
    """A window whose only news is a blocker isn't idle: the AI is called and shown the recorded
    reason, the resolution, and the people involved -- as references, never names."""
    snapshot = _snapshot(members=[])
    assert snapshot.has_activity is True

    with patch(GATEWAY_TARGET, new_callable=AsyncMock) as mock_generate:
        mock_generate.return_value = _draft('"Student API" was blocked while waiting on a teammate, and it was later resolved.')
        await SummaryService().generate_summary(snapshot)

        mock_generate.assert_awaited_once()
        sent = mock_generate.await_args.kwargs["messages"][1].content
        for fact in (REASON, NOTE, "Student API", "asked_to_help", "resolved_by"):
            assert fact in sent
        assert "Araysh Khan" not in sent and "Abrar" not in sent.replace("Waiting", "")


@pytest.mark.asyncio
async def test_exact_quoted_blocker_reason_is_accepted():
    good = _draft(f'[[m1]] reported "Student API" as blocked: "{REASON}" [[m2]] later resolved the blocker.')
    with patch(GATEWAY_TARGET, new_callable=AsyncMock) as mock_generate:
        mock_generate.return_value = good
        response = await SummaryService().generate_summary(_snapshot())

    assert response.meta.used_fallback_template is False
    assert response.meta.validation_warnings == []
    assert REASON in response.narrative.overall_summary


@pytest.mark.asyncio
async def test_exact_quoted_resolution_note_is_accepted():
    good = _draft(f'[[m2]] resolved the blocker on "Student API": "{NOTE}"')
    with patch(GATEWAY_TARGET, new_callable=AsyncMock) as mock_generate:
        mock_generate.return_value = good
        response = await SummaryService().generate_summary(_snapshot())

    assert response.meta.used_fallback_template is False
    assert response.narrative.overall_summary == f'Araysh resolved the blocker on "Student API": "{NOTE}"'


@pytest.mark.asyncio
async def test_invented_blocker_reason_is_rejected():
    """The AI may not put words in a member's mouth: a quoted reason that isn't the recorded one is a
    fabrication, retried and then replaced by the deterministic narrative."""
    bad = _draft('[[m1]] reported "Student API" as blocked: "The database migration failed."')
    with patch(GATEWAY_TARGET, new_callable=AsyncMock) as mock_generate:
        mock_generate.return_value = bad
        response = await SummaryService().generate_summary(_snapshot())

    assert response.meta.used_fallback_template is True
    assert any("does not match any task title" in w for w in response.meta.validation_warnings)
    assert "database migration" not in response.narrative.overall_summary


@pytest.mark.asyncio
async def test_invented_numeric_detail_about_a_blocker_is_rejected():
    """Durations and counts belong to the application, blockers included."""
    bad = _draft('"Student API" was blocked for 3 hours before [[m2]] resolved it.')
    with patch(GATEWAY_TARGET, new_callable=AsyncMock) as mock_generate:
        mock_generate.return_value = bad
        response = await SummaryService().generate_summary(_snapshot())

    assert response.meta.used_fallback_template is True
    assert any("unsupported numeric claim" in w for w in response.meta.validation_warnings)


@pytest.mark.asyncio
async def test_ai_failure_still_returns_the_report_with_its_blockers():
    """The narrative can fail; the factual report cannot. With every provider exhausted the caller
    still gets the snapshot -- blockers intact -- and a deterministic narrative that mentions them."""
    with patch(GATEWAY_TARGET, new_callable=AsyncMock) as mock_generate:
        mock_generate.side_effect = RuntimeError("all providers exhausted")
        response = await SummaryService().generate_summary(_snapshot())

    assert response.meta.used_fallback_template is True
    assert response.snapshot.blockers[0].reason == REASON
    assert response.snapshot.blockers[0].resolved_by_name == "Araysh Khan"
    assert 'Abrar reported "Student API" as blocked, and the blocker was resolved.' in response.narrative.overall_summary


def test_a_blocker_still_open_at_the_end_is_not_reported_resolved():
    still_open = _blocker(
        resolved_at=None,
        resolved_by_user_id=None,
        resolved_by_name=None,
        resolution_note=None,
        still_blocked_at_report_end=True,
    )
    snapshot = _snapshot(blockers=[still_open])
    assert snapshot.blockers[0].resolved_at is None
    assert snapshot.blockers[0].still_blocked_at_report_end is True
    assert "task-1" in snapshot.known_task_ids


@pytest.mark.asyncio
async def test_a_blocker_still_open_reaches_the_model_as_unresolved_and_the_fallback_says_so():
    still_open = _blocker(
        resolved_at=None,
        resolved_by_user_id=None,
        resolved_by_name=None,
        resolution_note=None,
        still_blocked_at_report_end=True,
    )
    with patch(GATEWAY_TARGET, new_callable=AsyncMock) as mock_generate:
        mock_generate.side_effect = RuntimeError("down")
        response = await SummaryService().generate_summary(_snapshot(blockers=[still_open]))

    assert "still blocked at the end of the period" in response.narrative.overall_summary
    assert "resolved" not in response.narrative.overall_summary
