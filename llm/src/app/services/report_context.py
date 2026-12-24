"""
The deterministic half of the Daily Report narrative: everything that is decided WITHOUT the model.

The model is only ever handed a `ReportContext.model_input` -- a compact, already-interpreted view of
the snapshot -- and everything it says is rendered/checked against the same context afterwards.
This module never calls a model and never touches a database.

What it settles, so the model cannot get it wrong:

- Identity. Every task the model may mention arrives with its exact title (the SQL aggregator
  resolved it -- see supabase/migrations/0042); a task whose title could not be resolved is left out
  entirely rather than described. People are handed over as opaque references (`m1`, `m2`, ...),
  never as names: the model writes `[[m1]]` and `render_paragraphs` substitutes the real display
  name afterwards. It therefore cannot misspell, shorten, swap or invent a member, and a reference
  that is not in the context is a validation failure (see summary_service._validate_draft).
- Interpretation. A task's raw event log ("resumed, paused, resumed, completed, reopened, resumed,
  completed") is collapsed into the few steps that matter ("worked, completed, reopened, worked,
  completed") with a qualitative amount of timer activity. The model gets no counts and no
  durations at all -- only words like "most" or "a few times" -- so it has nothing numeric to
  restate and nothing it could miscalculate.
- Current state. `current_status` is the task's state at report_end from the authoritative task
  record. History (what happened in the window) and state (what it is now) are separate fields.
- Prioritisation. Milestones (created, completed, reopened, blocked, ...) come first; timer
  transitions are only ever a footnote on a task.

- Reported versus recorded. Members' Daily Updates (what they said they did, are blocked on, or will
  do next) reach the model in their own section, `daily_updates`, apart from `tasks`/`blockers`
  (which are recorded facts). Every referenced task arrives with its exact title and its
  authoritative state, plus whether the records show that person (or anyone) working on it, so a
  claim can be weighed against the records instead of being repeated as if it were one. A Daily
  Update alone never makes a report "have activity" (see StructuredSnapshot.has_activity).

`build_fallback_paragraphs` is the same idea taken to its end: a short, readable, fully
deterministic report for when the model is unavailable or its output fails validation.
"""

import re
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Set, Tuple

from src.app.schemas.summary import (
    DailyUpdateItemEntry,
    MemberEntry,
    StructuredSnapshot,
    TaskActivityEntry,
)

# How many task stories the model is shown. The report summarises the work, it does not list it.
MAX_STORIES = 12
MAX_SIDE_ITEMS = 8
# Daily Updates the model is shown: people, and items per section for each. Like the task stories,
# the report summarises what was reported, it does not transcribe it.
MAX_UPDATE_PEOPLE = 12
MAX_UPDATE_ITEMS_PER_SECTION = 6
# Members named in a shared workspace's deterministic fallback before the rest are folded into
# "N other members".
MAX_FALLBACK_MEMBERS = 6
# Titles named per clause in the deterministic fallback.
MAX_FALLBACK_TITLES = 3

REF_RE = re.compile(r"\[\[\s*([A-Za-z0-9_-]+)\s*\]\]")
# A double-quoted span, straight or curly -- how the narrative names a task, goal, file or quotes a
# blocker's own words.
QUOTED_RE = re.compile(r'["“]([^"”\n]{2,160})["”]')

_STEP_BY_EVENT = {
    "created": "created",
    "goal_task_created": "created",
    "goal_subtask_created": "created",
    "started": "worked",
    "resumed": "worked",
    "paused": "worked",
    "completed": "completed",
    "skipped": "skipped",
    "reopened": "reopened",
    "progress_changed": "progress_updated",
    "task_blocker_added": "blocked",
    "task_blocker_resolved": "unblocked",
    "assigned": "assigned",
    "reassigned": "assigned",
    "unassigned": "unassigned",
    "note_added": "note_added",
    "deleted": "deleted",
}
_TIMER_STARTS = {"started", "resumed"}
# Steps that are a meaningful event in a task's life, as opposed to the timer running.
_MILESTONES = {
    "created",
    "completed",
    "reopened",
    "skipped",
    "blocked",
    "unblocked",
    "progress_updated",
    "assigned",
    "unassigned",
    "note_added",
    "deleted",
}
# The three Daily Update sections, in the order they are asked, and how they are named to the model.
_UPDATE_SECTIONS = (
    ("done", "said_they_did"),
    ("blocker", "said_they_are_blocked_on"),
    ("next", "said_they_will_do_next"),
)
_GOAL_ACTIONS = {
    "goal_created": "created",
    "goal_updated": "updated",
    "goal_completed": "completed",
    "goal_archived": "archived",
}
_RESOURCE_ACTIONS = {
    "resource_uploaded": "uploaded",
    "resource_updated": "updated",
    "resource_deleted": "deleted",
}


def normalize_quoted(value: str) -> str:
    """How a quoted string and a known one are compared: case-insensitive, ignoring surrounding
    whitespace and trailing sentence punctuation. Applied to BOTH sides -- a blocker reason such
    as "Waiting for API credentials." ends in a full stop that a model quoting it inside a
    sentence may or may not carry over, and must match either way."""
    return value.strip().rstrip(".,!?;:").lower()


def format_hm(seconds: int) -> str:
    hours, remainder = divmod(int(seconds), 3600)
    return f"{hours}h {remainder // 60}m"


# ── people ───────────────────────────────────────────────────────────────────


class People:
    """Every person the report can mention, by opaque reference. Built from the snapshot's members
    first (so `m1` is the person with the most focused time), then anyone else it names -- a
    blocker's author, the members asked to help, an inviter, someone who joined or left."""

    def __init__(self) -> None:
        self._ref_by_user: Dict[str, str] = {}
        self._name_by_ref: Dict[str, str] = {}
        self._first_name_counts: Dict[str, int] = {}

    def add(self, user_id: Optional[str], display_name: Optional[str]) -> Optional[str]:
        if not user_id:
            return None
        existing = self._ref_by_user.get(user_id)
        if existing:
            return existing
        name = (display_name or "").strip()
        if not name:
            return None
        ref = f"m{len(self._ref_by_user) + 1}"
        self._ref_by_user[user_id] = ref
        self._name_by_ref[ref] = name
        first = self._first_name(name)
        self._first_name_counts[first.lower()] = self._first_name_counts.get(first.lower(), 0) + 1
        return ref

    def ref(self, user_id: Optional[str]) -> Optional[str]:
        return self._ref_by_user.get(user_id) if user_id else None

    def knows(self, ref: str) -> bool:
        return ref.lower() in self._name_by_ref

    @property
    def refs(self) -> List[str]:
        return list(self._name_by_ref)

    @staticmethod
    def _first_name(name: str) -> str:
        # An email address is shown exactly as it is -- nothing is derived from it.
        if "@" in name:
            return name
        return name.split()[0] if name.split() else name

    def display(self, ref: str) -> str:
        """How the report writes this person: the first name of their display name when that is
        unambiguous among the people mentioned, otherwise the full display name."""
        name = self._name_by_ref[ref.lower()]
        first = self._first_name(name)
        if "@" in name or self._first_name_counts.get(first.lower(), 0) > 1:
            return name
        return first

    def display_for_user(self, user_id: str, fallback: str) -> str:
        ref = self.ref(user_id)
        return self.display(ref) if ref else fallback


def _collect_people(snapshot: StructuredSnapshot) -> People:
    people = People()
    for member in snapshot.members:
        people.add(member.user_id, member.display_name)
    for blocker in snapshot.blockers:
        people.add(blocker.blocked_by_user_id, blocker.blocked_by_name)
        for mentioned in blocker.mentioned:
            people.add(mentioned.user_id, mentioned.display_name)
        people.add(blocker.resolved_by_user_id, blocker.resolved_by_name)
    for update in snapshot.daily_updates:
        people.add(update.user_id, update.display_name)
        for item in update.items:
            for mentioned in item.mentioned:
                people.add(mentioned.user_id, mentioned.display_name)
    changes = snapshot.workspace_changes
    for invitation in changes.invitations:
        people.add(invitation.invited_by_user_id, invitation.invited_by_name)
    for joined in changes.members_joined:
        people.add(joined.user_id, joined.display_name)
    for removed in changes.members_removed:
        people.add(removed.user_id, removed.display_name)
    return people


# ── task stories ─────────────────────────────────────────────────────────────


@dataclass
class TaskStory:
    person_ref: str
    task_id: str
    title: str
    parent_title: Optional[str]
    goal_name: Optional[str]
    steps: List[str]
    work_sessions: str
    share_of_focus: str
    current_status: Optional[str]
    assigned_to: List[str] = field(default_factory=list)
    # Ordering only -- never shown to the model.
    focused_seconds: int = 0

    @property
    def milestone_count(self) -> int:
        return len(set(self.steps) & _MILESTONES)

    def to_model(self) -> Dict[str, Any]:
        story: Dict[str, Any] = {
            "person": self.person_ref,
            "task": self.title,
            "what_happened_in_order": self.steps,
            "timer_activity": self.work_sessions,
            "share_of_this_persons_focus": self.share_of_focus,
            "current_status_at_end": self.current_status or "unknown",
        }
        if self.parent_title:
            story["subtask_of"] = self.parent_title
        if self.goal_name:
            story["goal"] = self.goal_name
        if self.assigned_to:
            story["assigned_to"] = self.assigned_to
        return story


def _work_sessions_label(count: int) -> str:
    if count <= 0:
        return "none"
    if count == 1:
        return "once"
    if count <= 3:
        return "a few times"
    return "many times"


def _share_label(task_seconds: int, member_seconds: int) -> str:
    if task_seconds <= 0 or member_seconds <= 0:
        return "none"
    share = task_seconds / member_seconds
    if share >= 0.5:
        return "most"
    if share >= 0.2:
        return "some"
    return "little"


def _final_status(task: TaskActivityEntry) -> str:
    """The task's state at report_end. `current_status` when the snapshot has it, otherwise the
    older three-value `status_end` (pre-0042 snapshots)."""
    if task.current_status:
        return task.current_status
    return {"completed": "completed", "skipped": "skipped"}.get(task.status_end.value, "in_progress")


def _member_stories(
    member: MemberEntry, people: People
) -> Tuple[List[TaskStory], Set[str]]:
    person_ref = people.ref(member.user_id)
    if not person_ref:
        return [], set()

    activity_by_task: Dict[str, TaskActivityEntry] = {t.task_id: t for t in member.task_activity}
    events_by_task: Dict[str, List[Any]] = {}
    for event in sorted(member.events, key=lambda e: e.timestamp):
        if event.task_id:
            events_by_task.setdefault(event.task_id, []).append(event)

    stories: List[TaskStory] = []
    seen: Set[str] = set()

    for task_id, events in events_by_task.items():
        activity = activity_by_task.get(task_id)
        title = next((e.task_title for e in reversed(events) if e.task_title), None) or (
            activity.title if activity else None
        )
        if not title:
            continue  # an unresolvable task is left out, never described.

        steps: List[str] = []
        sessions = 0
        assigned_to: List[str] = []
        for event in events:
            if event.type in _TIMER_STARTS:
                sessions += 1
            step = _STEP_BY_EVENT.get(event.type)
            if step is None:
                continue
            if step == "assigned":
                to_ref = people.ref(str(event.metadata.get("to_user_id") or ""))
                if to_ref and to_ref not in assigned_to:
                    assigned_to.append(to_ref)
            if steps and steps[-1] == step:
                continue
            steps.append(step)
        if not steps:
            continue
        if sessions == 0 and "worked" in steps:
            sessions = 1

        focused = activity.focused_seconds if activity else 0
        stories.append(
            TaskStory(
                person_ref=person_ref,
                task_id=task_id,
                title=title,
                parent_title=(next((e.parent_title for e in reversed(events) if e.parent_title), None)
                              or (activity.parent_title if activity else None)),
                goal_name=activity.goal_name if activity else None,
                steps=steps,
                work_sessions=_work_sessions_label(sessions),
                share_of_focus=_share_label(focused, member.focused_seconds),
                current_status=_final_status(activity) if activity else None,
                assigned_to=assigned_to,
                focused_seconds=focused,
            )
        )
        seen.add(task_id)

    # Time or progress recorded on a task none of whose events fall in the window (a session that
    # began earlier) is still work the person did.
    for task in member.task_activity:
        if task.task_id in seen:
            continue
        steps = []
        if task.focused_seconds > 0:
            steps.append("worked")
        if task.progress_start is not None or task.progress_end is not None:
            steps.append("progress_updated")
        if not steps:
            continue
        stories.append(
            TaskStory(
                person_ref=person_ref,
                task_id=task.task_id,
                title=task.title,
                parent_title=task.parent_title,
                goal_name=task.goal_name,
                steps=steps,
                work_sessions=_work_sessions_label(1 if "worked" in steps else 0),
                share_of_focus=_share_label(task.focused_seconds, member.focused_seconds),
                current_status=_final_status(task),
                focused_seconds=task.focused_seconds,
            )
        )
    return stories, seen


def _prioritise(stories: List[TaskStory]) -> List[TaskStory]:
    return sorted(
        stories,
        key=lambda s: (-(1 if s.milestone_count else 0), -s.milestone_count, -s.focused_seconds, s.title.lower()),
    )


# ── context ──────────────────────────────────────────────────────────────────


@dataclass
class ReportContext:
    is_personal: bool
    people: People
    stories: List[TaskStory]
    model_input: Dict[str, Any]
    # Every string the narrative may put in double quotes: normalised (see normalize_quoted) -> its
    # exact spelling in the snapshot, which is what the stored narrative is made to say.
    quotable: Dict[str, str]

    @property
    def refs(self) -> List[str]:
        return self.people.refs


def _known_quotable_strings(snapshot: StructuredSnapshot) -> Dict[str, str]:
    """Every exact task title, parent title, goal name, file name, invited email address, blocker
    reason and blocker resolution note the narrative is allowed to put in double quotes -- anything
    else quoted is a fabrication. Maps each one's normalised form to its exact spelling."""
    values: List[str] = []
    for member in snapshot.members:
        for t in member.task_activity:
            values.extend(v for v in (t.title, t.parent_title, t.goal_name) if v)
        for e in member.events:
            values.extend(v for v in (e.task_title, e.parent_title, e.subject) if v)
    for inv in snapshot.workspace_changes.invitations:
        values.append(inv.invited_email)
    for blocker in snapshot.blockers:
        values.extend(
            v
            for v in (blocker.task_title, blocker.reason, blocker.parent_title, blocker.goal_name, blocker.resolution_note)
            if v
        )
    # A task a member referenced in their Daily Update is a real task and may be named by its exact
    # title. What the member WROTE is deliberately not quotable: it can hold names the model never
    # sees, and quoting someone's own words is only allowed for blocker reasons, which are recorded.
    for update in snapshot.daily_updates:
        for item in update.items:
            values.extend(v for v in (item.task_title, item.parent_title, item.goal_name) if v)
    known: Dict[str, str] = {}
    for value in values:
        if value.strip():
            known.setdefault(normalize_quoted(value), value)
    return known


def _recorded_task_state(snapshot: StructuredSnapshot) -> Dict[str, str]:
    """task_id -> the state at report_end the snapshot's own activity records (window-correct, from
    the authoritative task record), for the tasks the period's activity touched."""
    states: Dict[str, str] = {}
    for member in snapshot.members:
        for task in member.task_activity:
            states[task.task_id] = _final_status(task)
    return states


def _recorded_task_workers(snapshot: StructuredSnapshot) -> Dict[str, Set[str]]:
    """task_id -> the people with recorded activity on it (time, progress or events) in the period."""
    workers: Dict[str, Set[str]] = {}
    for member in snapshot.members:
        for task in member.task_activity:
            workers.setdefault(task.task_id, set()).add(member.user_id)
        for event in member.events:
            if event.task_id:
                workers.setdefault(event.task_id, set()).add(member.user_id)
    return workers


def _with_people_as_references(text: str, item: DailyUpdateItemEntry, people: People) -> str:
    """The member's words with each person they TAGGED replaced by that person's reference, so the
    model never sees a name. (Only tagged people are known by identity; a name typed without a tag is
    left as written -- the prompt forbids writing it.)"""
    result = " ".join(text.split())
    for mentioned in item.mentioned:
        ref = people.ref(mentioned.user_id)
        name = mentioned.display_name.strip()
        if ref and name:
            result = re.sub(re.escape(f"@{name}"), f"[[{ref}]]", result, flags=re.IGNORECASE)
    return result


def _update_item_for_model(
    item: DailyUpdateItemEntry,
    author_id: str,
    people: People,
    recorded_state: Dict[str, str],
    workers: Dict[str, Set[str]],
) -> Optional[Dict[str, Any]]:
    said = _with_people_as_references(item.content or "", item, people)
    if not said:
        return None  # malformed or empty content is left out, never described.
    entry: Dict[str, Any] = {"said": said}
    if item.task_title:
        entry["task"] = item.task_title
        if item.parent_title:
            entry["subtask_of"] = item.parent_title
        if item.goal_name:
            entry["goal"] = item.goal_name
        # The period's own record of the task wins; the state read when the snapshot was produced is
        # the fallback for a task the period's activity never touched.
        status = recorded_state.get(item.task_id or "") or item.task_status
        if status:
            entry["task_status_at_end"] = status
        who = workers.get(item.task_id or "", set())
        if author_id in who:
            entry["recorded_activity_on_this_task"] = "by_them"
        elif who:
            entry["recorded_activity_on_this_task"] = "by_someone_else"
        else:
            entry["recorded_activity_on_this_task"] = "none"
    asked = [r for r in (people.ref(m.user_id) for m in item.mentioned) if r]
    if asked:
        entry["asked"] = asked
    return entry


def _daily_updates_for_model(snapshot: StructuredSnapshot, people: People) -> List[Dict[str, Any]]:
    recorded_state = _recorded_task_state(snapshot)
    workers = _recorded_task_workers(snapshot)
    updates: List[Dict[str, Any]] = []
    for update in snapshot.daily_updates[:MAX_UPDATE_PEOPLE]:
        person = people.ref(update.user_id)
        if not person:
            continue
        entry: Dict[str, Any] = {"person": person}
        for section_type, key in _UPDATE_SECTIONS:
            items = [
                built
                for built in (
                    _update_item_for_model(i, update.user_id, people, recorded_state, workers)
                    for i in update.items
                    if i.type == section_type
                )
                if built
            ]
            if items:
                entry[key] = items[:MAX_UPDATE_ITEMS_PER_SECTION]
        if len(entry) > 1:
            updates.append(entry)
    return updates


def build_report_context(snapshot: StructuredSnapshot) -> ReportContext:
    people = _collect_people(snapshot)
    is_personal = snapshot.workspace_type == "personal"

    stories: List[TaskStory] = []
    for member in snapshot.members:
        member_stories, _ = _member_stories(member, people)
        stories.extend(member_stories)
    stories = _prioritise(stories)
    listed = stories[:MAX_STORIES]

    goal_activity: List[Dict[str, str]] = []
    resource_activity: List[Dict[str, str]] = []
    for member in snapshot.members:
        ref = people.ref(member.user_id)
        if not ref:
            continue
        for event in sorted(member.events, key=lambda e: e.timestamp):
            if event.task_id or not event.subject:
                continue
            if event.type in _GOAL_ACTIONS:
                item = {"person": ref, "action": _GOAL_ACTIONS[event.type], "goal": event.subject}
                if item not in goal_activity:
                    goal_activity.append(item)
            elif event.type in _RESOURCE_ACTIONS:
                item = {"person": ref, "action": _RESOURCE_ACTIONS[event.type], "file": event.subject}
                if item not in resource_activity:
                    resource_activity.append(item)

    blockers: List[Dict[str, Any]] = []
    for blocker in snapshot.blockers[:MAX_SIDE_ITEMS]:
        entry: Dict[str, Any] = {
            "task": blocker.task_title,
            "reported_by": people.ref(blocker.blocked_by_user_id),
            "reason_written_by_the_team": blocker.reason,
            "asked_to_help": [r for r in (people.ref(m.user_id) for m in blocker.mentioned) if r],
            "still_blocked_at_end_of_period": blocker.still_blocked_at_report_end,
        }
        if blocker.parent_title:
            entry["subtask_of"] = blocker.parent_title
        if not blocker.still_blocked_at_report_end:
            entry["resolved_by"] = people.ref(blocker.resolved_by_user_id)
            if blocker.resolution_note:
                entry["resolution_note_written_by_the_team"] = blocker.resolution_note
        blockers.append(entry)

    changes = snapshot.workspace_changes
    workspace_changes: Dict[str, Any] = {}
    if not is_personal:
        if changes.invitations:
            workspace_changes["invitations"] = [
                {"sent_by": people.ref(i.invited_by_user_id), "outcome": i.status}
                for i in changes.invitations[:MAX_SIDE_ITEMS]
            ]
        joined = [r for r in (people.ref(m.user_id) for m in changes.members_joined) if r]
        if joined:
            workspace_changes["members_who_joined"] = joined
        removed = [r for r in (people.ref(m.user_id) for m in changes.members_removed) if r]
        if removed:
            workspace_changes["members_who_left"] = removed

    model_input: Dict[str, Any] = {
        "workspace_type": snapshot.workspace_type,
        "people": people.refs,
        "tasks": [s.to_model() for s in listed],
    }
    if len(stories) > len(listed):
        model_input["more_tasks_not_listed"] = True
    if goal_activity:
        model_input["goals"] = goal_activity[:MAX_SIDE_ITEMS]
    if resource_activity:
        model_input["resources"] = resource_activity[:MAX_SIDE_ITEMS]
    if blockers:
        model_input["blockers"] = blockers
    if workspace_changes:
        model_input["workspace_changes"] = workspace_changes
    # What members said, kept apart from everything above, which is recorded. A personal workspace
    # has none (Daily Updates are a shared-workspace feature), but nothing here assumes that.
    daily_updates = _daily_updates_for_model(snapshot, people)
    if daily_updates:
        model_input["daily_updates"] = daily_updates

    return ReportContext(
        is_personal=is_personal,
        people=people,
        stories=stories,
        model_input=model_input,
        quotable=_known_quotable_strings(snapshot),
    )


# ── rendering ────────────────────────────────────────────────────────────────


def _canonical_quotes(text: str, context: ReportContext) -> str:
    """Every validated quoted string is rewritten to the exact spelling the snapshot has -- so a
    title the model happened to re-case comes out as the task's real title, and a blocker's reason
    or note comes out exactly as the team wrote it (validation compares them loosely on purpose)."""

    def restore(match: "re.Match[str]") -> str:
        exact = context.quotable.get(normalize_quoted(match.group(1)))
        if exact is None:
            return match.group(0)
        whole = match.group(0)
        return f"{whole[0]}{exact}{whole[-1]}"

    return QUOTED_RE.sub(restore, text)


def render_paragraphs(paragraphs: List[str], context: ReportContext) -> str:
    """The final stored narrative: each paragraph tidied, every `[[mN]]` reference replaced by that
    person's name, every quoted title/reason restored to its exact spelling, paragraphs separated
    by a blank line."""

    def substitute(match: "re.Match[str]") -> str:
        ref = match.group(1)
        return context.people.display(ref) if context.people.knows(ref) else match.group(0)

    cleaned = []
    for paragraph in paragraphs:
        text = REF_RE.sub(substitute, " ".join(paragraph.split()))
        text = _canonical_quotes(text, context)
        if text:
            cleaned.append(text)
    return "\n\n".join(cleaned)


# ── deterministic fallback ───────────────────────────────────────────────────


def _quoted_list(titles: List[str]) -> str:
    shown = [f'"{t}"' for t in titles[:MAX_FALLBACK_TITLES]]
    extra = len(titles) - len(shown)
    if extra > 0:
        shown.append(f"{extra} more")
    if len(shown) <= 1:
        return "".join(shown)
    return ", ".join(shown[:-1]) + " and " + shown[-1]


def _completed_in_window(member: MemberEntry, task: TaskActivityEntry) -> bool:
    """A completed task counts as completed BY this report only if a completion is in the window
    (or, on a snapshot with no events at all, if it simply ended completed)."""
    if _final_status(task) != "completed":
        return False
    if not member.events:
        return True
    return any(e.task_id == task.task_id and e.type == "completed" for e in member.events)


def _member_sentence(member: MemberEntry, name: str, *, with_period: bool) -> str:
    period = " during the reporting period" if with_period else ""
    tasks = member.task_activity
    completed = [t.title for t in tasks if _completed_in_window(member, t)]
    skipped = [t.title for t in tasks if _final_status(t) == "skipped"]
    # A task that ended completed but was completed before this window is neither "completed by"
    # this report nor "continued"; only genuinely unfinished work goes in the "continuing" clause.
    continuing = [
        t.title
        for t in sorted(tasks, key=lambda t: -t.focused_seconds)
        if _final_status(t) not in ("completed", "skipped")
    ]

    if member.focused_seconds > 0 and tasks:
        n = len(tasks)
        head = f"{name} spent {format_hm(member.focused_seconds)} focused on {n} task{'s' if n != 1 else ''}{period}"
    elif member.focused_seconds > 0:
        head = f"{name} logged {format_hm(member.focused_seconds)} of focused time{period}"
    else:
        head = f"{name} recorded activity{period} without logging any focused time"

    tails: List[str] = []
    if completed:
        tails.append(f"completing {_quoted_list(completed)}")
    if continuing:
        tails.append(f"continuing work on {_quoted_list(continuing)}")
    if skipped:
        tails.append(f"skipping {_quoted_list(skipped)}")
    return head + (", " + " and ".join(tails) if tails else "") + "."


def _blocker_sentences(snapshot: StructuredSnapshot, people: People) -> List[str]:
    sentences = []
    for blocker in snapshot.blockers[:MAX_SIDE_ITEMS]:
        who = people.display_for_user(blocker.blocked_by_user_id, blocker.blocked_by_name)
        if blocker.still_blocked_at_report_end:
            sentences.append(f'{who} reported "{blocker.task_title}" as blocked, and it was still blocked at the end of the period.')
        else:
            sentences.append(f'{who} reported "{blocker.task_title}" as blocked, and the blocker was resolved.')
    return sentences


def _plural(n: int, word: str) -> str:
    return f"{n} {word}{'' if n == 1 else 's'}"


def _changes_sentence(snapshot: StructuredSnapshot) -> str:
    changes = snapshot.workspace_changes
    bits: List[str] = []
    if changes.members_joined:
        bits.append(f"{_plural(len(changes.members_joined), 'member')} joined")
    if changes.members_removed:
        bits.append(f"{_plural(len(changes.members_removed), 'member')} left")
    if changes.invitations:
        bits.append(f"{_plural(len(changes.invitations), 'invitation')} sent or updated")
    if not bits:
        return ""
    return "Workspace changes: " + ", ".join(bits) + "."


def build_fallback_paragraphs(snapshot: StructuredSnapshot) -> List[str]:
    """A short, readable, deterministic Daily Report built only from the snapshot's own facts.
    Used when the model is unreachable or its narrative fails validation, and for the no-activity
    window. Reads like a summary, not a database dump: no per-event lines, never a placeholder
    task name."""
    people = _collect_people(snapshot)
    is_personal = snapshot.workspace_type == "personal"
    active = [
        m for m in snapshot.members if m.focused_seconds > 0 or m.events or m.task_activity
    ]
    blocker_sentences = _blocker_sentences(snapshot, people)

    if is_personal:
        if not active:
            head = "Some activity was recorded during the reporting period."
            return [" ".join([head, *blocker_sentences])]
        member = active[0]
        name = people.display_for_user(member.user_id, member.display_name)
        return [" ".join([_member_sentence(member, name, with_period=True), *blocker_sentences])]

    if snapshot.total_focused_seconds > 0:
        overview = f"The workspace logged {format_hm(snapshot.total_focused_seconds)} of focused work during the reporting period."
    else:
        overview = "The workspace had recorded activity during the reporting period, with no focused time logged."
    paragraphs = [overview]

    shown = active[:MAX_FALLBACK_MEMBERS]
    member_sentences = [
        _member_sentence(m, people.display_for_user(m.user_id, m.display_name), with_period=False) for m in shown
    ]
    if len(active) > len(shown):
        member_sentences.append(f"{_plural(len(active) - len(shown), 'other member')} also had activity.")
    if member_sentences:
        paragraphs.append(" ".join(member_sentences))

    tail = [*blocker_sentences, _changes_sentence(snapshot)]
    tail = [t for t in tail if t]
    if tail:
        paragraphs.append(" ".join(tail))
    return paragraphs
