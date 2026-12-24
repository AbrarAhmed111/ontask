"""
Unit tests for SummaryService (Phase 11 -- automatic rolling-24h Daily Report, as a narrative).

The service turns a deterministic snapshot into a short natural narrative: the model is shown a
condensed, name-free view of the facts (services/report_context.py) and returns a few paragraphs;
the service validates them against that same view and renders them (people's references become
their names). These tests pin the rules that keep the narrative honest -- exact task titles, known
people only, no numbers, no placeholder task names, the right length and voice for a personal or a
shared workspace -- and that when the model cannot satisfy them the report still completes from the
deterministic facts. Completely mocked -- no real LLM calls.
"""

import pytest
from unittest.mock import AsyncMock, patch

from src.app.schemas.summary import (
    DailyReportDraft,
    InvitationActivityEntry,
    MemberEntry,
    MemberEventEntry,
    StructuredSnapshot,
    WorkspaceChanges,
)
from src.app.services.summary_service import SummaryService
from tests.factories import (
    BOOK,
    EVO,
    USAGE,
    abrar,
    event,
    shared_snapshot,
    snapshot,
    task,
)

GATEWAY_TARGET = "src.app.services.summary_service.gateway.generate_structured"

PERSONAL_GOOD = (
    f'[[m1]] spent most of the reporting period on "{EVO}", picking it back up several times, '
    f"completing it, reopening it as the work continued, and finally completing it again. "
    f'[[m1]] also spent some time on "{BOOK}", pausing and resuming the work.'
)


def _result(*paragraphs: str):
    return (DailyReportDraft(paragraphs=list(paragraphs)), "Gemini", "gemini-2.5-flash-lite", USAGE, [])


async def _generate(snap: StructuredSnapshot, *results):
    """Runs the service against a mocked gateway; returns (response, the mock)."""
    with patch(GATEWAY_TARGET, new_callable=AsyncMock) as mock_generate:
        if len(results) == 1:
            mock_generate.return_value = results[0]
        else:
            mock_generate.side_effect = list(results)
        response = await SummaryService().generate_summary(snap)
    return response, mock_generate


def _warnings(response) -> str:
    return " | ".join(response.meta.validation_warnings)


# ── no activity ──────────────────────────────────────────────────────────────


def _idle_snapshot() -> StructuredSnapshot:
    return snapshot(members=[], metrics=None)


@pytest.mark.asyncio
async def test_no_activity_short_circuits_without_calling_llm():
    """No events, no time, no workspace changes -> deterministic sentence, zero LLM calls."""
    response, mock_generate = await _generate(_idle_snapshot(), _result("unused"))

    mock_generate.assert_not_called()
    assert response.meta.provider == "none"
    assert response.meta.used_fallback_template is True
    assert "No significant workspace activity" in response.narrative.overall_summary
    assert "previous 24 hours" in response.narrative.overall_summary


@pytest.mark.asyncio
async def test_invitation_only_window_does_not_short_circuit():
    """A window with zero focused time but a real workspace change (an invitation) must still
    generate a real report rather than being treated as an idle window."""
    snap = snapshot(
        "shared",
        [
            MemberEntry(
                user_id="user-abrar",
                display_name="Abrar Ahmed",
                focused_seconds=0,
                events=[
                    MemberEventEntry(
                        type="invitation_sent",
                        timestamp="2026-09-18T09:00:00Z",
                        subject="ali@example.com",
                        metadata={"invited_email": "ali@example.com", "status": "pending"},
                    )
                ],
            )
        ],
        workspace_changes=WorkspaceChanges(
            invitations=[
                InvitationActivityEntry(
                    invited_email="ali@example.com",
                    invited_by_user_id="user-abrar",
                    invited_by_name="Abrar Ahmed",
                    status="pending",
                )
            ]
        ),
    )
    assert snap.has_activity is True
    _, mock_generate = await _generate(snap, _result("[[m1]] sent a workspace invitation that is still pending."))
    mock_generate.assert_awaited_once()


# ── the narrative: personal ──────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_personal_narrative_uses_the_users_name_and_reads_as_one_paragraph():
    response, mock_generate = await _generate(snapshot(), _result(PERSONAL_GOOD))

    mock_generate.assert_awaited_once()
    text = response.narrative.overall_summary
    assert response.meta.used_fallback_template is False
    assert response.meta.validation_warnings == []
    assert text.startswith(f'Abrar spent most of the reporting period on "{EVO}"')
    assert "[[" not in text and "Ahmed" not in text  # first name; the reference is gone
    assert "\n" not in text  # one paragraph
    # prose only: the legacy structured fields stay empty
    assert response.narrative.members == []
    assert response.narrative.highlights == []
    assert response.narrative.workspace_changes_summary == ""


@pytest.mark.asyncio
async def test_personal_narrative_must_stay_a_single_short_paragraph():
    two = _result("[[m1]] worked on it.", "[[m1]] also worked on something else.")
    response, _ = await _generate(snapshot(), two)
    assert response.meta.used_fallback_template is True
    assert "too many paragraphs" in _warnings(response)

    rambling = _result(" ".join(["[[m1]] kept going with the work and then some more."] * 30))
    response, _ = await _generate(snapshot(), rambling)
    assert response.meta.used_fallback_template is True
    assert "too long" in _warnings(response)


@pytest.mark.asyncio
async def test_a_personal_report_is_never_about_a_team():
    for text in (
        f'The member completed "{EVO}".',
        f'[[m1]], the only member of the workspace, completed "{EVO}".',
        f'The team saw [[m1]] finish "{EVO}".',
    ):
        response, _ = await _generate(snapshot(), _result(text))
        assert response.meta.used_fallback_template is True, text
        assert "personal workspace as a team" in _warnings(response), text


@pytest.mark.asyncio
async def test_bullets_lists_line_breaks_and_markdown_are_rejected():
    for text in (
        f'- [[m1]] completed "{EVO}"\n- [[m1]] resumed "{BOOK}"',
        f'[[m1]] completed "{EVO}".\n[[m1]] resumed "{BOOK}".',
        f'**[[m1]]** completed "{EVO}".',
    ):
        response, _ = await _generate(snapshot(), _result(text))
        assert response.meta.used_fallback_template is True, text
        assert "prose" in _warnings(response), text


@pytest.mark.asyncio
async def test_no_gendered_pronouns_are_guessed_for_anyone():
    response, _ = await _generate(snapshot(), _result(f'[[m1]] completed "{EVO}" and he reopened it later.'))
    assert response.meta.used_fallback_template is True
    assert "gendered pronoun" in _warnings(response)

    # ...but a pronoun that is part of a real task title is not the narrative's own
    snap = snapshot(
        members=[
            abrar(
                events=[event("completed", 5, "task-reply", "Reply to her email")],
                task_activity=[task("task-reply", "Reply to her email", 600, current_status="completed")],
            )
        ]
    )
    response, _ = await _generate(snap, _result('[[m1]] completed "Reply to her email".'))
    assert response.meta.used_fallback_template is False


# ── the narrative: shared ────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_shared_narrative_can_reference_several_members_by_identity():
    text = (
        f'[[m1]] spent most of the reporting period on "{EVO}", completing it after several work '
        f'sessions. [[m2]] also started on "Onboarding flow", which is still being worked on.'
    )
    response, _ = await _generate(shared_snapshot(), _result(text))

    assert response.meta.used_fallback_template is False
    out = response.narrative.overall_summary
    assert out.startswith("Abrar spent most of") and "Rachel also started" in out
    assert "[[" not in out


@pytest.mark.asyncio
async def test_shared_narrative_may_run_to_three_paragraphs_but_not_four():
    para = f'[[m1]] worked on "{EVO}".'
    response, _ = await _generate(shared_snapshot(), _result(para, para, para))
    assert response.meta.used_fallback_template is False
    assert response.narrative.overall_summary.count("\n\n") == 2

    response, _ = await _generate(shared_snapshot(), _result(para, para, para, para))
    assert response.meta.used_fallback_template is True
    assert "too many paragraphs" in _warnings(response)


@pytest.mark.asyncio
async def test_a_member_who_is_not_in_the_data_is_rejected_then_corrected():
    bad = _result(f'[[m7]] completed "{EVO}".')
    good = _result(f'[[m1]] completed "{EVO}".')
    response, mock_generate = await _generate(shared_snapshot(), bad, good)

    assert mock_generate.await_count == 2
    assert response.meta.used_fallback_template is False
    assert response.narrative.overall_summary == f'Abrar completed "{EVO}".'
    retry = mock_generate.await_args_list[1].kwargs["messages"][-1].content
    assert "[[m7]]" in retry  # the model is told exactly what it got wrong


@pytest.mark.asyncio
async def test_two_people_with_the_same_first_name_are_told_apart_by_identity():
    snap = shared_snapshot()
    snap.members.append(
        abrar(user_id="user-abrar-khan", display_name="Abrar Khan", events=[], task_activity=[], focused_seconds=0)
    )
    response, _ = await _generate(snap, _result(f'[[m1]] completed "{EVO}" while [[m3]] reviewed it.'))
    assert response.narrative.overall_summary == f'Abrar Ahmed completed "{EVO}" while Abrar Khan reviewed it.'


# ── what the model is shown ──────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_the_model_is_shown_verified_facts_but_no_names_numbers_or_raw_events():
    _, mock_generate = await _generate(snapshot(), _result(PERSONAL_GOOD))

    sent = mock_generate.await_args.kwargs["messages"][1].content
    assert EVO in sent and BOOK in sent  # exact titles, resolved before the model
    assert "current_status_at_end" in sent
    assert "Abrar" not in sent and "Ahmed" not in sent  # people are references
    for number in ("17280", "10800", "6480", "4h 48m"):
        assert number not in sent  # the model has no duration to restate
    assert "task-evo" not in sent  # nor an id it would have to map to a title
    assert "resumed" not in sent  # the raw event log is not handed over


@pytest.mark.asyncio
async def test_the_prompt_forbids_generic_task_names_numbers_and_guessing_gender():
    _, mock_generate = await _generate(snapshot(), _result(PERSONAL_GOOD))
    prompt = mock_generate.await_args.kwargs["messages"][0].content
    assert '"a task"' in prompt and "EXACT" in prompt
    assert "Write no digits" in prompt
    assert "gendered pronouns" in prompt
    assert "ONE short paragraph" in prompt


# ── task identity ────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_a_known_task_title_is_never_replaced_by_a_generic_noun():
    bad = _result("[[m1]] worked on a task, then another task, then some task.")
    good = _result(PERSONAL_GOOD)
    response, mock_generate = await _generate(snapshot(), bad, good)

    assert mock_generate.await_count == 2
    assert response.meta.used_fallback_template is False
    assert EVO in response.narrative.overall_summary
    assert "generic" in mock_generate.await_args_list[1].kwargs["messages"][-1].content


@pytest.mark.asyncio
async def test_the_task_is_only_acceptable_once_a_title_has_been_given():
    unnamed, _ = await _generate(snapshot(), _result("[[m1]] resumed the task several times and completed it."))
    assert unnamed.meta.used_fallback_template is True
    assert "without naming it" in _warnings(unnamed)

    named, _ = await _generate(
        snapshot(), _result(f'[[m1]] resumed "{EVO}" several times, and completed the task in the end.')
    )
    assert named.meta.used_fallback_template is False


@pytest.mark.asyncio
async def test_a_re_cased_title_is_restored_to_the_tasks_exact_title():
    response, _ = await _generate(snapshot(), _result('[[m1]] completed "working on ontask evolution".'))
    assert response.meta.used_fallback_template is False
    assert response.narrative.overall_summary == f'Abrar completed "{EVO}".'


@pytest.mark.asyncio
async def test_a_task_that_is_not_in_the_data_is_rejected_not_repeated():
    response, _ = await _generate(snapshot(), _result('[[m1]] completed "Launch the mobile app".'))
    assert response.meta.used_fallback_template is True
    assert "does not match any task title" in _warnings(response)
    assert "Launch the mobile app" not in response.narrative.overall_summary


@pytest.mark.asyncio
async def test_a_task_that_could_not_be_resolved_is_never_offered_to_the_model():
    snap = snapshot(members=[abrar(events=[event("resumed", 5, "task-ghost", None), *abrar().events])])
    _, mock_generate = await _generate(snap, _result(PERSONAL_GOOD))
    sent = mock_generate.await_args.kwargs["messages"][1].content
    assert "task-ghost" not in sent and "null" not in sent


@pytest.mark.asyncio
async def test_a_quoted_invited_email_with_digits_is_not_mistaken_for_a_number():
    snap = shared_snapshot(
        workspace_changes=WorkspaceChanges(
            invitations=[
                InvitationActivityEntry(
                    invited_email="araysh55@gmail.com",
                    invited_by_user_id="user-abrar",
                    invited_by_name="Abrar Ahmed",
                    status="pending",
                )
            ]
        )
    )
    response, _ = await _generate(
        snap, _result('[[m1]] invited "araysh55@gmail.com" to the workspace, and the invitation is still pending.')
    )
    assert response.meta.used_fallback_template is False
    assert response.meta.validation_warnings == []


# ── numbers ──────────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_duration_or_count_stated_by_ai_is_rejected_even_when_correct():
    """The backend owns every number: 4h 48m IS the true total here, and stating it is still rejected."""
    for text in (
        f'[[m1]] focused 4h 48m across 2 tasks, completing "{EVO}".',
        f'[[m1]] completed "{EVO}" in 3 hours.',
        f'[[m1]] worked on two tasks and completed "{EVO}" twice.',
        f'[[m1]] made 100% progress on "{EVO}".',
    ):
        response, _ = await _generate(snapshot(), _result(text))
        assert response.meta.used_fallback_template is True, text
        assert "unsupported numeric claim" in _warnings(response), text


@pytest.mark.asyncio
async def test_amounts_described_in_words_are_fine():
    response, _ = await _generate(
        snapshot(), _result(f'[[m1]] worked on "{EVO}" for most of the reporting period, and briefly on "{BOOK}".')
    )
    assert response.meta.used_fallback_template is False


@pytest.mark.asyncio
async def test_numeric_allowlist_covers_both_window_boundary_dates():
    """A rolling 24h window can span two calendar dates (the 18th and the 19th here) -- the AI may
    restate either day in prose, but an unrelated day (the 25th) must still be caught."""
    ok, _ = await _generate(snapshot(), _result(f'[[m1]] worked between the 18th and the 19th, completing "{EVO}".'))
    assert ok.meta.used_fallback_template is False

    bad, _ = await _generate(snapshot(), _result(f'[[m1]] continued work started on the 25th, completing "{EVO}".'))
    assert bad.meta.used_fallback_template is True


# ── deterministic facts stay authoritative ───────────────────────────────────


@pytest.mark.asyncio
async def test_the_narrative_never_alters_the_deterministic_facts():
    snap = snapshot()
    response, _ = await _generate(snap, _result(PERSONAL_GOOD))

    assert response.snapshot.total_focused_seconds == 17280
    assert response.snapshot.members[0].focused_seconds == 17280
    assert response.snapshot.metrics.tasks_completed == 1
    assert response.snapshot.metrics.tasks_worked_on == 2
    assert response.snapshot.report_start == snap.report_start and response.snapshot.report_end == snap.report_end
    statuses = {t.title: t.current_status for t in response.snapshot.members[0].task_activity}
    assert statuses == {EVO: "completed", BOOK: "paused"}
    assert "4h" not in response.narrative.overall_summary and "48m" not in response.narrative.overall_summary


@pytest.mark.asyncio
async def test_a_wrong_total_from_the_ai_is_rejected_not_shown_beside_the_real_one():
    response, _ = await _generate(snapshot(), _result(f'[[m1]] logged 4h 49m on "{EVO}".'))
    assert response.meta.used_fallback_template is True
    assert response.snapshot.total_focused_seconds == 17280
    assert "4h 49m" not in response.narrative.overall_summary


# ── the fallback ─────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_repeated_validation_failure_falls_back_to_a_concise_deterministic_summary():
    bad = _result("[[m1]] worked on a task, a task and a task for 999 hours.")
    response, mock_generate = await _generate(snapshot(), bad)

    assert mock_generate.await_count == 2  # one corrective retry, then give up
    assert response.meta.used_fallback_template is True
    assert response.meta.provider == "none"
    assert len(response.meta.validation_warnings) > 0
    assert response.narrative.overall_summary == (
        f'Abrar spent 4h 48m focused on 2 tasks during the reporting period, completing "{EVO}" '
        f'and continuing work on "{BOOK}".'
    )
    assert "a task" not in response.narrative.overall_summary


@pytest.mark.asyncio
async def test_gateway_exhaustion_falls_back_to_the_same_deterministic_summary():
    with patch(GATEWAY_TARGET, new_callable=AsyncMock) as mock_generate:
        mock_generate.side_effect = RuntimeError("All LLM providers are currently unavailable or in cooldown.")
        response = await SummaryService().generate_summary(shared_snapshot())

    assert response.meta.used_fallback_template is True
    assert response.meta.provider == "none"
    text = response.narrative.overall_summary
    assert text.startswith("The workspace logged 5h 48m of focused work during the reporting period.")
    assert EVO in text and BOOK in text and "Onboarding flow" in text


@pytest.mark.asyncio
async def test_a_snapshot_from_before_this_update_still_narrates():
    """Reports regenerated from a pre-0042 snapshot carry no workspace_type, metrics or
    current_status -- all optional, with the shared voice as the default."""
    legacy = StructuredSnapshot.model_validate(
        {
            "workspace_id": "ws-1",
            "workspace_name": "Design Team",
            "report_start": "2026-09-16T12:00:00+00:00",
            "report_end": "2026-09-17T12:00:00+00:00",
            "timezone": "UTC",
            "total_focused_seconds": 1800,
            "members": [
                {
                    "user_id": "u1",
                    "display_name": "Amina",
                    "focused_seconds": 1800,
                    "events": [
                        {"type": "completed", "timestamp": "2026-09-16T13:00:00Z", "task_id": "t1", "task_title": "Redesign homepage"}
                    ],
                    "task_activity": [
                        {"task_id": "t1", "title": "Redesign homepage", "focused_seconds": 1800, "status_end": "completed"}
                    ],
                }
            ],
        }
    )
    assert legacy.workspace_type == "shared" and legacy.metrics is None
    response, _ = await _generate(legacy, _result('[[m1]] completed "Redesign homepage".'))
    assert response.meta.used_fallback_template is False
    assert response.narrative.overall_summary == 'Amina completed "Redesign homepage".'
