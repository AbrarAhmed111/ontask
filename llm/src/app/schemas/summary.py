"""
Pydantic Schemas for the automatic Daily Report feature (Phase 11 -- replaces
Phase 10's on-demand "Yesterday's Work" summary).

`StructuredSnapshot` is the contract with the caller (the OnTask Next.js backend):
it is the already-computed, ground-truth dataset for one workspace's rolling
24-hour reporting window (report_start -> report_end, NOT a calendar day),
aggregated from `task_events` / `task_time_entries` / `workspace_invitations` /
`workspace_members` there (see
supabase/migrations/0018_automatic_daily_reports.sql). This service never
touches a database and never invents facts -- it only narrates the snapshot
it is handed (per project_document/update-ai.md's "Source of Truth Rules").

This is intentionally more than a time/status report: `members[].events` is
the window's actual activity log (created/assigned/started/completed/...),
and `workspace_changes` covers invitations and membership changes. The
frontend renders that structured data directly (task titles, bullet lists,
hierarchy) -- the model's only job is the prose layered on top
(`SummaryNarrative`).
"""

from datetime import datetime
from enum import Enum
from typing import Any, Dict, List, Literal, Optional, Set

from pydantic import BaseModel, Field

from src.app.schemas.common import ProviderStatusEventSchema, UsageInfo


class TaskStatus(str, Enum):
    completed = "completed"
    in_progress = "in_progress"
    skipped = "skipped"


class MemberEventEntry(BaseModel):
    """
    One raw, factual thing a member did within the reporting window (task_events row, or a
    synthesized 'invitation_sent' entry under the inviter -- see the SQL
    aggregator). `type` is one of task_events.event_type's values, or
    'invitation_sent'. `metadata` carries whatever extra fields that type
    needs (from/to for assignment or progress changes, invited_email/status
    for invitations, ...) -- forwarded as-is from the database, never
    reinterpreted here.
    """

    type: str
    timestamp: datetime
    task_id: Optional[str] = None
    task_title: Optional[str] = Field(
        default=None,
        description="The title of the task this event happened to, resolved by the SQL aggregator "
        "(event metadata, else the task record, else its `deleted` event). None only when the event "
        "has no task, or the task genuinely cannot be resolved -- never a placeholder.",
    )
    parent_title: Optional[str] = Field(
        default=None, description="Set when task_title is a subtask; None for a standalone/parent task"
    )
    subject: Optional[str] = Field(
        default=None,
        description="What a task-less event is about: the goal's name for goal_* events, the file "
        "name for resource_* events, the invited address for invitation_sent.",
    )
    actor_user_id: Optional[str] = None
    actor_name: Optional[str] = None
    metadata: Dict[str, Any] = Field(default_factory=dict)


class TaskActivityEntry(BaseModel):
    """A single task (or subtask) a member worked on, within one reporting window's snapshot."""

    task_id: str
    title: str
    parent_task_id: Optional[str] = None
    parent_title: Optional[str] = Field(
        default=None, description="Set when this entry is a subtask; None for a standalone/parent task"
    )
    goal_id: Optional[str] = Field(
        default=None,
        description="The workspace Goal this task belongs to, if any -- never inferred, only ever the real "
        "goals.name at report time (see supabase/migrations/0027_daily_report_goal_awareness.sql)",
    )
    goal_name: Optional[str] = None
    focused_seconds: int = Field(ge=0)
    progress_start: Optional[int] = Field(
        default=None, ge=0, le=100, description="Only set if a progress_changed event occurred within the reporting window"
    )
    progress_end: Optional[int] = Field(default=None, ge=0, le=100)
    status_end: TaskStatus
    current_status: Optional[str] = Field(
        default=None,
        description="The task's state AT report_end (queued/working/paused/blocked/completed/skipped/"
        "deleted), from the authoritative task record -- never inferred from the events. Absent on "
        "snapshots produced before migration 0042.",
    )


class MemberEntry(BaseModel):
    """One workspace member's activity within the reporting window."""

    user_id: str
    display_name: str
    focused_seconds: int = Field(ge=0)
    events: List[MemberEventEntry] = Field(default_factory=list)
    task_activity: List[TaskActivityEntry] = Field(default_factory=list)


class InvitationActivityEntry(BaseModel):
    """An invitation sent and/or responded to within the reporting window.
    `rejection_reason` is deliberately never included: OnTask restricts it to
    the workspace owner's view, but this summary is visible to every member."""

    invited_email: str
    invited_by_user_id: str
    invited_by_name: str
    status: str
    responded_at: Optional[datetime] = None


class MemberChangeEntry(BaseModel):
    user_id: str
    display_name: str


class WorkspaceChanges(BaseModel):
    """Workspace-level (not task-level) activity within the reporting window."""

    invitations: List[InvitationActivityEntry] = Field(default_factory=list)
    members_joined: List[MemberChangeEntry] = Field(default_factory=list)
    members_removed: List[MemberChangeEntry] = Field(default_factory=list)
    tasks_created: int = Field(default=0, ge=0)
    tasks_completed: int = Field(default=0, ge=0)
    tasks_skipped: int = Field(default=0, ge=0)
    tasks_deleted: int = Field(default=0, ge=0)

    @property
    def has_any(self) -> bool:
        return bool(
            self.invitations
            or self.members_joined
            or self.members_removed
            or self.tasks_created
            or self.tasks_completed
            or self.tasks_skipped
            or self.tasks_deleted
        )


class BlockerMemberEntry(BaseModel):
    user_id: str
    display_name: str


class BlockerEntry(BaseModel):
    """
    One task blocker that overlapped the reporting window -- someone reported that a task could not
    move forward, optionally asking named members to help. Computed by the SQL aggregator straight
    from the blocker tables (supabase/migrations/0041_task_blockers.sql); every field, `reason` and
    `resolution_note` included, is the workspace members' own recorded words and facts, never
    reinterpreted here.

    `resolved_*` are only set when the blocker was resolved INSIDE the window. One resolved later is
    reported as `still_blocked_at_report_end`, so a report regenerated after the fact can't leak a
    future resolution into the window it covers. `blocked_seconds` is time blocked within the window
    only -- like every other duration, the application renders it and the narrative never states it.
    """

    blocker_id: str
    task_id: str
    task_title: str
    parent_title: Optional[str] = Field(
        default=None, description="Set when task_title is a subtask; None for a standalone/parent task"
    )
    goal_id: Optional[str] = None
    goal_name: Optional[str] = None
    reason: str
    blocked_by_user_id: str
    blocked_by_name: str
    blocked_at: datetime
    mentioned: List[BlockerMemberEntry] = Field(default_factory=list)
    resolved_at: Optional[datetime] = None
    resolved_by_user_id: Optional[str] = None
    resolved_by_name: Optional[str] = None
    resolution_note: Optional[str] = None
    still_blocked_at_report_end: bool = False
    blocked_seconds: int = Field(default=0, ge=0)


class DailyUpdateMentionEntry(BaseModel):
    user_id: str
    display_name: str


class DailyUpdateItemEntry(BaseModel):
    """
    One item of a member's Daily Update -- something they EXPLICITLY reported under "What is done?",
    "Any blocker?" or "What's next?". It is the member's own claim or intent, never a recorded fact:
    `content` is what they wrote; the task fields are resolved by the SQL aggregator from the
    referenced task (supabase/migrations/0049_daily_updates.sql) and are absent when the item has no
    task reference or that task no longer exists. `task_status` is the task's authoritative state
    when the snapshot was produced. Mentions are workspace members that were still members.
    """

    type: str = Field(description="done | blocker | next")
    content: str = ""
    task_id: Optional[str] = None
    task_title: Optional[str] = None
    parent_title: Optional[str] = None
    goal_name: Optional[str] = None
    task_status: Optional[str] = None
    mentioned: List[DailyUpdateMentionEntry] = Field(default_factory=list)


class DailyUpdateEntry(BaseModel):
    """
    A member's Daily Update, first submitted inside the reporting window. Member-authored context for
    the narrative: it can make the report more specific, but it never overrides the recorded activity
    and never proves that a task changed state.
    """

    user_id: str
    display_name: str
    report_date: Optional[str] = None
    submitted_at: Optional[datetime] = None
    edited_at: Optional[datetime] = None
    items: List[DailyUpdateItemEntry] = Field(default_factory=list)


class SnapshotMetrics(BaseModel):
    """Authoritative counts computed by the SQL aggregator (migration 0042) -- the application
    renders these; the narrative never states them."""

    tasks_worked_on: int = Field(default=0, ge=0)
    tasks_completed: int = Field(
        default=0,
        ge=0,
        description="Distinct tasks completed in the window that are STILL completed at report_end "
        "-- a task completed, reopened and running again is not one.",
    )


class StructuredSnapshot(BaseModel):
    """
    The full ground-truth dataset for one `(workspace_id, report_end)` pair --
    this is what `workspace_daily_summaries.structured_snapshot` stores per 10.2.4.
    Every fact shown to the user must be traceable to this object.

    `report_start`/`report_end` are the exact rolling-24h window boundaries
    (report_start == report_end - 24h) -- NOT a calendar day. The caller
    (OnTask's Next.js backend) has already resolved these to absolute instants
    before calling this service; this service never computes or reinterprets
    them, it only narrates what happened inside that window.
    """

    workspace_id: str
    workspace_name: str
    # A personal workspace is one person's own work, not a team of one -- the narrative is
    # written for that reader. Absent (so `shared`) on snapshots produced before migration 0042.
    workspace_type: Literal["personal", "shared"] = "shared"
    report_start: datetime
    report_end: datetime
    timezone: str
    total_focused_seconds: int = Field(ge=0)
    metrics: Optional[SnapshotMetrics] = None
    members: List[MemberEntry] = Field(default_factory=list)
    workspace_changes: WorkspaceChanges = Field(default_factory=WorkspaceChanges)
    # Absent (so empty) in snapshots produced before task blockers existed.
    blockers: List[BlockerEntry] = Field(default_factory=list)
    # What members explicitly reported (migration 0049). Absent (so empty) when nobody submitted a
    # Daily Update in the window, and on every snapshot from before it existed. Deliberately NOT part
    # of `has_activity`: a report is about what happened, and a claim alone is not an event.
    daily_updates: List[DailyUpdateEntry] = Field(default_factory=list)

    @property
    def has_activity(self) -> bool:
        """True if there is ANYTHING worth narrating -- not just recorded time.
        A window with only a sent invitation (no timer use at all) still deserves a
        real report, not the "no activity recorded" short-circuit."""
        return (
            self.total_focused_seconds > 0
            or any(m.events or m.task_activity for m in self.members)
            or self.workspace_changes.has_any
            or bool(self.blockers)
        )

    @property
    def known_member_ids(self) -> Set[str]:
        return {m.user_id for m in self.members}

    @property
    def known_task_ids(self) -> Set[str]:
        ids: Set[str] = set()
        for m in self.members:
            ids.update(t.task_id for t in m.task_activity)
            ids.update(e.task_id for e in m.events if e.task_id)
        ids.update(b.task_id for b in self.blockers)
        return ids


class SummaryGenerateRequest(BaseModel):
    """Request body for POST /api/summary/generate."""

    snapshot: StructuredSnapshot


class DailyReportDraft(BaseModel):
    """
    What the model is asked for: the report as a few short paragraphs of prose, nothing else.
    People are written as their `[[mN]]` reference from the prompt (the service substitutes their
    name afterwards); tasks are written by exact title in double quotes.
    """

    paragraphs: List[str] = Field(
        ...,
        description=(
            "The Daily Report as natural prose paragraphs: ONE short paragraph for a personal "
            "workspace, one to three short paragraphs for a shared one. No bullet points, no "
            "headings, no line breaks inside a paragraph. Never states a duration, count or "
            "percentage. Names every person only by their [[mN]] reference, and every task only by "
            "its exact title in double quotes."
        ),
    )


class MemberNarrative(BaseModel):
    """AI-authored narrative paragraph attached to one already-known member,
    grounded only in that member's `events`/`task_activity` from the input snapshot."""

    user_id: str = Field(..., description="Must match a member's user_id from the input snapshot")
    note: str = Field(
        ...,
        description=(
            "A few sentences narrating this member's activity during the reporting window: what they created, worked on, "
            "completed, were assigned, assigned to others, and any invitations they sent -- "
            "in a sensible chronological order when the sequence matters. Neutral, factual tone. "
            "Never states a duration, count, or percentage -- the app renders those directly; task/parent "
            "titles and invited emails are named exactly and wrapped in double quotes."
        ),
    )


class SummaryNarrative(BaseModel):
    """
    The stored/returned narrative: prose layered on top of the structured snapshot. It never
    carries new facts (times, names, statuses, counts) -- those always come from
    StructuredSnapshot, which the caller renders independently.

    Since migration 0042 the Daily Report is one flowing narrative: `overall_summary` holds ALL of
    it (paragraphs separated by a blank line), and `members`, `workspace_changes_summary` and
    `highlights` are empty. They stay on the schema only so a report stored before then -- which
    filled them -- still validates and renders. The model itself is asked for `DailyReportDraft`.

    Deliberately NOT included here: completed_work[]/in_progress[]/skipped_work[]
    groupings -- those are 100% mechanically derivable from
    members[].task_activity[].status_end, so they're computed by the caller
    directly from the snapshot rather than risking the model re-deriving (and
    possibly miscounting) them.
    """

    overall_summary: str = Field(
        ...,
        description=(
            "2-4 sentence neutral overview of the workspace's activity during the reporting window. "
            "Never restates a duration, count, or percentage -- only the reporting window's own "
            "calendar day/month/year may appear as digits."
        ),
    )
    members: List[MemberNarrative] = Field(default_factory=list)
    workspace_changes_summary: str = Field(
        default="",
        description=(
            "1-2 neutral sentences on workspace-level changes (invitations sent/answered, members "
            "joining/leaving) if any occurred within the reporting window, WITHOUT restating the counts "
            "themselves (the UI lists them); empty string if workspace_changes was empty"
        ),
    )
    highlights: List[str] = Field(
        default_factory=list,
        description=(
            "Short factual bullet highlights (e.g. notable completions); no opinions, no numbers"
        ),
    )


class GenerationMetadata(BaseModel):
    """Traceability info for one generated summary (Phase 10.4: 'store model +
    generation_metadata per summary')."""

    provider: str
    model: str
    generated_at: datetime
    usage: UsageInfo = Field(default_factory=UsageInfo)
    status_events: List[ProviderStatusEventSchema] = Field(default_factory=list)
    used_fallback_template: bool = Field(
        default=False,
        description="True when the AI narrative failed validation twice (or the gateway "
        "was fully exhausted) and a deterministic, non-AI narrative was returned instead",
    )
    validation_warnings: List[str] = Field(default_factory=list)


class SummaryGenerateResponse(BaseModel):
    """Response body for POST /api/summary/generate."""

    snapshot: StructuredSnapshot
    narrative: SummaryNarrative
    meta: GenerationMetadata
