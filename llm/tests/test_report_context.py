"""
The deterministic layer of the Daily Report narrative (services/report_context.py): what the model is
shown, how people are referenced and named, and the fallback report used when the model cannot be.

Nothing here calls a model. The point of these tests is that the facts a narrative depends on -- which
task, who did it, what it ended as, how repetitive timer activity reads -- are settled by code.
"""

from src.app.services.report_context import (
    build_fallback_paragraphs,
    build_report_context,
    format_hm,
    render_paragraphs,
)
from tests.factories import (
    ABRAR,
    BOOK,
    EVO,
    RACHEL,
    abrar,
    blocker,
    event,
    rachel,
    shared_snapshot,
    snapshot,
    task,
)
from src.app.schemas.summary import (
    InvitationActivityEntry,
    MemberChangeEntry,
    WorkspaceChanges,
)


def _story(context, title):
    return next(s for s in context.stories if s.title == title)


# ── identity ─────────────────────────────────────────────────────────────────


def test_every_story_carries_the_exact_task_title():
    context = build_report_context(snapshot())
    assert {s.title for s in context.stories} == {EVO, BOOK}
    sent = [t["task"] for t in context.model_input["tasks"]]
    assert sorted(sent) == sorted([EVO, BOOK])


def test_the_model_is_never_given_a_name_only_a_reference():
    context = build_report_context(snapshot())
    text = str(context.model_input)
    assert "Abrar" not in text and "Ahmed" not in text
    assert context.model_input["people"] == ["m1"]
    assert all(t["person"] == "m1" for t in context.model_input["tasks"])


def test_a_task_whose_title_cannot_be_resolved_is_left_out_not_described():
    ghost = abrar(
        events=[event("resumed", 10, "task-ghost", None), *abrar().events],
        task_activity=abrar().task_activity,
    )
    context = build_report_context(snapshot(members=[ghost]))
    assert "task-ghost" not in {s.task_id for s in context.stories}
    assert None not in [t["task"] for t in context.model_input["tasks"]]


def test_an_unresolved_event_title_falls_back_to_the_tasks_own_activity_title():
    member = abrar(
        events=[event("resumed", 10, "task-evo", None)],
        task_activity=[task("task-evo", EVO, 600, current_status="working")],
    )
    context = build_report_context(snapshot(members=[member]))
    assert context.stories[0].title == EVO


# ── interpretation ───────────────────────────────────────────────────────────


def test_repetitive_timer_events_collapse_into_a_short_history():
    story = _story(build_report_context(snapshot()), EVO)
    assert story.steps == ["created", "worked", "completed", "reopened", "worked", "completed"]


def test_the_model_sees_no_raw_event_log_and_no_numbers():
    context = build_report_context(snapshot())
    text = str(context.model_input)
    for raw in ("resumed", "17280", "10800", "6480", "task-evo"):
        assert raw not in text, raw
    # "paused" may appear as a task's CURRENT STATUS, never as a step in its history
    for story in context.model_input["tasks"]:
        assert not {"resumed", "paused", "started"} & set(story["what_happened_in_order"])
    story = context.model_input["tasks"][0]
    assert story["timer_activity"] in {"once", "a few times", "many times"}
    assert story["share_of_this_persons_focus"] in {"most", "some", "little", "none"}


def test_timer_activity_is_a_qualitative_label():
    context = build_report_context(snapshot())
    assert _story(context, EVO).work_sessions == "a few times"  # resumed three times
    assert _story(context, BOOK).work_sessions == "once"


def test_share_of_focus_says_where_the_time_went():
    context = build_report_context(snapshot())
    assert _story(context, EVO).share_of_focus == "most"  # 10800 of 17280
    assert _story(context, BOOK).share_of_focus == "some"  # 6480 of 17280


def test_milestones_outrank_timer_activity_when_prioritising():
    busy_timer_only = task("task-timer", "Just the timer", 90000, current_status="working")
    member = abrar(
        focused_seconds=100000,
        events=[event("resumed", 5, "task-timer", "Just the timer"), event("completed", 6, "task-done", "Small win")],
        task_activity=[busy_timer_only, task("task-done", "Small win", 60, current_status="completed")],
    )
    titles = [s.title for s in build_report_context(snapshot(members=[member])).stories]
    assert titles == ["Small win", "Just the timer"]


def test_the_list_is_capped_and_says_when_work_was_left_out():
    tasks = [task(f"t{i}", f"Task number {i}", 60, current_status="working") for i in range(20)]
    events = [event("started", i, f"t{i}", f"Task number {i}") for i in range(20)]
    member = abrar(focused_seconds=1200, events=events, task_activity=tasks)
    context = build_report_context(snapshot(members=[member]))
    assert len(context.model_input["tasks"]) == 12
    assert context.model_input["more_tasks_not_listed"] is True


def test_time_recorded_on_a_task_with_no_events_in_the_window_still_counts_as_work():
    member = abrar(events=[], task_activity=[task("task-x", "Carried over", 1800, current_status="working")])
    story = build_report_context(snapshot(members=[member])).stories[0]
    assert story.steps == ["worked"]


# ── current state ────────────────────────────────────────────────────────────


def test_current_status_comes_from_the_snapshot_not_from_the_history():
    """Completed, reopened, then running again: the history says completed twice, the record says
    working -- the context reports working."""
    running = abrar(
        task_activity=[task("task-evo", EVO, 10800, current_status="working"), abrar().task_activity[1]],
    )
    story = _story(build_report_context(snapshot(members=[running])), EVO)
    assert "completed" in story.steps
    assert story.current_status == "working"
    assert [t for t in build_report_context(snapshot(members=[running])).model_input["tasks"] if t["task"] == EVO][0][
        "current_status_at_end"
    ] == "working"


def test_a_snapshot_from_before_current_status_falls_back_to_status_end():
    legacy = abrar(task_activity=[task("task-evo", EVO, 10800, status_end="completed")])
    assert _story(build_report_context(snapshot(members=[legacy])), EVO).current_status == "completed"


# ── people ───────────────────────────────────────────────────────────────────


def test_people_are_referenced_in_order_of_focused_time():
    context = build_report_context(shared_snapshot())
    assert context.model_input["people"] == ["m1", "m2"]
    assert {s.person_ref for s in context.stories} == {"m1", "m2"}


def test_a_blockers_people_get_references_and_no_names_reach_the_model():
    snap = shared_snapshot(blockers=[blocker()])
    context = build_report_context(snap)
    entry = context.model_input["blockers"][0]
    assert entry["reported_by"] == "m1"
    assert entry["asked_to_help"] == ["m3"]
    assert entry["resolved_by"] == "m3"
    # No display name is handed over. (The reason and note are the team's own verbatim words, which
    # is the one place a first name may legitimately appear.)
    text = str(context.model_input)
    assert "Araysh Khan" not in text and "Abrar" not in text


def test_a_person_is_written_by_first_name_unless_that_is_ambiguous():
    plain = build_report_context(shared_snapshot())
    assert render_paragraphs(["[[m1]] and [[m2]] worked."], plain) == "Abrar and Rachel worked."

    ambiguous = shared_snapshot()
    ambiguous.members.append(abrar(user_id="user-abrar-khan", display_name="Abrar Khan", events=[], task_activity=[]))
    context = build_report_context(ambiguous)
    assert render_paragraphs(["[[m1]] and [[m3]]."], context) == "Abrar Ahmed and Abrar Khan."


def test_an_email_display_name_is_shown_as_is_never_shortened():
    member = abrar(display_name="abrar.ahmed@example.com")
    context = build_report_context(snapshot(members=[member]))
    assert render_paragraphs(["[[m1]] finished."], context) == "abrar.ahmed@example.com finished."


def test_references_are_replaced_and_paragraphs_separated_by_a_blank_line():
    context = build_report_context(snapshot())
    text = render_paragraphs(["  [[m1]]   completed  it. ", "", "[[M1]] also rested."], context)
    assert text == "Abrar completed it.\n\nAbrar also rested."


def test_an_unknown_reference_is_left_visible_not_silently_dropped():
    context = build_report_context(snapshot())
    assert "[[m9]]" in render_paragraphs(["[[m9]] did it."], context)


# ── other activity ───────────────────────────────────────────────────────────


def test_goal_and_resource_events_reach_the_model_by_subject():
    member = abrar(
        events=[
            event("goal_created", 1, None, None, subject="Ship v1"),
            event("resource_uploaded", 2, None, None, subject="plan.pdf"),
            *abrar().events,
        ]
    )
    context = build_report_context(snapshot(members=[member]))
    assert context.model_input["goals"] == [{"person": "m1", "action": "created", "goal": "Ship v1"}]
    assert context.model_input["resources"] == [{"person": "m1", "action": "uploaded", "file": "plan.pdf"}]
    assert "ship v1" in context.quotable and "plan.pdf" in context.quotable


def test_a_personal_workspace_is_never_given_workspace_membership_changes():
    changes = WorkspaceChanges(members_joined=[MemberChangeEntry(user_id=RACHEL, display_name="Rachel Smith")])
    personal = build_report_context(snapshot(workspace_changes=changes))
    assert "workspace_changes" not in personal.model_input
    shared = build_report_context(shared_snapshot(workspace_changes=changes))
    assert shared.model_input["workspace_changes"]["members_who_joined"] == ["m2"]


# ── the deterministic fallback ───────────────────────────────────────────────


def test_personal_fallback_is_one_concise_sentence_from_the_real_facts():
    paragraphs = build_fallback_paragraphs(snapshot())
    assert paragraphs == [
        f'Abrar spent 4h 48m focused on 2 tasks during the reporting period, completing "{EVO}" '
        f'and continuing work on "{BOOK}".'
    ]


def test_fallback_uses_actual_task_titles_never_a_placeholder():
    text = " ".join(build_fallback_paragraphs(shared_snapshot()))
    assert EVO in text and BOOK in text and "Onboarding flow" in text
    for placeholder in ("a task", "the task", "some task", "Deleted task"):
        assert placeholder not in text


def test_personal_fallback_never_says_member_or_counts_people():
    text = " ".join(build_fallback_paragraphs(snapshot(blockers=[blocker(task_title=EVO)])))
    assert "member" not in text.lower() and "team" not in text.lower()


def test_shared_fallback_reads_as_a_summary_not_a_dump():
    paragraphs = build_fallback_paragraphs(shared_snapshot())
    assert paragraphs[0] == "The workspace logged 5h 48m of focused work during the reporting period."
    assert len(paragraphs) == 2
    assert "Abrar Ahmed" not in paragraphs[1]  # first names, like the AI narrative
    assert paragraphs[1].startswith("Abrar spent 4h 48m focused on 2 tasks")
    assert "Rachel spent 1h 0m focused on 1 task, continuing work on" in paragraphs[1]


def test_fallback_counts_a_task_as_completed_only_if_it_ended_completed():
    """Completed, reopened and running again: the report must not claim it completed it."""
    running = abrar(task_activity=[task("task-evo", EVO, 10800, current_status="working"), abrar().task_activity[1]])
    text = " ".join(build_fallback_paragraphs(snapshot(members=[running])))
    assert "completing" not in text
    assert f'continuing work on "{EVO}"' in text


def test_a_task_completed_before_the_window_is_not_claimed_as_completed_by_this_report():
    """It merely ended completed; nothing in the window completed it, so it is neither 'completing'
    nor 'continuing'."""
    member = abrar(
        focused_seconds=600,
        events=[event("progress_changed", 10, "task-evo", EVO)],
        task_activity=[task("task-evo", EVO, 600, current_status="completed", status_end="completed")],
    )
    text = build_fallback_paragraphs(snapshot(members=[member]))[0]
    assert text == "Abrar spent 0h 10m focused on 1 task during the reporting period."


def test_fallback_mentions_blockers_and_membership_changes_in_a_closing_paragraph():
    changes = WorkspaceChanges(
        members_joined=[MemberChangeEntry(user_id="user-new", display_name="Newcomer")],
        invitations=[
            InvitationActivityEntry(
                invited_email="a@example.com", invited_by_user_id=ABRAR, invited_by_name="Abrar Ahmed", status="pending"
            )
        ],
    )
    paragraphs = build_fallback_paragraphs(shared_snapshot(blockers=[blocker()], workspace_changes=changes))
    assert 'Abrar reported "Student API" as blocked, and the blocker was resolved.' in paragraphs[-1]
    assert "1 member joined" in paragraphs[-1] and "1 invitation sent or updated" in paragraphs[-1]


def test_fallback_with_time_but_no_task_rows_still_reads_naturally():
    member = abrar(task_activity=[], events=[])
    text = build_fallback_paragraphs(snapshot(members=[member]))[0]
    assert text == "Abrar logged 4h 48m of focused time during the reporting period."


def test_format_hm_matches_the_apps_own_formatting():
    assert format_hm(17280) == "4h 48m"
    assert format_hm(0) == "0h 0m"
