"""
Playful commentary for OnTask: member insights (Reports page) and live comments
(Workspace page). See schemas/insights.py for the contract.

Same safety shape as the Daily Report (summary_service.py):
  - the model only sees opaque references (m1, m2...) and writes [[m1]]; names
    are substituted here afterwards, so it can't invent or misname a person;
  - no gendered pronouns (there is no gender field to go on), no numbers
    (every figure lives in the app's own charts), short sentences only;
  - one corrective retry on a validation failure, then a deterministic,
    rule-based line -- so the endpoints always answer, with or without a model.

Tone: warm, a little cheeky, never mean. Workload lines are supportive ("give
them a hand?"), never shaming; a quiet period is never mocked.
"""

import hashlib
import json
import logging
import re
from typing import Dict, List, Optional, Sequence, Tuple

from langchain_core.messages import HumanMessage, SystemMessage

from src.app.core.config import get_settings
from src.app.gateway.gateway import INTERACTIVE_TIMEOUT
from src.app.schemas.common import ProviderStatusEventSchema, UsageInfo
from src.app.schemas.insights import (
    Insight,
    InsightsDraft,
    InsightsRequest,
    InsightsResponse,
    LiveComment,
    LiveCommentsDraft,
    LiveCommentsRequest,
    LiveCommentsResponse,
    LiveMoment,
    MemberStats,
)
from src.app.services.summary_service import gateway

logger = logging.getLogger("InsightsService")
settings = get_settings()

MAX_INSIGHT_CHARS = 160
MAX_COMMENT_CHARS = 120
INSIGHTS_TEMPERATURE = 0.9
COMMENTS_TEMPERATURE = 0.95

REF_PATTERN = re.compile(r"\[\[(m\d+)\]\]")
PRONOUN_PATTERN = re.compile(r"\b(he|she|him|her|his|hers|himself|herself)\b", re.IGNORECASE)
SPELLED_NUMBERS = re.compile(
    r"\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|"
    r"forty|fifty|hundred|dozen|first|second|third|fourth|fifth)\b",
    re.IGNORECASE,
)
QUOTED = re.compile(r'"[^"]*"|“[^”]*”')


def _first_name(display_name: str) -> str:
    name = (display_name or "").strip()
    if not name:
        return "Someone"
    if "@" in name:
        return name.split("@")[0]
    return name.split()[0]


def _names_for(people: Sequence[Tuple[str, str]]) -> Dict[str, str]:
    """ref -> the name to show: first name, or the full name when two share it."""
    firsts = [_first_name(name) for _, name in people]
    result = {}
    for (ref, name), first in zip(people, firsts):
        result[ref] = name.strip() if firsts.count(first) > 1 else first
    return result


def _render(text: str, names: Dict[str, str]) -> str:
    return REF_PATTERN.sub(lambda m: names.get(m.group(1), "Someone"), text).strip()


def _problems(text: str, refs: Dict[str, str], max_chars: int) -> List[str]:
    problems = []
    unknown = [r for r in REF_PATTERN.findall(text) if r not in refs]
    if unknown:
        problems.append(f"unknown person reference {unknown[0]}")
    unquoted = QUOTED.sub("", text)
    if PRONOUN_PATTERN.search(unquoted):
        problems.append("used a gendered pronoun")
    if re.search(r"\d", REF_PATTERN.sub("", unquoted)) or SPELLED_NUMBERS.search(unquoted):
        problems.append("stated a number")
    if len(_render(text, {k: "x" * 8 for k in refs})) > max_chars:
        problems.append(f"longer than {max_chars} characters")
    if not text.strip():
        problems.append("empty")
    return problems


def _pick(options: Sequence[str], seed: str) -> str:
    digest = hashlib.sha256(seed.encode("utf-8")).digest()
    return options[digest[0] % len(options)]


# ── member insights ─────────────────────────────────────────────────────────

INSIGHTS_SYSTEM_PROMPT = """You are OnTask's friendly team cheerleader. You write a few short,
warm, slightly playful one-liners about how each person's period went, for a team dashboard.

Rules (all mandatory):
- Refer to people ONLY as their reference in double square brackets, e.g. [[m1]]. Never a name.
- Never use he/she/him/her/his/hers -- repeat the reference or rephrase.
- No numbers at all (no digits, no spelled-out counts, no "first/second"). The dashboard shows them.
- One sentence per line, under 140 characters. Emojis: at most one per line, optional.
- kinds: "praise" (doing great), "workload" (juggling a lot -- be supportive, suggest help, never
  shame), "fun" (a light joke grounded in what they did), "team" (about everyone; ref null).
- Ground every line in the facts given (levels, top flags, completed task titles quoted exactly
  in double quotes). Never invent tasks or achievements.
- Never mock someone with little activity; skip them or say something kind and neutral.
- Vary the wording; do not start every line the same way."""


def _member_ref_table(members: List[MemberStats]) -> List[Tuple[str, MemberStats]]:
    return [(f"m{i + 1}", m) for i, m in enumerate(members)]


def _insights_model_input(request: InsightsRequest, table) -> dict:
    return {
        "workspace": request.workspace_name,
        "period": request.period_label,
        "max_lines": request.max_insights,
        "people": [
            {
                "ref": ref,
                "focus": m.focus_level,
                "completed": m.completed_level,
                "tasks_in_parallel": m.parallel_level,
                "trend_vs_previous_period": m.trend,
                "most_focused_time_in_team": m.top_focus,
                "most_tasks_completed_in_team": m.top_completions,
                "completed_task_titles": m.completed_titles[:3],
                "right_now": m.currently,
            }
            for ref, m in table
        ],
    }


def rule_insights(request: InsightsRequest) -> List[Insight]:
    """Deterministic lines, used when no model is configured or it misbehaves."""
    table = _member_ref_table(request.members)
    names = _names_for([(ref, m.display_name) for ref, m in table])
    period = request.period_label
    out: List[Insight] = []
    sole_top = sum(1 for _, m in table if m.top_completions) == 1

    for ref, m in table:
        name = names[ref]
        seed = f"{m.user_id}:{period}"
        if m.top_completions and m.completed_level != "none":
            # Everybody with the same count is "top", so the line says what they did.
            if m.completed_titles:
                done = " and ".join(f'"{title}"' for title in m.completed_titles[:2])
                out.append(Insight(user_id=m.user_id, kind="praise", text=f"{name} finished {done} {period}."))
            elif sole_top:
                out.append(Insight(user_id=m.user_id, kind="praise", text=f"{name} finished the most tasks {period}."))
        elif m.top_focus and m.focus_level not in ("none", "light"):
            out.append(Insight(user_id=m.user_id, kind="praise", text=_pick([
                f"{name} has been in deep-focus mode {period}. Do not disturb! 🎧",
                f"{name} is putting in serious focus time {period}.",
                f"Somebody get {name} a coffee — that focus streak {period} is impressive. ☕",
            ], seed)))
        if m.parallel_level in ("heavy", "very_heavy"):
            out.append(Insight(user_id=m.user_id, kind="workload", text=_pick([
                f"{name} is juggling a lot of tasks at once — maybe lend a hand? 🤹",
                f"{name} is handling plenty of pressure {period}. A quick check-in could help.",
                f"{name} has a lot of plates spinning {period}. Team, any takers?",
            ], seed)))
        elif m.trend == "up" and m.focus_level not in ("none",) and not (m.top_focus or m.top_completions):
            out.append(Insight(user_id=m.user_id, kind="fun", text=_pick([
                f"{name} is picking up speed {period}. Watch this space! 🚀",
                f"{name} has found another gear {period}.",
            ], seed)))
        if not m.top_completions and m.completed_titles and len(out) < request.max_insights and m.completed_level in ("light", "steady"):
            title = m.completed_titles[0]
            out.append(Insight(user_id=m.user_id, kind="fun", text=_pick([
                f"{name} crossed \"{title}\" off the list. One less thing to worry about! ✅",
                f"\"{title}\"? Done and dusted, courtesy of {name}.",
            ], seed + title)))

    active = [m for _, m in table if m.focus_level != "none" or m.completed_level != "none"]
    if len(active) > 1:
        out.append(Insight(user_id=None, kind="team", text=_pick([
            f"Solid teamwork {period} — everyone is pulling their weight. 💪",
            f"The whole crew showed up {period}. Nice rhythm, team!",
        ], period)))
    if not out:
        out.append(Insight(user_id=None, kind="team", text=f"A quiet stretch {period}. Fresh start ahead! 🌱"))
    return out[: request.max_insights]


async def generate_insights(request: InsightsRequest) -> InsightsResponse:
    table = _member_ref_table(request.members)
    refs = {ref: m.user_id for ref, m in table}
    names = _names_for([(ref, m.display_name) for ref, m in table])

    if not request.members or not gateway.deployments:
        return InsightsResponse(insights=rule_insights(request), source="rules")

    messages = [
        SystemMessage(content=INSIGHTS_SYSTEM_PROMPT),
        HumanMessage(content=(
            "FACTS (the only source of truth):\n"
            + json.dumps(_insights_model_input(request, table), separators=(",", ":"), ensure_ascii=False)
            + "\n\nWrite the lines."
        )),
    ]
    warnings: List[str] = []
    for attempt in range(2):
        try:
            draft, provider, model, usage, status_events = await gateway.generate_structured(
                messages=messages, schema=InsightsDraft, temperature=INSIGHTS_TEMPERATURE,
            )
        except Exception as exc:  # every provider exhausted
            logger.error(f"insights: gateway exhausted: {exc}")
            break

        good: List[Insight] = []
        warnings = []
        for item in draft.insights[: request.max_insights]:
            problems = _problems(item.text, refs, MAX_INSIGHT_CHARS)
            if item.ref is not None and item.ref not in refs:
                problems.append(f"unknown person reference {item.ref}")
            if problems:
                warnings.append(f"{item.text!r}: {', '.join(problems)}")
                continue
            good.append(Insight(
                user_id=refs.get(item.ref) if item.ref else None,
                kind=item.kind,
                text=_render(item.text, names),
            ))
        # Keep the good lines when most of them passed; otherwise retry once.
        if good and len(warnings) <= len(good):
            return InsightsResponse(
                insights=good, source="ai", provider=provider, model=model,
                usage=UsageInfo(**usage),
                status_events=[ProviderStatusEventSchema(
                    type=e.type, status=e.status, message=e.message, provider=e.provider,
                ) for e in status_events],
                validation_warnings=warnings,
            )
        messages.append(HumanMessage(content=(
            "These lines broke the rules: " + "; ".join(warnings)
            + ". Rewrite all lines: people only as [[mN]], no he/she, no numbers, short."
        )))

    return InsightsResponse(insights=rule_insights(request), source="rules", validation_warnings=warnings)


# ── live comments ───────────────────────────────────────────────────────────

COMMENTS_SYSTEM_PROMPT = """You are the playful narrator of a team's live workspace, like a friendly
sports commentator. For each moment, write ONE short, fun, kind line (under 100 characters).

Rules (all mandatory):
- Refer to the person ONLY as their reference in double square brackets, e.g. [[m1]]. Never a name.
- Never use he/she/him/her/his/hers.
- No numbers at all.
- If a task title is given you may quote it exactly in double quotes; never invent one.
- Moments: completed (celebrate), started/resumed (hype), paused (gentle), clock_in (welcome),
  break (rest is good -- e.g. "looks like [[m1]] is going for a well-earned rest"), back
  (welcome back), clock_out (finished for the day), goal_completed (big cheer), pr_merged (code
  shipped). on_a_roll / busy_day / long_break / local_time_of_day are optional colour.
- Never sarcastic about breaks or leaving; never guilt-trip. At most one emoji per line.
- Return one comment per moment, echoing its key."""


def rule_comment(moment: LiveMoment, name: str) -> str:
    title = f"\"{moment.task_title}\"" if moment.task_title else "a task"
    seed = moment.key
    options = {
        "completed": [
            f"Wow, {name} just wrapped up {title}! 🎉",
            f"{name} crossed {title} off the list. Onto the next one!",
            f"Boom! {title} is done — nice one, {name}.",
        ] + ([f"{name} is on a roll today — another one bites the dust! 🔥"] if moment.on_a_roll else []),
        "started": [
            f"{name} is diving into {title}. Let's go! 🚀",
            f"Game on: {name} just started {title}.",
        ],
        "resumed": [
            f"{name} is back on {title}.",
            f"And {name} picks {title} right back up!",
        ],
        "paused": [
            f"{name} hit pause on {title} for a moment.",
            f"{title} is on hold — {name} will be right back.",
        ],
        "clock_in": [
            f"Good to see you, {name}! Another day, another win. ☀️",
            f"{name} just clocked in. The team is stronger already!",
        ],
        "break": [
            f"Looks like {name} is going for a well-earned rest. ☕",
            f"{name} is recharging the batteries. 🔋",
            f"Break time for {name} — stretch those legs!",
        ],
        "back": [
            f"Welcome back, {name}! Fully recharged? ⚡",
            f"{name} is back from the break and ready to roll.",
        ],
        "clock_out": [
            f"{name} is finished for the day. Great work — enjoy the evening! 🌙",
            f"That's a wrap for {name} today. See you tomorrow! 👋",
        ],
        "goal_completed": [
            f"Huge! {name} helped close out a goal. 🏆",
            f"Goal complete — take a bow, {name}! 🎯",
        ],
        "pr_merged": [
            f"Code shipped! {name}'s pull request just got merged. 🚢",
            f"Merged! {name}'s work is officially in. 🎉",
        ],
    }
    return _pick(options[moment.moment], seed)


async def generate_live_comments(request: LiveCommentsRequest) -> LiveCommentsResponse:
    # Every moment gets its own reference, even for the same person, so the
    # name table stays per moment (one person can appear twice).
    people: Dict[str, str] = {}
    ref_by_user: Dict[str, str] = {}
    for moment in request.moments:
        if moment.user_id not in ref_by_user:
            ref = f"m{len(ref_by_user) + 1}"
            ref_by_user[moment.user_id] = ref
            people[ref] = moment.display_name
    names = _names_for(list(people.items()))
    rules = {
        m.key: LiveComment(key=m.key, text=rule_comment(m, names[ref_by_user[m.user_id]]), source="rules")
        for m in request.moments
    }

    if not gateway.deployments:
        return LiveCommentsResponse(comments=list(rules.values()))

    model_input = {
        "workspace": request.workspace_name,
        "moments": [
            {
                "key": m.key,
                "person": f"[[{ref_by_user[m.user_id]}]]",
                "moment": m.moment,
                "task_title": m.task_title,
                "on_a_roll": m.on_a_roll,
                "busy_day": m.busy_day,
                "long_break": m.long_break,
                "time_of_day": m.local_time_of_day,
            }
            for m in request.moments
        ],
    }
    messages = [
        SystemMessage(content=COMMENTS_SYSTEM_PROMPT),
        HumanMessage(content=json.dumps(model_input, separators=(",", ":"), ensure_ascii=False)),
    ]
    try:
        draft, provider, model, _usage, _events = await gateway.generate_structured(
            messages=messages, schema=LiveCommentsDraft, temperature=COMMENTS_TEMPERATURE,
            timeout=INTERACTIVE_TIMEOUT,
        )
    except Exception as exc:
        logger.error(f"live comments: gateway exhausted: {exc}")
        return LiveCommentsResponse(comments=list(rules.values()))

    expected = {m.key: m for m in request.moments}
    warnings: List[str] = []
    out: Dict[str, LiveComment] = {}
    for item in draft.comments:
        moment = expected.get(item.key)
        if moment is None or item.key in out:
            continue
        own_ref = ref_by_user[moment.user_id]
        problems = _problems(item.text, people, MAX_COMMENT_CHARS)
        # A line about one moment must be about that moment's person only.
        if any(r != own_ref for r in REF_PATTERN.findall(item.text)):
            problems.append("names someone else")
        if problems:
            warnings.append(f"{item.text!r}: {', '.join(problems)}")
            continue
        out[item.key] = LiveComment(key=item.key, text=_render(item.text, names), source="ai")

    comments = [out.get(m.key, rules[m.key]) for m in request.moments]
    return LiveCommentsResponse(
        comments=comments, provider=provider, model=model, validation_warnings=warnings,
    )
