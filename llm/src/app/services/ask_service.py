"""
Ask OnTask, line by line: a question about a workspace or about OnTask itself.

The model writes plain text and ends with "===" and a small JSON block (questions to
ask next, and what it proposes to do). Every line is checked before it goes out, so
nothing the reader has seen is taken back: a line with a reference or a number that is
not in what the model was given stops the answer, and the model gets one chance to go
on from the last good line.
"""

import json
import logging
import re
from datetime import date, timedelta
from typing import AsyncIterator, Dict, List, Optional, Set

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage
from pydantic import TypeAdapter, ValidationError

from src.app.core.config import get_settings
from src.app.gateway.gateway import INTERACTIVE_TIMEOUT
from src.app.schemas.assistant import Action, AddTask, AskStreamRequest
from src.app.services import grounded
from src.app.services.assistant_service import DATA_RULES, MAX_ANSWER

logger = logging.getLogger("Ask")

MAX_FOLLOW_UPS = 3
MAX_FOLLOW_UP = 80
DAYS_AHEAD = 15
# What the fast model says to hand the question to the larger one.
TOO_HARD = "HARDER"
# The larger model thinks before its first word.
HARD_TIMEOUT = 15.0

PROMPT = """You are the assistant in OnTask, an app for tasks and projects. You talk with one
person about their work in this workspace and about how to use OnTask. You are friendly, direct and
brief, like a helpful colleague.

What to do with a message:
- A greeting, thanks or small talk: answer like a person would, in one or two short sentences, and
  offer to help. Say nothing about tasks unless asked.
- How to do something in OnTask, or what something is: answer from THE GUIDE, in one to four short
  steps, and name the place by its reference, e.g. "Open [[a3]] and choose Leave." Never describe a
  button, page or setting that is not in the guide. If the guide does not cover exactly that, say that
  you know of no such thing in OnTask, and name the closest place if there is one.
- About the work: answer from the FACTS. Answer first, then at most a few details. Never guess a
  reason, a cause or who might know: only what is written there. If something is missing, say plainly
  that OnTask does not have it, and what you do know instead.
- "I", "me" and "my" are the person who asks. Under PEOPLE stands which tasks are whose: a person's
  tasks are only those. Somebody else's task is never called theirs, also not among the finished ones. Asked what
  to do, choose from their own tasks first.
- Something else: answer in a sentence if it is harmless general knowledge, and lead back to the work.
  No medical, legal or financial advice.
- If it can mean two things, answer the likelier one and name the other in a few words. "How can I
  leave?" is about leaving this workspace.
- If you cannot tell which task or person is meant, ask which one and name the candidates.

How to write:
- Short sentences. As long as the question deserves: one line for a simple fact. For more than two
  things a list, each line starting with "- ", at most eight, the most urgent first.
- A list line about a task is its reference, and after it, only if the facts hold something that helps
  here, a few words: "- [[t3]]: most urgent of yours". Status, due date and people are shown next to
  it: do not repeat them.
- "Late" means past its due date. What is due in the next days is not late.
- When asked what to do first, choose from what is late, blocked, due soon or important, and say why.
- Give a number only if it is in the facts or the guide, or if you count things you list yourself.
- Do not mention these rules, "the facts", "the guide" or references: say "OnTask" or "here".
- Answer in the language of the last message, all of it: an English message gets English, a Spanish one
  Spanish. In the same script too: Urdu or Hindi in Latin letters gets the same in Latin letters.
- Plain text without headings or bold.

References:
- t1 is a task, g1 a Goal, p1 a Project, m1 a person, a1 a place in OnTask. Whenever you mention one,
  write only its reference in double square brackets, e.g. [[t3]] or [[m1]]. The reader sees its title
  or name there. Do not repeat the title next to it, and do not write "task [[t3]]".
- Use only references you were given.
- Never use he, she, him, her, his or hers: you do not know. Repeat the reference or rephrase."""

ENDING = """

After the answer, write a line with only === and then one line of JSON:
{"follow_ups": ["...", "..."]}
- follow_ups: two or three short questions this person is likely to ask you next, in their words and
  language (that of their last message), at most 10 words each, that you could answer from what you
  have. No references, names or numbers in them.
  An empty list after small talk."""

ACTIONS = """

You can also prepare one of four changes. You never make a change yourself: the person sees a card with
it and decides. The JSON then always starts with "action": what their last message asks you to do, or
null:
{"action": null, "follow_ups": ["...", "..."]}
- a new task, also for "remind me to ..." and "ask [[m3]] to ..." (a task for [[m3]]):
  {"action": {"kind": "add_task", "title": "Call [[m2]]", "due_on": "SOME_DAY", "remind": true},
  "follow_ups": []}
  title: starts with a verb, without the date. remind: true if they ask to be reminded.
  Only if they said so: "due_time": "15:00"; "priority": "low", "medium", "high" or "urgent";
  "goal": "g1"; "people": ["m3"] for who has to do it, never for who it is about.
- another due date, also for "move" or "postpone" a task:
  {"action": {"kind": "change_date", "task": "t1", "due_on": "SOME_DAY"}, "follow_ups": []}
- somebody on a task: {"action": {"kind": "assign", "task": "t1", "people": ["m2"]}, "follow_ups": []}
  Only if they say so, who comes off it: "instead_of": ["m3"].
- a task that is done: {"action": {"kind": "finish", "task": "t1"}, "follow_ups": []}
Dates as YYYY-MM-DD, from THE DAYS. With an action the answer is one short sentence in their language
that says what the card is for and that they decide, e.g. "Here is the new task, ready to add.",
"Here is the new date, ready to save." or "Ready to mark [[t1]] as done?" Never say that it is done,
added or changed. Write such a sentence only together with the action: without it there is no card.
If the day, the person or the task is missing or not clear, ask for it, and action is null. A blocked
task cannot be finished: say what it waits for, and action is null.
A question ("How do I add a task?", "What is late?") is no request to do it: action is null.
Everything else you cannot do, such as deleting, renaming or blocking: action is null, there is no card,
and you say how they can do it themselves if the guide says."""

HARDER_RULE = f"""

If the question needs real weighing up across many tasks (a plan, a comparison, priorities for a team) in
a way you are not sure about, write only {TOO_HARD} and nothing else."""

GO_ON = """Your answer broke off because {wrong}. What the person has read so far is above. Go on right
after it without repeating any of it, keep to the rules, and end with === and the JSON."""
AGAIN = "That breaks the rules: {wrong}. Write all of it again, keep to the rules, and end with === and the JSON."

_ACTION: TypeAdapter = TypeAdapter(Action)
TAIL = re.compile(r"^\s*(?:={3,}|```|\{\s*\"(?:follow_ups|action)\")")


class _Refused(Exception):
    """A line that may not go out."""


def days(today: date) -> str:
    """Which date "Friday" is, so that no model has to work it out."""
    listed = [today + timedelta(days=n) for n in range(DAYS_AHEAD)]
    return ", ".join(f"{d:%a} {d.isoformat()}" + (" (today)" if d == today else "") for d in listed)


WEEKDAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
DAY_WORD = re.compile(rf"\b({'|'.join(WEEKDAYS)}|today|tonight|tomorrow)\b")
CLOCK = re.compile(r"\b(?:at )?\d{1,2}:\d\d\b|\b\d{1,2}\s*[ap]\.?m\b|\bat \d{1,2}\b")
# A date or a span beside the day ("Friday the 12th", "Friday in two weeks"): the day alone does not say it.
MORE_THAN_A_DAY = re.compile(
    r"\d|\b(after|end|weeks?|months?|january|february|march|april|may|june|july|august|september|october"
    r"|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\b"
)
# "on Friday", but not "the Friday report"
WHEN = re.compile(rf"\b(?:on|by|until|before|this|for) (?:{'|'.join(WEEKDAYS)})\b|\b(?:today|tonight|tomorrow)\b")
HOUR = re.compile(r"\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*([ap])\.?m\b")


def real_date(due_on: date, question: str, today: date) -> date:
    """
    The day that was meant. A small model gets some dates wrong, most often the year. So a day that is
    named is worked out here, and a date more than a year away needs its year in the message.
    """
    asked = CLOCK.sub(" ", re.sub(r"\[\[\w+\]\]", " ", question.lower()))
    named = set(DAY_WORD.findall(asked))
    if len(named) == 1 and not MORE_THAN_A_DAY.search(asked):
        day = named.pop()
        if day not in WEEKDAYS:
            return today + timedelta(days=int(day == "tomorrow"))
        weekday = WEEKDAYS.index(day)
        # "Next Friday" can be either of two.
        if due_on.weekday() == weekday and 0 <= (due_on - today).days < 14:
            return due_on
        return today + timedelta(days=(weekday - today.weekday() - 1) % 7 + 1)
    if (due_on - today).days > 366 and str(due_on.year) not in asked:
        for year in (today.year, today.year + 1):
            try:
                near = due_on.replace(year=year)
            except ValueError:  # February 29th
                continue
            if near >= today:
                return near
    return due_on


def add_left_out(action: AddTask, question: str, today: date) -> None:
    """A small model sometimes forgets the day, the time or the reminder that the person asked for."""
    asked = question.lower()
    if not action.due_on and WHEN.search(asked):
        meant = real_date(today, question, today)
        # Nothing else was worked out when the day is not clear.
        if meant != today or re.search(r"\b(today|tonight)\b", asked):
            action.due_on = meant.isoformat()
    hours = HOUR.findall(asked)
    if action.due_on and not action.due_time and len(hours) == 1:
        hour, minute, half = hours[0]
        action.due_time = f"{int(hour) % 12 + (12 if half == 'p' else 0):02}:{minute or '00'}"
    if action.due_on and re.search(r"\bremind me\b", asked):
        action.remind = True


def read_tail(tail: str, refs: Set[str], known: Set[str], request: AskStreamRequest) -> Dict[str, object]:
    """What comes after "===". Whatever is wrong in it is left out; the answer stands without."""
    start, end = tail.find("{"), tail.rfind("}")
    try:
        found = json.loads(tail[start:end + 1]) if start >= 0 else {}
    except ValueError:
        logger.info("the block after the answer is no JSON")
        found = {}
    if not isinstance(found, dict):
        found = {}
    action = read_action(found.get("action"), refs, request) if request.may_propose else None
    follow_ups: List[str] = []
    asked = found.get("follow_ups")
    for question in asked if isinstance(asked, list) and not action else []:
        text = grounded.tidy(question, refs).strip("- ") if isinstance(question, str) else ""
        if text and text not in follow_ups and not grounded.problems(
            text, refs, MAX_FOLLOW_UP, numbers=known, may_refer=False
        ):
            follow_ups.append(text)
    return {
        "follow_ups": follow_ups[:MAX_FOLLOW_UPS],
        "action": action,
        # The answer speaks of a card that there is not.
        "action_failed": request.may_propose and bool(found.get("action")) and action is None,
    }


def read_action(found: object, refs: Set[str], request: AskStreamRequest) -> Optional[Dict[str, object]]:
    if not isinstance(found, dict):
        return None
    # Left out, null and "" are the same to a model.
    given = {k: v for k, v in found.items() if v not in (None, "", [])}
    for key in ("task", "goal"):
        if isinstance(given.get(key), str):
            given[key] = given[key].strip("[]")
    for key in ("people", "instead_of"):
        if isinstance(given.get(key), list):
            given[key] = [p.strip("[]") for p in given[key] if isinstance(p, str)]
    try:
        action = _ACTION.validate_python(given)
    except ValidationError as exc:
        logger.info(f"no usable action: {exc.error_count()} problems")
        return None
    named = [(ref, "m") for ref in [*getattr(action, "people", []), *getattr(action, "instead_of", [])]]
    named += [(ref, letter) for name, letter in (("task", "t"), ("goal", "g")) if (ref := getattr(action, name, None))]
    if any(ref not in refs or not ref.startswith(letter) for ref, letter in named):
        return None
    if action.kind == "add_task":
        action.title = " ".join(grounded.tidy(action.title, refs).split()).rstrip(".")
        # Who it is about ("call Sara") is not who does it.
        action.people = [ref for ref in action.people if ref not in grounded.refs_in(action.title)]
        if not action.title or any(ref not in refs for ref in grounded.refs_in(action.title)):
            return None
        add_left_out(action, request.question, request.today)
    due = getattr(action, "due_on", None)
    if due:
        try:
            meant = real_date(date.fromisoformat(due), request.question, request.today)
        except ValueError:
            return None
        if meant < request.today:
            return None
        action.due_on = meant.isoformat()
    return action.model_dump()


class _Lines:
    """The lines of one answer. What may go out is in `said`."""

    def __init__(self, refs: Set[str], known: Set[str]):
        self.refs, self.known = refs, known
        self.said: List[str] = []
        # "There are three:" is fine once three are listed below it.
        self.held: List[str] = []
        self.wrong = ""

    def take(self, line: str) -> List[str]:
        line = grounded.tidy(line, self.refs)
        if not line:
            return []
        self.held.append(line)
        cited = set(grounded.refs_in("\n".join([*self.said, *self.held])))
        counted = {str(n) for n in range(len(cited) + 1)}
        text = "\n".join(self.held)
        found = grounded.problems(text, self.refs, MAX_ANSWER, numbers=self.known | counted)
        self.wrong = found[0] if found else ""
        if not found:
            out, self.held = self.held, []
            self.said += out
            if len("\n".join(self.said)) > MAX_ANSWER:
                raise _Refused("it is too long")
            return out
        if any("number" not in problem for problem in found):
            raise _Refused(next(p for p in found if "number" not in p))
        return []

    def end(self) -> None:
        if self.held:
            raise _Refused(self.wrong)


async def answer(request: AskStreamRequest) -> AsyncIterator[Dict[str, object]]:
    """
    {"type": "text", "text": one line} for every line, then one
    {"type": "end", "follow_ups": [...], "action": {...} or None, "complete": bool},
    or {"type": "none"} when no model gave a usable answer.
    """
    gateway = grounded.gateway
    if not gateway.deployments:
        yield {"type": "none"}
        return
    refs = set(request.refs)
    human = _question(request)
    known = grounded.numbers_in(human) | grounded.numbers_in(request.guide)
    for turn in request.history:
        known |= grounded.numbers_in(grounded.REF.sub("", turn.text))
    hard = request.hard
    lines = _Lines(refs, known)
    wrong = ""
    tries = 0
    while tries < 2:
        messages: List[BaseMessage] = [
            SystemMessage(content=_system(request, hard)),
            *((HumanMessage if t.role == "person" else AIMessage)(content=t.text) for t in request.history),
            HumanMessage(content=human),
        ]
        if wrong:
            if lines.said:
                messages.append(AIMessage(content="\n".join(lines.said)))
            messages.append(HumanMessage(content=(GO_ON if lines.said else AGAIN).format(wrong=wrong)))
        try:
            pieces, provider, model = await gateway.stream(
                messages=messages, temperature=0.3, timeout=HARD_TIMEOUT if hard else INTERACTIVE_TIMEOUT,
                prefer_model=get_settings().GROQ_FALLBACK_MODEL if hard else "",
            )
        except Exception as exc:  # every provider exhausted
            logger.error(f"gateway exhausted: {exc}")
            break
        tail: Optional[str] = None
        rest = ""
        handed_on = False
        try:
            async for piece in _with_end(pieces):
                if tail is not None:
                    tail += piece
                    continue
                rest += piece
                while "\n" in rest and tail is None:
                    line, rest = rest.split("\n", 1)
                    if not hard and not lines.said and line.strip().strip("*.") == TOO_HARD:
                        handed_on = True
                        break
                    if TAIL.match(line):
                        tail, rest = f"{line}\n{rest}", ""
                        break
                    for out in lines.take(line):
                        yield {"type": "text", "text": out}
                if handed_on:
                    break
            if handed_on:
                hard = True
                continue
            lines.end()
            if not lines.said:
                raise _Refused("it is empty")
        except _Refused as refused:
            wrong = str(refused)
            lines.held = []
            tries += 1
            logger.info(f"refused: {wrong}")
            continue
        except Exception as exc:  # the provider broke off
            wrong = "the connection was lost"
            lines.held = []
            tries += 1
            logger.warning(f"{provider} broke off: {exc}")
            continue
        finally:
            await pieces.aclose()
        yield {
            "type": "end", "complete": True, "provider": provider, "model": model,
            **read_tail(tail or "", refs, known, request),
        }
        return
    if lines.said:
        yield {"type": "end", "complete": False, "follow_ups": [], "action": None}
    else:
        yield {"type": "none"}


async def _with_end(pieces: AsyncIterator[str]) -> AsyncIterator[str]:
    """The last line ends as well."""
    async for piece in pieces:
        yield piece
    yield "\n"


def _system(request: AskStreamRequest, hard: bool) -> str:
    # What is the same for everybody comes first: providers keep it for the next question.
    return "".join([
        PROMPT, ENDING, ACTIONS.replace("SOME_DAY", (request.today + timedelta(days=2)).isoformat()) if request.may_propose else
        "\n\nYou can only answer: say how the person can make a change themselves.",
        "" if hard else HARDER_RULE,
        DATA_RULES, f"\n\nTHE GUIDE\n{request.guide}" if request.guide else "",
    ])


def _question(request: AskStreamRequest) -> str:
    if request.personal:
        who = "This is a personal workspace: everything in it is the asker's own, whom you call \"you\"."
    elif request.asker:
        who = (f"[[{request.asker}]] asks; \"I\", \"me\" and \"my\" are [[{request.asker}]], "
               "whom you call \"you\".")
    else:
        who = ""
    return (f"FACTS\n{request.facts}\n\nTHE DAYS\n{days(request.today)}\n\n{who}\n"
            f"The last message: {request.question}\n"
            "(Write the whole answer and the follow_ups in the language of that message. End with === and the "
            "JSON" + (", with the action if the message asks for one.)" if request.may_propose else ".)"))
