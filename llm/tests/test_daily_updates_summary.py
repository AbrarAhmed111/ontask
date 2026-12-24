"""
Daily Updates in the Daily Report (supabase/migrations/0049_daily_updates.sql).

What members explicitly report -- done / blocked on / next -- reaches the SAME single model call as the
recorded activity, in a section of its own. These tests pin the contract that keeps the narrative honest:

- the model is shown BOTH the deterministic activity and the Daily Updates, with task titles resolved
  server-side, people as opaque references and no ids;
- recorded activity stays authoritative: a claim is handed over next to the task's real state and whether
  the records show work on it, never as a fact, and a window with only Daily Updates is not "activity";
- nothing about the update can make a second model call or change the validated shape of the narrative.

Completely mocked -- no real LLM calls. Exact prose is never asserted, only the structured context and the
prompt the model is given.
"""

import json
import pytest
from unittest.mock import AsyncMock, patch

from src.app.schemas.summary import DailyReportDraft, StructuredSnapshot
from src.app.services.report_context import (
    MAX_UPDATE_ITEMS_PER_SECTION,
    build_fallback_paragraphs,
    build_report_context,
)
from src.app.services.summary_service import SYSTEM_PROMPT, SummaryService
from tests.factories import (
    ABRAR,
    RACHEL,
    USAGE,
    daily_update,
    event,
    rachel,
    snapshot,
    task,
    update_item,
)
from src.app.schemas.summary import MemberEntry, TaskStatus

GATEWAY_TARGET = "src.app.services.summary_service.gateway.generate_structured"
IQRA = "user-iqra"

SLACK = "Slack Integration"
PAYMENT = "Payment Integration"
TESTING = "Slack Notification Testing"


def _abrar_on_slack() -> MemberEntry:
    """The recorded facts of the regression fixture: Abrar worked on "Slack Integration", it was
    completed, 2h focused."""
    return MemberEntry(
        user_id=ABRAR,
        display_name="Abrar Ahmed",
        focused_seconds=7200,
        events=[
            event("started", 0, "task-slack", SLACK),
            event("completed", 120, "task-slack", SLACK),
        ],
        task_activity=[
            task("task-slack", SLACK, 7200, current_status="completed", status_end=TaskStatus.completed),
        ],
    )


def _abrars_update():
    return daily_update(
        items=[
            update_item(
                "done",
                "Finished the Slack integration",
                task_id="task-slack",
                task_title=SLACK,
                task_status="completed",
            ),
            update_item(
                "blocker",
                "Waiting for production credentials from @Iqra Nadeem",
                mentioned=[(IQRA, "Iqra Nadeem")],
                task_id="task-pay",
                task_title=PAYMENT,
                task_status="queued",
            ),
            update_item(
                "next",
                "Test Slack notifications",
                task_id="task-test",
                task_title=TESTING,
                task_status="queued",
            ),
        ]
    )


def _snapshot(updates=None, members=None) -> StructuredSnapshot:
    return snapshot(
        "shared",
        members if members is not None else [_abrar_on_slack()],
        daily_updates=[_abrars_update()] if updates is None else updates,
    )


def _draft(text: str):
    return (DailyReportDraft(paragraphs=[text]), "Gemini", "gemini-2.5-flash-lite", USAGE, [])


async def _generate(snap: StructuredSnapshot, *results):
    with patch(GATEWAY_TARGET, new_callable=AsyncMock) as mock_generate:
        mock_generate.side_effect = list(results)
        response = await SummaryService().generate_summary(snap)
    return response, mock_generate


def _sent_json(mock_generate) -> dict:
    """The verified-facts JSON the model was actually sent."""
    content = mock_generate.await_args.kwargs["messages"][1].content
    return json.loads(content[content.index("{") : content.rindex("}") + 1])


# ── the regression fixture: both sources reach the one model call ─────────────


@pytest.mark.asyncio
async def test_the_model_call_carries_both_the_recorded_activity_and_the_daily_updates():
    good = '[[m1]] completed "Slack Integration". [[m1]] said the next step is "Slack Notification Testing".'
    _, mock_generate = await _generate(_snapshot(), _draft(good))

    sent = _sent_json(mock_generate)
    # 1. deterministic activity
    [story] = sent["tasks"]
    assert story["task"] == SLACK
    assert story["what_happened_in_order"] == ["worked", "completed"]
    assert story["current_status_at_end"] == "completed"
    # 2. Daily Update context, apart from it
    [update] = sent["daily_updates"]
    assert update["person"] == "m1"
    assert update["said_they_did"][0]["said"] == "Finished the Slack integration"
    assert update["said_they_did"][0]["task"] == SLACK
    assert update["said_they_are_blocked_on"][0]["task"] == PAYMENT
    assert update["said_they_will_do_next"][0]["task"] == TESTING
    # and ONE call, not one for the updates
    assert mock_generate.await_count == 1


@pytest.mark.asyncio
async def test_no_second_model_call_is_made_for_daily_updates_even_when_the_narrative_needs_a_retry():
    bad = "[[m1]] spent 2 hours on the work."  # a duration: rejected, retried once
    good = '[[m1]] completed "Slack Integration".'
    response, mock_generate = await _generate(_snapshot(), _draft(bad), _draft(good))
    # the retry is the existing corrective retry -- never an extra call just for the updates
    assert mock_generate.await_count == 2
    assert response.meta.used_fallback_template is False


@pytest.mark.asyncio
async def test_titles_are_resolved_before_the_model_and_no_ids_or_names_reach_it():
    _, mock_generate = await _generate(_snapshot(), _draft('[[m1]] completed "Slack Integration".'))
    content = mock_generate.await_args.kwargs["messages"][1].content
    for identifier in ("task-slack", "task-pay", "task-test", ABRAR, IQRA):
        assert identifier not in content
    for name in ("Abrar", "Ahmed", "Iqra", "Nadeem"):
        assert name not in content
    # a person the author tagged is a reference in the author's own words
    blocker = json.loads(content[content.index("{") : content.rindex("}") + 1])["daily_updates"][0][
        "said_they_are_blocked_on"
    ][0]
    assert "@Iqra" not in blocker["said"]
    assert "[[m" in blocker["said"]
    assert blocker["asked"] and blocker["asked"][0] in blocker["said"]


def test_a_snapshot_without_daily_updates_is_unchanged():
    """The key is absent, so nothing about the model's input differs from before this feature."""
    with_none = build_report_context(snapshot("shared", [_abrar_on_slack()])).model_input
    assert "daily_updates" not in with_none
    parsed = StructuredSnapshot.model_validate(
        {
            "workspace_id": "ws-1",
            "workspace_name": "Design Team",
            "report_start": "2026-09-18T12:00:00+00:00",
            "report_end": "2026-09-19T12:00:00+00:00",
            "timezone": "UTC",
            "total_focused_seconds": 0,
            "members": [],
        }
    )
    assert parsed.daily_updates == []


# ── recorded activity stays authoritative ─────────────────────────────────────


def test_a_completion_claim_is_handed_over_beside_the_tasks_real_state():
    """The Payment claim in the fixture is "blocked on", but a "done" claim about a task the records show
    as queued with no activity must reach the model with exactly that -- so it cannot be repeated as fact."""
    update = daily_update(
        items=[
            update_item("done", "Completed Payment Integration", task_id="task-pay", task_title=PAYMENT, task_status="queued"),
            update_item("done", "Finished the Slack integration", task_id="task-slack", task_title=SLACK, task_status="completed"),
        ]
    )
    context = build_report_context(_snapshot([update]))
    payment, slack = context.model_input["daily_updates"][0]["said_they_did"]

    assert payment["task"] == PAYMENT
    assert payment["task_status_at_end"] == "queued"
    assert payment["recorded_activity_on_this_task"] == "none"  # nothing in the records backs it up

    assert slack["task_status_at_end"] == "completed"
    assert slack["recorded_activity_on_this_task"] == "by_them"  # strong confirmation


def test_the_periods_own_record_of_a_task_wins_over_the_state_read_later():
    """A regenerated report reads task status later; the snapshot's window-correct record is preferred."""
    update = daily_update(
        items=[update_item("done", "Finished it", task_id="task-slack", task_title=SLACK, task_status="queued")]
    )
    [item] = build_report_context(_snapshot([update])).model_input["daily_updates"][0]["said_they_did"]
    assert item["task_status_at_end"] == "completed"


def test_activity_by_someone_else_is_told_apart_from_the_authors_own():
    update = daily_update(
        items=[update_item("done", "Did the onboarding work", task_id="task-onboarding", task_title="Onboarding flow", task_status="working")]
    )
    snap = _snapshot([update], members=[_abrar_on_slack(), rachel()])
    [item] = build_report_context(snap).model_input["daily_updates"][0]["said_they_did"]
    assert item["recorded_activity_on_this_task"] == "by_someone_else"
    assert item["task_status_at_end"] == "working"


def test_a_reported_blocker_does_not_become_a_recorded_blocker():
    """The Daily Update is only a report: `blockers` (recorded) is untouched, and the task's own state is what
    tells the model whether it is currently blocked."""
    context = build_report_context(_snapshot())
    assert "blockers" not in context.model_input
    [blocker] = context.model_input["daily_updates"][0]["said_they_are_blocked_on"]
    assert blocker["task_status_at_end"] == "queued"  # not "blocked": the task was never actually blocked


def test_a_blocker_that_the_records_agree_with_says_so_through_the_status():
    update = daily_update(
        items=[update_item("blocker", "Stuck on credentials", task_id="task-pay", task_title=PAYMENT, task_status="blocked")]
    )
    [blocker] = build_report_context(_snapshot([update])).model_input["daily_updates"][0]["said_they_are_blocked_on"]
    assert blocker["task_status_at_end"] == "blocked"


@pytest.mark.asyncio
async def test_daily_updates_alone_are_not_activity_and_never_call_the_model():
    """No recorded activity: only claims. The report says nothing was recorded rather than narrating them."""
    snap = _snapshot(members=[])
    snap.total_focused_seconds = 0
    assert snap.has_activity is False
    response, mock_generate = await _generate(snap)
    mock_generate.assert_not_awaited()
    assert response.meta.used_fallback_template is True
    assert "Payment" not in response.narrative.overall_summary


def test_the_deterministic_fallback_never_repeats_a_claim():
    """If the model is unavailable the fallback is built from recorded facts only."""
    with_updates = build_fallback_paragraphs(_snapshot())
    without = build_fallback_paragraphs(_snapshot([]))
    assert with_updates == without
    assert all("Payment" not in p and "credentials" not in p for p in with_updates)


# ── what's next / blockers / mentions ─────────────────────────────────────────


def test_next_steps_reach_the_model_only_when_they_were_reported():
    update = daily_update(items=[update_item("done", "Wrapped up", task_id="task-slack", task_title=SLACK)])
    entry = build_report_context(_snapshot([update])).model_input["daily_updates"][0]
    assert "said_they_will_do_next" not in entry
    assert "said_they_are_blocked_on" not in entry

    entry = build_report_context(_snapshot()).model_input["daily_updates"][0]
    assert entry["said_they_will_do_next"][0]["task"] == TESTING


def test_a_mentioned_member_is_a_reference_and_is_listed_as_asked():
    context = build_report_context(_snapshot())
    [blocker] = context.model_input["daily_updates"][0]["said_they_are_blocked_on"]
    ref = context.people.ref(IQRA)
    assert ref and ref != context.people.ref(ABRAR)
    assert blocker["asked"] == [ref]
    assert f"[[{ref}]]" in blocker["said"]
    assert ref in context.model_input["people"]


def test_an_author_with_no_recorded_activity_is_still_a_person_the_report_can_name():
    update = daily_update(user_id=RACHEL, display_name="Rachel Smith", items=[update_item("next", "Start the API work")])
    context = build_report_context(_snapshot([update]))
    assert context.people.ref(RACHEL)
    assert context.model_input["daily_updates"][0]["person"] == context.people.ref(RACHEL)


def test_two_members_with_the_same_first_name_stay_two_people():
    update_a = daily_update(items=[update_item("done", "Did A")])
    update_b = daily_update(user_id="user-other-abrar", display_name="Abrar Khan", items=[update_item("done", "Did B")])
    context = build_report_context(_snapshot([update_a, update_b]))
    refs = [u["person"] for u in context.model_input["daily_updates"]]
    assert len(set(refs)) == 2  # never merged on the display name
    assert context.people.display(refs[0]) != context.people.display(refs[1])


# ── malformed and stale data ──────────────────────────────────────────────────


def test_a_reference_to_a_deleted_task_keeps_the_words_and_names_no_task():
    update = daily_update(items=[update_item("done", "Wrapped up the soon-deleted work", task_id="task-gone")])
    [item] = build_report_context(_snapshot([update])).model_input["daily_updates"][0]["said_they_did"]
    assert item == {"said": "Wrapped up the soon-deleted work"}


def test_empty_or_unknown_items_are_left_out_rather_than_described():
    update = daily_update(
        items=[
            update_item("done", "   "),
            update_item("wrong", "not a section"),
            update_item("done", "Real work", task_id="task-slack", task_title=SLACK),
        ]
    )
    entry = build_report_context(_snapshot([update])).model_input["daily_updates"][0]
    assert [i["said"] for i in entry["said_they_did"]] == ["Real work"]
    assert set(entry) == {"person", "said_they_did"}


def test_an_update_with_nothing_usable_is_left_out_entirely():
    update = daily_update(items=[update_item("done", "  ")])
    assert "daily_updates" not in build_report_context(_snapshot([update])).model_input


def test_a_long_update_is_summarised_not_transcribed():
    update = daily_update(items=[update_item("done", f"Item number {i}") for i in range(30)])
    entry = build_report_context(_snapshot([update])).model_input["daily_updates"][0]
    assert len(entry["said_they_did"]) == MAX_UPDATE_ITEMS_PER_SECTION


# ── the prompt ────────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_the_prompt_says_daily_updates_are_context_and_recorded_activity_is_authoritative():
    _, mock_generate = await _generate(_snapshot(), _draft('[[m1]] completed "Slack Integration".'))
    prompt = mock_generate.await_args.kwargs["messages"][0].content
    assert prompt == SYSTEM_PROMPT
    for rule in (
        "member-authored context",
        "never overrides it and is never proof that anything changed",
        "do NOT say it was completed",
        "Keep the three kinds apart",
        "do not invent next steps, blockers or work",
        "never merge people because their names look alike",
        "Never write an id",
        "never to anyone else",
    ):
        assert rule in prompt
    human = mock_generate.await_args.kwargs["messages"][1].content
    assert "not a verified fact" in human


# ── validation still applies to a narrative built with updates ────────────────


@pytest.mark.asyncio
async def test_a_task_named_only_in_a_daily_update_may_be_named_by_its_exact_title():
    good = '[[m1]] completed "Slack Integration" and said the next step is "Slack Notification Testing".'
    response, mock_generate = await _generate(_snapshot(), _draft(good))
    assert response.meta.used_fallback_template is False
    assert "Slack Notification Testing" in response.narrative.overall_summary
    assert "Abrar" in response.narrative.overall_summary  # [[m1]] rendered as a name
    assert mock_generate.await_count == 1


@pytest.mark.asyncio
async def test_an_invented_task_is_still_rejected():
    bad = '[[m1]] completed "Slack Integration" and then started "Quarterly Budget Review".'
    good = '[[m1]] completed "Slack Integration".'
    response, mock_generate = await _generate(_snapshot(), _draft(bad), _draft(good))
    assert mock_generate.await_count == 2
    assert response.meta.used_fallback_template is False


@pytest.mark.asyncio
async def test_a_members_own_words_are_not_quotable_only_recorded_reasons_are():
    # Quoting an item EXACTLY as the member wrote it is still refused: only titles and recorded
    # blocker reasons may be put in quotes.
    bad = '[[m1]] wrote "Finished the Slack integration".'
    good = '[[m1]] said they were waiting on a teammate for "Payment Integration".'
    response, mock_generate = await _generate(_snapshot(), _draft(bad), _draft(good))
    assert mock_generate.await_count == 2
    assert "Finished the Slack integration" not in response.narrative.overall_summary


@pytest.mark.asyncio
async def test_an_unknown_person_is_still_rejected_with_daily_updates_present():
    bad = '[[m9]] completed "Slack Integration".'
    good = '[[m1]] completed "Slack Integration".'
    _, mock_generate = await _generate(_snapshot(), _draft(bad), _draft(good))
    assert mock_generate.await_count == 2
