"""
AI Daily Report Service (Phase 11 -- automatic rolling-24h Daily Report).

Structured-first, AI-narrates-only (see project_document/update-ai.md's "Source of Truth Rules"
and project_document/ai-report-update.md):

- Every hard fact (events, times, names, task statuses, counts, invitations) is already computed
  by the caller and lives in `StructuredSnapshot`. This service never touches a database and
  never invents a number or an event.
- `report_context.build_report_context` turns that snapshot into the deterministic view the model
  is shown: per-task stories with repetitive timer events already collapsed, qualitative amounts
  instead of numbers, the task's current status, and people as opaque `[[mN]]` references. The
  model's only job is to turn those verified facts into a short, natural narrative
  (`DailyReportDraft`: a few paragraphs of prose).
- Members' Daily Updates ride in the same snapshot and the same single model call, as member-authored
  context in their own `daily_updates` section: they make the narrative more specific, but recorded
  activity stays authoritative and a Daily Update alone is neither an event nor "activity" (a window
  with only Daily Updates still short-circuits to the no-activity sentence, with no model call).
- The narrative is validated against the same context before it is returned (exact quoted titles,
  known people only, no numbers, no placeholder task names, right length and voice), then the
  references are replaced by the members' display names.
- No recorded activity at all -> a deterministic sentence, the AI is not called.
- If the narrative keeps failing validation after one corrective retry, or every provider is
  exhausted, a deterministic, concise fallback paragraph built from the same facts is returned
  instead -- never a broken or fabricated summary.

The durations, task counts, completion counts, current statuses and the reporting window are shown
by the OnTask UI straight from the snapshot; none of them is ever the model's to state.
"""

import json
import logging
import re
from datetime import datetime, timezone as dt_timezone
from typing import List, Set

from langchain_core.messages import HumanMessage, SystemMessage

from src.app.core.config import get_settings
from src.app.gateway import LLMGateway, ProviderStatusEvent
from src.app.schemas.common import ProviderStatusEventSchema, UsageInfo
from src.app.schemas.summary import (
    DailyReportDraft,
    GenerationMetadata,
    StructuredSnapshot,
    SummaryGenerateResponse,
    SummaryNarrative,
)
from src.app.services.report_context import (
    QUOTED_RE,
    REF_RE,
    ReportContext,
    build_fallback_paragraphs,
    build_report_context,
    normalize_quoted,
    render_paragraphs,
)

logger = logging.getLogger("SummaryService")
settings = get_settings()

# Initialize the shared LLM Gateway instance (multi-provider, automatic failover).
gateway = LLMGateway(
    max_attempts=settings.GATEWAY_MAX_ATTEMPTS,
    cooldown_seconds=settings.GATEWAY_COOLDOWN_SECONDS,
)

NO_ACTIVITY_SUMMARY = "No significant workspace activity was recorded during the previous 24 hours."

# "Approximately one short paragraph" for a personal workspace, one to three for a shared one.
MAX_PARAGRAPHS_PERSONAL = 1
MAX_PARAGRAPHS_SHARED = 3
MAX_WORDS_PERSONAL = 120
MAX_WORDS_SHARED = 220

SYSTEM_PROMPT = """You write the Daily Report for OnTask, a focus-time and task tracker: a short, \
natural summary of what actually happened during one reporting period. Write it the way a thoughtful \
colleague would read the day back to the person it is about -- a work summary, not an activity log, \
not a time sheet and not a performance review. The reporting period is a rolling 24 hours, not a \
calendar day: call it "the reporting period" or "the previous 24 hours", never "yesterday" or "today".

WHAT YOU ARE GIVEN
A JSON object holding the verified facts of the period. Nothing outside it is true as far as you are \
concerned.
- workspace_type: "personal" or "shared".
- people: the references of the people involved (m1, m2, ...). Their names are deliberately not given.
- tasks: what each person did to each task, most meaningful first. Each has the EXACT `task` title \
(plus `subtask_of` and `goal` when present); `what_happened_in_order`, a condensed history in which \
repeated starting, pausing and resuming has ALREADY been merged into a single "worked" step; \
`timer_activity` (how often the timer was started: none / once / a few times / many times); \
`share_of_this_persons_focus` (most / some / little / none); and `current_status_at_end`.
- goals, resources, blockers, workspace_changes: other things that happened, when any did.
- daily_updates: what members EXPLICITLY REPORTED themselves, when any did: `said_they_did`, \
`said_they_are_blocked_on` and `said_they_will_do_next`. Each item has `said` (their own words), and \
when it points at a task: the EXACT `task` title (plus `subtask_of` and `goal`), the task's \
`task_status_at_end`, whether the records show work on it (`recorded_activity_on_this_task`: \
by_them / by_someone_else / none) and, for a person they asked for help, `asked`. This is \
member-authored context, NOT recorded fact.
- more_tasks_not_listed: true when there was more work than is listed. You may say there was other \
work, but never name or count it.

THE APPLICATION OWNS EVERY NUMBER AND EVERY STATE. The focused time, task counts, completion counts, \
current statuses and the reporting period itself are shown by the app straight from its own data. \
You explain what happened in words -- you never calculate, state, or restate them.

HOW TO WRITE IT
1. Return `paragraphs`: flowing prose only. A PERSONAL workspace gets ONE short paragraph (two to \
four sentences). A SHARED workspace gets one to three short paragraphs: an overall picture first, then \
anything notable about collaboration, blockers, goals or membership. No bullet points, no lists, no \
headings, no markdown, no line breaks inside a paragraph, and never one line per task or per event.
2. People. Write every person ONLY as their reference in double square brackets, exactly as given, \
e.g. [[m1]]. Never write a name, never guess one, never invent a person. Do not use gendered \
pronouns (he, she, him, her, his, hers) -- you do not know anyone's gender. Repeat the reference, \
restructure the sentence, or leave the subject implied ("continued the work, pausing and resuming \
before finishing it").
3. Tasks. Name every task by its EXACT `task` title in double quotes, e.g. "Working on OnTask \
Evolution". Never shorten, paraphrase, translate or re-case a title. Never replace a known title with \
"a task", "the task", "some task" or "another task"; once you have named it you may say "it". A \
subtask is described with its parent ("... under "School Management MVP""). If a task is not in the \
data, do not mention it. If you cannot name something, leave that statement out.
4. Summarise, do not transcribe. Merge repetitive activity into one clause: "continued working on \
"X", pausing and resuming several times before completing it". Never list pauses and resumes one by \
one; mention them only when they help explain the work. Lead with what mattered: tasks created, \
completed, reopened, skipped, blocked or unblocked; goals and resources; real collaboration. Use \
`share_of_this_persons_focus` to say where most of the time went ("spent most of the reporting \
period on ..."), never how long.
5. History versus state. `what_happened_in_order` is what happened during the period; \
`current_status_at_end` is where the task stands now, and only that field says so. A task that was \
completed and then reopened is not "completed" unless its current_status_at_end says completed. \
Describe the ending using the status: completed -> completed/finished; working -> still being worked \
on; paused -> paused; blocked -> blocked; queued -> not yet started; skipped -> skipped.
6. Blockers. Describe them only from `blockers`. You may quote a `reason_written_by_the_team` or \
`resolution_note_written_by_the_team`, but only EXACTLY as given, inside double quotes; otherwise \
describe the situation generally ("was blocked waiting on a teammate"). Never say who resolved one \
unless `resolved_by` is given, never say how long anything was blocked, and call a blocked task \
"blocked", not paused or skipped.
7. Voice. In a PERSONAL workspace the report is about one person's own work: write directly about \
what they did. Never mention a team, teammates, members, colleagues, or how many people there were. \
In a SHARED workspace write one cohesive summary of the workspace, naming people where it is \
meaningful ([[m1]] finished "X" while [[m2]] began "Y"); do not write a section per person or lines \
like "Member 1:".
8. Numbers. Write no digits and no numbers in words -- no durations, counts, percentages, dates, or \
"twice" / "three tasks". Use words: "several", "a few", "most of", "briefly".
9. Tone. Neutral and factual. No praise, no productivity judgement ("productive", "behind", "did \
well"), no comparing people, no motivational filler, no exclamation marks, no emoji, no mention of \
the data, JSON or "the snapshot".
10. Nothing is invented. Every task, person, event, blocker and outcome you write must come from the \
data. If something is not there, leave it out rather than guess or pad.
11. Daily Updates are member-authored context. Everything outside `daily_updates` (tasks, their \
status, blockers, the workspace changes) is the recorded, authoritative state of the work; a Daily \
Update never overrides it and is never proof that anything changed. Use a Daily Update to make the \
narrative more specific and more human -- to say what a piece of work was, who was waiting on whom, \
what comes next -- never to add an event. Attribute what a member reported to that member ([[m1]] \
reported that ..., [[m2]] said they planned to ...) and never to anyone else.
12. Reported versus recorded. When a member says they finished a task and the records agree (the \
task's status is completed and the records show the work), state it as done. When the records do \
not agree -- the task is queued or paused, or nothing was recorded on it -- do NOT say it was \
completed; at most say the member reported it, or leave it out. Keep the three kinds apart: completed \
work (said_they_did), blockers (said_they_are_blocked_on) and planned next work \
(said_they_will_do_next). A blocker a member reported is only "currently blocked" when the task's \
own status says blocked; otherwise describe it as something they reported waiting on. A person they \
asked for help ([[m3]]) may be named as the one asked, never as having done anything.
13. Next steps. You may say what people plan to do next only from `said_they_will_do_next`, and as \
a plan ("is moving on to", "planned to"), never as something that happened. If nothing was reported \
for next, say nothing about it: do not invent next steps, blockers or work. Never mention a Daily \
Update, a form, a section or "reporting" itself as an object; write it as what the people said or \
planned. Never write an id, and never merge people because their names look alike.
"""

_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
# URLs and ISO-8601 timestamps are identifiers/format noise, never a metric claim: stripped before
# any number is inspected (an email address, a UUID and a quoted title are handled below / by
# _NUMBER_TOKEN_RE's own rule that letters glued to a number make it an identifier).
_URL_RE = re.compile(r"\bhttps?://\S+|\bwww\.\S+", re.IGNORECASE)
_TIMESTAMP_RE = re.compile(r"\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?\b")
_UUID_RE = re.compile(r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b")

# Letters glued directly onto a number that mean the number IS a duration, e.g. "4h", "48m",
# "30sec" -- as opposed to letters that make it an identifier instead (see below).
_DURATION_UNIT_SUFFIXES = {"h", "m", "s", "hr", "hrs", "min", "mins", "sec", "secs"}
# Ordinal suffixes only ever legitimately attach to a calendar day number ("the 16th").
_ORDINAL_SUFFIXES = {"st", "nd", "rd", "th"}
# Words that turn a bare number into a duration/count/percentage claim when they immediately
# follow it, e.g. "55 minutes", "11 tasks", "2 members", "3 completed tasks".
_DURATION_COUNT_UNIT_WORDS = {
    "second", "seconds", "sec", "secs",
    "minute", "minutes", "min", "mins",
    "hour", "hours", "hr", "hrs",
    "day", "days", "week", "weeks",
    "task", "tasks", "member", "members",
    "invitation", "invitations", "item", "items",
    "event", "events", "change", "changes",
    "time", "times", "total", "totals",
    "count", "counts", "percent", "percentage",
    "completed", "active", "pending", "remaining",
}

# Captures a digit run together with any letters glued directly onto it (no space), so a
# duration suffix ("4h"), an ordinal ("16th"), and an identifier ("user123", "v2") can all be
# told apart from a bare, standalone number.
_NUMBER_TOKEN_RE = re.compile(r"(?P<prefix>[A-Za-z]*)(?P<number>\d[\d,.]*)(?P<percent>%)?(?P<suffix>[A-Za-z]*)")


_SPELLED_COUNT_RE = re.compile(
    r"\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|"
    r"twenty|thirty|forty|fifty|dozens?|hundreds?)\s+(?:hours?|minutes?|seconds?|days?|tasks?|subtasks?|"
    r"goals?|members?|people|times|sessions?|invitations?|blockers?|notes?|files?)\b|\b(?:twice|thrice)\b",
    re.IGNORECASE,
)
# "a task" / "some task" / "another task" -- a generic noun standing in for a task the data names.
_GENERIC_TASK_RE = re.compile(
    r"\b(?:a|an|some|another|any|an?\s+unnamed|an?\s+unknown|unnamed|unknown)\s+(?:sub)?tasks?\b", re.IGNORECASE
)
_THE_TASK_RE = re.compile(r"\bthe\s+(?:sub)?tasks?\b", re.IGNORECASE)
_GENDERED_PRONOUN_RE = re.compile(r"\b(?:he|she|him|her|his|hers|himself|herself)\b", re.IGNORECASE)
_TEAM_WORD_RE = re.compile(r"\b(?:members?|team|teams|teammates?|colleagues?|co-?workers?)\b", re.IGNORECASE)
_LIST_MARKER_RE = re.compile(r"^\s*(?:[-*•‣▪]|\d+[.)])\s+", re.MULTILINE)


def _to_status_schemas(events: List[ProviderStatusEvent]) -> List[ProviderStatusEventSchema]:
    return [
        ProviderStatusEventSchema(type=ev.type, status=ev.status, message=ev.message, provider=ev.provider)
        for ev in events
    ]


def _fallback_narrative(snapshot: StructuredSnapshot) -> SummaryNarrative:
    """
    Deterministic, non-AI narrative built directly from the snapshot. Used both for the
    "no activity" short-circuit and as a last-resort fallback when the AI keeps
    failing validation -- the feature must never surface a fabricated or broken summary.
    """
    if not snapshot.has_activity:
        return SummaryNarrative(
            overall_summary=NO_ACTIVITY_SUMMARY,
            members=[],
            workspace_changes_summary="",
            highlights=[],
        )
    return SummaryNarrative(
        overall_summary="\n\n".join(build_fallback_paragraphs(snapshot)),
        members=[],
        workspace_changes_summary="",
        highlights=[],
    )


def _allowed_calendar_tokens(snapshot: StructuredSnapshot) -> Set[str]:
    """The ONLY numbers the AI is allowed to write: the reporting window's own calendar
    day/month/year components. Deliberately does NOT include any duration, count, or percentage --
    the app owns every one of those and the AI must never attempt to reproduce, derive, or
    restate them. (The prompt asks for no digits at all; this only keeps a stray calendar
    reference from being treated as a fabricated metric.)"""
    tokens: Set[str] = set()
    for boundary in (snapshot.report_start, snapshot.report_end):
        tokens.update({str(boundary.day), str(boundary.month), str(boundary.year)})
    return tokens


def _find_unsupported_numeric_claims(text_blob: str, allowed_numbers: Set[str]) -> List[str]:
    """Finds digit sequences in `text_blob` that read as a duration/count/percentage claim
    -- e.g. "55 minutes", "11%", "4h 48m", "2 members", "3 completed tasks" -- while leaving
    alone digits that are merely part of an identifier or a format, not a claim:
    - an email address (e.g. "araysh55@gmail.com"), a URL, a UUID, an ISO timestamp -- stripped
      out entirely up front,
    - a quoted string (e.g. a task titled "Task 55") -- already validated separately as an
      exact match against the snapshot, so any digits inside are not a fresh claim,
    - a version/username-style token where letters are glued directly onto the number (e.g.
      "API v2", "user123") -- an identifier, not a metric.
    A bare ordinal ("the 25th") is still required to match one of the window's own calendar
    boundary days -- gluing "th"/"st"/"nd"/"rd" onto a number doesn't exempt it.
    """
    scan_text = text_blob
    for pattern in (QUOTED_RE, _EMAIL_RE, _URL_RE, _UUID_RE, _TIMESTAMP_RE):
        scan_text = pattern.sub(" ", scan_text)
    claims: List[str] = []
    for match in _NUMBER_TOKEN_RE.finditer(scan_text):
        number = match.group("number")
        cleaned = number.replace(",", "")
        if not cleaned:
            continue
        prefix = match.group("prefix")
        suffix_lower = match.group("suffix").lower()
        raw = match.group(0)

        if match.group("percent"):
            claims.append(raw)
            continue
        if suffix_lower in _DURATION_UNIT_SUFFIXES:
            claims.append(raw)  # "4h", "48m", "30sec" -- a duration, however it's spelled.
            continue
        if suffix_lower in _ORDINAL_SUFFIXES and not prefix:
            if cleaned not in allowed_numbers:
                claims.append(raw)  # an ordinal day outside the window's own boundaries.
            continue
        if prefix or suffix_lower:
            continue  # letters glued onto the number ("user123", "v2") -- an identifier.
        if cleaned in allowed_numbers:
            continue

        tail = scan_text[match.end() : match.end() + 40].strip().lower()
        next_word = tail.split(" ", 1)[0].strip(".,!?;:\"'") if tail else ""
        if next_word in _DURATION_COUNT_UNIT_WORDS:
            claims.append(f"{number} {next_word}")

    return claims


def _validate_draft(draft: DailyReportDraft, context: ReportContext, snapshot: StructuredSnapshot) -> List[str]:
    """Returns a list of human-readable validation warnings; empty means the narrative is clean.

    Every check is grounded directly in the deterministic context the model was shown:
    1. Shape: right number of paragraphs for the workspace type, prose only (no lists, headings,
       markdown or line breaks), and concise.
    2. People: every `[[mN]]` reference must be one that was supplied, and nothing may be left
       half-written. The model never sees a name, so a reference is the only way to name someone.
    3. Numbers: no unsupported duration, count or percentage -- digits or spelled out. Digits that
       are merely part of an identifier or a format (an email, URL, UUID, timestamp, a quoted
       title, a version token) are not claims -- see `_find_unsupported_numeric_claims`.
    4. Tasks: every double-quoted string must be an exact, known task/parent title, goal name,
       file name, invited email, blocker reason or resolution note.
    5. No generic stand-ins for a task the data names ("a task", "the task" with no title around).
    6. No guessed gender, and a personal workspace is never described as a team.
    """
    warnings: List[str] = []
    paragraphs = [p.strip() for p in draft.paragraphs if p and p.strip()]
    if not paragraphs:
        return ["the narrative is empty"]

    max_paragraphs = MAX_PARAGRAPHS_PERSONAL if context.is_personal else MAX_PARAGRAPHS_SHARED
    if len(paragraphs) > max_paragraphs:
        warnings.append(
            f"too many paragraphs ({len(paragraphs)}) -- a "
            f"{'personal' if context.is_personal else 'shared'} report is at most {max_paragraphs}"
        )
    for paragraph in paragraphs:
        if "\n" in paragraph or _LIST_MARKER_RE.search(paragraph):
            warnings.append("paragraphs must be flowing prose: no bullet points, lists or line breaks")
            break
    if any(marker in paragraph for paragraph in paragraphs for marker in ("**", "__", "##", "`")):
        warnings.append("paragraphs must be plain prose with no markdown")

    text_blob = " ".join(paragraphs)
    max_words = MAX_WORDS_PERSONAL if context.is_personal else MAX_WORDS_SHARED
    if len(text_blob.split()) > max_words:
        warnings.append(f"the narrative is too long -- keep it to a short summary (under {max_words} words)")

    for ref in REF_RE.findall(text_blob):
        if not context.people.knows(ref):
            warnings.append(f"references unknown person '[[{ref}]]' -- use only the references supplied")
    leftover = REF_RE.sub(" ", text_blob)
    if "[[" in leftover or "]]" in leftover:
        warnings.append("contains a malformed person reference -- write each as [[m1]] exactly")

    prose = REF_RE.sub(" ", text_blob)
    allowed_numbers = _allowed_calendar_tokens(snapshot)
    for claim in _find_unsupported_numeric_claims(prose, allowed_numbers):
        warnings.append(
            f"unsupported numeric claim '{claim}' -- the AI must never state a duration, count, "
            "or percentage; those are rendered by the application"
        )
    for match in _SPELLED_COUNT_RE.finditer(QUOTED_RE.sub(" ", prose)):
        warnings.append(
            f"unsupported numeric claim '{match.group(0)}' -- describe amounts in words like "
            "'several' or 'a few', never a count"
        )

    for quoted in QUOTED_RE.findall(text_blob):
        normalized = normalize_quoted(quoted)
        if normalized and normalized not in context.quotable:
            warnings.append(
                f'quoted text "{quoted}" does not match any task title, parent title, goal name, '
                "file name, invited email, blocker reason or resolution note in the snapshot"
            )

    outside_quotes = QUOTED_RE.sub(" ", prose)
    if _GENERIC_TASK_RE.search(outside_quotes):
        warnings.append("uses a generic 'a task' in place of a task title -- name the task or leave it out")
    for paragraph in paragraphs:
        if _THE_TASK_RE.search(QUOTED_RE.sub(" ", paragraph)) and not QUOTED_RE.search(paragraph):
            warnings.append("refers to 'the task' without naming it -- name the task by its exact title")
            break

    if _GENDERED_PRONOUN_RE.search(outside_quotes):
        warnings.append("uses a gendered pronoun -- refer to people only by their reference")
    if context.is_personal and _TEAM_WORD_RE.search(outside_quotes):
        warnings.append("describes a personal workspace as a team -- write about the person's own work")

    return warnings


class SummaryService:
    """Orchestrates structured-snapshot -> validated AI narrative for the Daily Report."""

    def __init__(self, gateway_instance: LLMGateway = gateway):
        self.gateway = gateway_instance

    async def generate_summary(self, snapshot: StructuredSnapshot) -> SummaryGenerateResponse:
        if not snapshot.has_activity:
            logger.info(
                f"📭 No activity for workspace={snapshot.workspace_id} "
                f"window={snapshot.report_start}..{snapshot.report_end}; skipping AI call."
            )
            return SummaryGenerateResponse(
                snapshot=snapshot,
                narrative=_fallback_narrative(snapshot),
                meta=GenerationMetadata(
                    provider="none",
                    model="rule_based",
                    generated_at=datetime.now(dt_timezone.utc),
                    usage=UsageInfo(),
                    status_events=[],
                    used_fallback_template=True,
                    validation_warnings=[],
                ),
            )

        context = build_report_context(snapshot)
        messages = [
            SystemMessage(content=SYSTEM_PROMPT),
            HumanMessage(
                content=(
                    "VERIFIED FACTS FOR THIS REPORTING PERIOD (the only source of truth; anything under "
                    "`daily_updates` is what members reported, not a verified fact):\n"
                    f"{_dump(context.model_input)}\n\nWrite the Daily Report."
                )
            ),
        ]

        last_warnings: List[str] = []
        max_attempts = 1 + max(settings.SUMMARY_MAX_VALIDATION_RETRIES, 0)
        attempts_made = 0

        for attempt in range(1, max_attempts + 1):
            attempts_made = attempt
            try:
                draft, provider, model, usage, status_events = await self.gateway.generate_structured(
                    messages=messages,
                    schema=DailyReportDraft,
                    temperature=settings.SUMMARY_TEMPERATURE,
                )
            except Exception as exc:
                logger.error(
                    f"report_id=- workspace_id={snapshot.workspace_id} generation_attempt={attempt} "
                    f"model=- generation_status=error validation_status=- "
                    f"validation_failure_reason=- ❌ gateway exhausted: {exc}"
                )
                # Says why there is no written report. Without a reason the app cannot
                # tell "the AI failed" from "nothing happened that day".
                last_warnings = ["No AI provider could write the report"]
                break

            warnings = _validate_draft(draft, context, snapshot)
            if not warnings:
                logger.info(
                    f"report_id=- workspace_id={snapshot.workspace_id} generation_attempt={attempt} "
                    f"model={model} generation_status=ok validation_status=passed"
                )
                return SummaryGenerateResponse(
                    snapshot=snapshot,
                    narrative=SummaryNarrative(
                        overall_summary=render_paragraphs(draft.paragraphs, context),
                        members=[],
                        workspace_changes_summary="",
                        highlights=[],
                    ),
                    meta=GenerationMetadata(
                        provider=provider,
                        model=model,
                        generated_at=datetime.now(dt_timezone.utc),
                        usage=UsageInfo(**usage),
                        status_events=_to_status_schemas(status_events),
                        used_fallback_template=False,
                        validation_warnings=[],
                    ),
                )

            last_warnings = warnings
            logger.warning(
                f"report_id=- workspace_id={snapshot.workspace_id} generation_attempt={attempt} "
                f"model={model} generation_status=ok validation_status=failed "
                f"validation_failure_reason={'; '.join(warnings)!r}"
            )
            if attempt < max_attempts:
                messages.append(
                    HumanMessage(
                        content=(
                            "Your previous answer violated these rules: "
                            + "; ".join(warnings)
                            + ". Rewrite the report fixing every one: prose paragraphs only, people "
                            "only as their [[mN]] reference, tasks only by exact title in double "
                            "quotes, and no numbers of any kind -- describe what happened, never how "
                            "much or how many."
                        )
                    )
                )

        logger.error(
            f"report_id=- workspace_id={snapshot.workspace_id} generation_attempt={attempts_made} "
            f"model=- generation_status=fallback validation_status=exhausted "
            f"validation_failure_reason={'; '.join(last_warnings)!r} "
            f"window={snapshot.report_start}..{snapshot.report_end} -- "
            "falling back to the deterministic template."
        )
        return SummaryGenerateResponse(
            snapshot=snapshot,
            narrative=_fallback_narrative(snapshot),
            meta=GenerationMetadata(
                provider="none",
                model="rule_based",
                generated_at=datetime.now(dt_timezone.utc),
                usage=UsageInfo(),
                status_events=[],
                used_fallback_template=True,
                validation_warnings=last_warnings,
            ),
        )


def _dump(model_input: dict) -> str:
    return json.dumps(model_input, separators=(",", ":"), ensure_ascii=False)


# Singleton instance
summary_service = SummaryService()
