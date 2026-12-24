"""
Schemas for OnTask's playful AI commentary:

- Member insights (the Reports page): a handful of one-liners about how each
  member's period went -- "[[m1]] is on a roll this week!", "[[m2]] is juggling
  a lot at once, give them a hand?" -- written from aggregates the caller has
  already computed.
- Live comments (the Workspace page): one short line per moment as it happens
  -- "[[m1]] just wrapped up \"Fix login\" and is already eyeing the next one".

Same rules as the Daily Report: people reach the model only as opaque
references ([[m1]]), never names; the service swaps names in afterwards, and
an unknown reference, a gendered pronoun or a number fails validation. Facts
come from the caller; the model only adds tone.
"""

from typing import List, Literal, Optional

from pydantic import BaseModel, Field

from src.app.schemas.common import ProviderStatusEventSchema, UsageInfo


# ── member insights ─────────────────────────────────────────────────────────

WorkloadLevel = Literal["none", "light", "steady", "heavy", "very_heavy"]
Trend = Literal["new", "up", "flat", "down"]


class MemberStats(BaseModel):
    """One member's period, already reduced to labels (the model states no numbers)."""

    user_id: str
    display_name: str
    # Qualitative bands computed by the caller from exact figures.
    focus_level: WorkloadLevel = "none"
    completed_level: WorkloadLevel = "none"
    # How many different tasks were touched, as a band: juggling many at once
    # is "heavy"/"very_heavy".
    parallel_level: WorkloadLevel = "none"
    trend: Trend = "flat"
    # The member with the most focused time / completions in the period.
    top_focus: bool = False
    top_completions: bool = False
    # Titles of tasks completed in the period (quoted verbatim, at most a few).
    completed_titles: List[str] = Field(default_factory=list)
    # On a break or working right now (optional colour).
    currently: Optional[Literal["working", "break", "off"]] = None


class InsightsRequest(BaseModel):
    workspace_name: str
    # "today", "this week", "this month", "these dates"...
    period_label: str
    members: List[MemberStats]
    # At most this many insights back.
    max_insights: int = Field(default=6, ge=1, le=12)


InsightKind = Literal["praise", "workload", "fun", "team"]


class InsightDraftItem(BaseModel):
    ref: Optional[str] = Field(
        default=None,
        description="The member this line is about, as the opaque reference (m1, m2...). "
        "None for a line about the whole team.",
    )
    kind: InsightKind
    text: str = Field(description="One short sentence. People only as [[mN]].")


class InsightsDraft(BaseModel):
    """What the model must return."""

    insights: List[InsightDraftItem]


class Insight(BaseModel):
    user_id: Optional[str] = None
    kind: InsightKind
    text: str


class InsightsResponse(BaseModel):
    insights: List[Insight]
    source: Literal["ai", "rules"]
    provider: str = "none"
    model: str = "rule_based"
    usage: UsageInfo = Field(default_factory=UsageInfo)
    status_events: List[ProviderStatusEventSchema] = Field(default_factory=list)
    validation_warnings: List[str] = Field(default_factory=list)


# ── live comments ───────────────────────────────────────────────────────────

Moment = Literal[
    "completed",       # finished a task
    "started",         # started a task's timer
    "resumed",         # resumed a paused task
    "paused",          # paused a task
    "clock_in",        # started their work session
    "break",           # went on a break
    "back",            # came back from a break
    "clock_out",       # ended their work session for the day
    "goal_completed",  # a goal they were part of was completed
    "pr_merged",       # a Development Task's Pull Request was merged
]


class LiveMoment(BaseModel):
    key: str = Field(description="Caller's id for the moment, echoed back.")
    user_id: str
    display_name: str
    moment: Moment
    task_title: Optional[str] = None
    # Colour the caller can add, all qualitative.
    on_a_roll: bool = False          # several completions today
    busy_day: bool = False           # lots of focused time today
    long_break: bool = False         # this break has gone on a while
    local_time_of_day: Optional[Literal["morning", "afternoon", "evening", "night"]] = None


class LiveCommentsRequest(BaseModel):
    workspace_name: str
    moments: List[LiveMoment] = Field(min_length=1, max_length=10)


class LiveCommentDraftItem(BaseModel):
    key: str
    text: str


class LiveCommentsDraft(BaseModel):
    comments: List[LiveCommentDraftItem]


class LiveComment(BaseModel):
    key: str
    text: str
    source: Literal["ai", "rules"]


class LiveCommentsResponse(BaseModel):
    comments: List[LiveComment]
    provider: str = "none"
    model: str = "rule_based"
    validation_warnings: List[str] = Field(default_factory=list)
