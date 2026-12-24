"""
Snapshot builders shared by the Daily Report tests.

The default scenario is the one the redesign was written around (project_document/ai-report-update.md):
Abrar Ahmed spends the reporting period on "Working on OnTask Evolution" -- resuming it several times,
completing it, reopening it and completing it again -- and on "Finishing Chapters of 2nd Book", which he
resumes and pauses. 4h 48m focused in total, over 2 tasks.
"""

from typing import Any, Dict, List, Optional

from src.app.schemas.summary import (
    BlockerEntry,
    BlockerMemberEntry,
    DailyUpdateEntry,
    DailyUpdateItemEntry,
    DailyUpdateMentionEntry,
    MemberEntry,
    MemberEventEntry,
    StructuredSnapshot,
    TaskActivityEntry,
    TaskStatus,
    WorkspaceChanges,
)

EVO = "Working on OnTask Evolution"
BOOK = "Finishing Chapters of 2nd Book"
ABRAR = "user-abrar"
RACHEL = "user-rachel"
USAGE = {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}


def event(
    type: str,
    minute: int,
    task_id: Optional[str] = "task-evo",
    title: Optional[str] = EVO,
    *,
    user: str = ABRAR,
    name: str = "Abrar Ahmed",
    subject: Optional[str] = None,
    parent_title: Optional[str] = None,
    **metadata: Any,
) -> MemberEventEntry:
    return MemberEventEntry(
        type=type,
        timestamp=f"2026-09-18T{12 + minute // 60:02d}:{minute % 60:02d}:00Z",
        task_id=task_id,
        task_title=title,
        parent_title=parent_title,
        subject=subject,
        actor_user_id=user,
        actor_name=name,
        metadata=metadata,
    )


def task(
    task_id: str,
    title: str,
    seconds: int,
    *,
    current_status: Optional[str] = None,
    status_end: TaskStatus = TaskStatus.in_progress,
    **kwargs: Any,
) -> TaskActivityEntry:
    return TaskActivityEntry(
        task_id=task_id,
        title=title,
        focused_seconds=seconds,
        status_end=status_end,
        current_status=current_status,
        **kwargs,
    )


def evolution_events() -> List[MemberEventEntry]:
    """created, resumed x3 (with a pause between), completed, reopened, completed -- plus the book."""
    return [
        event("created", 0),
        event("resumed", 5),
        event("paused", 15),
        event("resumed", 25),
        event("completed", 60),
        event("reopened", 90),
        event("resumed", 100),
        event("completed", 140),
        event("resumed", 150, "task-book", BOOK),
        event("paused", 170, "task-book", BOOK),
    ]


def abrar(**overrides: Any) -> MemberEntry:
    fields: Dict[str, Any] = dict(
        user_id=ABRAR,
        display_name="Abrar Ahmed",
        focused_seconds=17280,  # 4h 48m
        events=evolution_events(),
        task_activity=[
            task("task-evo", EVO, 10800, current_status="completed", status_end=TaskStatus.completed),
            task("task-book", BOOK, 6480, current_status="paused"),
        ],
    )
    fields.update(overrides)
    return MemberEntry(**fields)


def rachel(**overrides: Any) -> MemberEntry:
    fields: Dict[str, Any] = dict(
        user_id=RACHEL,
        display_name="Rachel Smith",
        focused_seconds=3600,
        events=[
            event("started", 30, "task-onboarding", "Onboarding flow", user=RACHEL, name="Rachel Smith"),
        ],
        task_activity=[task("task-onboarding", "Onboarding flow", 3600, current_status="working")],
    )
    fields.update(overrides)
    return MemberEntry(**fields)


def snapshot(
    workspace_type: str = "personal",
    members: Optional[List[MemberEntry]] = None,
    **overrides: Any,
) -> StructuredSnapshot:
    members = [abrar()] if members is None else members
    fields: Dict[str, Any] = dict(
        workspace_id="ws-1",
        workspace_name="Personal Workspace" if workspace_type == "personal" else "Design Team",
        workspace_type=workspace_type,
        report_start="2026-09-18T12:00:00+00:00",
        report_end="2026-09-19T12:00:00+00:00",
        timezone="UTC",
        total_focused_seconds=sum(m.focused_seconds for m in members),
        metrics={"tasks_worked_on": 2, "tasks_completed": 1},
        members=members,
    )
    fields.update(overrides)
    return StructuredSnapshot(**fields)


def shared_snapshot(**overrides: Any) -> StructuredSnapshot:
    return snapshot("shared", [abrar(), rachel()], **overrides)


def blocker(**overrides: Any) -> BlockerEntry:
    fields: Dict[str, Any] = dict(
        blocker_id="b-1",
        task_id="task-1",
        task_title="Student API",
        reason="Waiting for API credentials from Araysh.",
        blocked_by_user_id=ABRAR,
        blocked_by_name="Abrar Ahmed",
        blocked_at="2026-09-18T13:00:00Z",
        mentioned=[BlockerMemberEntry(user_id="user-araysh", display_name="Araysh Khan")],
        resolved_at="2026-09-18T15:00:00Z",
        resolved_by_user_id="user-araysh",
        resolved_by_name="Araysh Khan",
        resolution_note="API credentials have been provided.",
        still_blocked_at_report_end=False,
        blocked_seconds=7200,
    )
    fields.update(overrides)
    return BlockerEntry(**fields)


def no_changes() -> WorkspaceChanges:
    return WorkspaceChanges()


def update_item(type: str, content: str, *, mentioned=None, **task: Any) -> DailyUpdateItemEntry:
    """One Daily Update item. `task` takes task_id / task_title / parent_title / goal_name / task_status."""
    return DailyUpdateItemEntry(
        type=type,
        content=content,
        mentioned=[DailyUpdateMentionEntry(user_id=u, display_name=n) for u, n in (mentioned or [])],
        **task,
    )


def daily_update(
    user_id: str = ABRAR, display_name: str = "Abrar Ahmed", items: Optional[List[DailyUpdateItemEntry]] = None
) -> DailyUpdateEntry:
    return DailyUpdateEntry(
        user_id=user_id,
        display_name=display_name,
        report_date="2026-09-19",
        submitted_at="2026-09-19T09:42:00Z",
        items=items or [],
    )
