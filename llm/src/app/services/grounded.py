"""
Checked writing: ask a model for a small structured draft, check it against the
facts it was given, let it correct itself once, and otherwise return nothing.

Everything a text may point at reaches the model as a reference the caller made up
(t1 a task, g1 a Goal, p1 a Project, m1 a person) and comes back as [[t1]]. The
caller swaps in titles, names and links, so a model cannot misspell one, invent one
or learn who somebody is.
"""

import json
import logging
import re
from typing import Callable, Iterable, List, Optional, Sequence, Set, Tuple, Type, TypeVar

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage
from pydantic import BaseModel

from src.app.gateway.gateway import INTERACTIVE_TIMEOUT
from src.app.services.insights_service import PRONOUN_PATTERN
from src.app.services.summary_service import gateway

logger = logging.getLogger("Grounded")

DraftT = TypeVar("DraftT", bound=BaseModel)

REF = re.compile(r"\[\[([a-z]\d+)\]\]")
# "[[t1, t2]]", "[t1]" and "(t1)": what models write when they are nearly right.
NEARLY_REFS = re.compile(r"\[{1,2}\s*([a-z]\d+(?:\s*(?:,|;|and)\s*\[*[a-z]\d+\]*)*)\s*\]{1,2}")
ONE_REF = re.compile(r"[a-z]\d+")
BARE_REF = re.compile(r"(?<![\w\[#/.-])([a-z]\d+)(?![\w\]]|[-.]\w)")

COUNT_WORDS = {
    "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9,
    "ten": 10, "eleven": 11, "twelve": 12, "fifteen": 15, "twenty": 20, "thirty": 30,
    "forty": 40, "fifty": 50, "hundred": 100, "dozen": 12,
}
COUNT_WORD = re.compile(r"\b(" + "|".join(COUNT_WORDS) + r")\b", re.IGNORECASE)
NUMBER = re.compile(r"\d+(?:[.,]\d+)*")

# How long a title or a name is taken to be: the real one is not known here.
REF_LENGTH = 22


def tidy(text: str, refs: Set[str]) -> str:
    """Plain text with every reference written as [[t1]]."""
    text = (text or "").replace("**", "").replace("__", "").replace("`", "")
    text = re.sub(r"^#+\s*", "", text, flags=re.MULTILINE)
    text = re.sub(r"^\s*[*•]\s+", "- ", text, flags=re.MULTILINE)
    text = NEARLY_REFS.sub(lambda m: ", ".join(f"[[{r}]]" for r in ONE_REF.findall(m.group(1))), text)
    text = BARE_REF.sub(lambda m: f"[[{m.group(1)}]]" if m.group(1) in refs else m.group(0), text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def refs_in(text: str) -> List[str]:
    return REF.findall(text)


def numbers_in(text: str) -> Set[str]:
    """Every figure, also the parts of a date or a time: 2026-12-04 gives 2026, 12 and 4."""
    found = set()
    for number in NUMBER.findall(text):
        for part in [number, *re.split(r"[.,]", number)]:
            found.add(part.lstrip("0") or "0")
    return found


def problems(
    text: str,
    refs: Set[str],
    max_chars: int,
    numbers: Optional[Set[str]] = None,
    may_refer: bool = True,
) -> List[str]:
    """What is wrong with a text. `numbers`: the ones it may state; none at all when None."""
    if not text.strip():
        return ["it is empty"]
    found = []
    cited = refs_in(text)
    unknown = [r for r in cited if r not in refs]
    if unknown:
        found.append(f"[[{unknown[0]}]] is not in the facts")
    if cited and not may_refer:
        found.append("it contains a reference")
    if PRONOUN_PATTERN.search(text):
        found.append("it uses he/she/him/her/his")
    plain = REF.sub("", text)
    # The numbers of a numbered list are nobody's claim.
    plain = re.sub(r"^\s*\d+[.)]\s", "", plain, flags=re.MULTILINE)
    if numbers is None:
        stated = NUMBER.search(plain) or COUNT_WORD.search(plain)
        if stated:
            found.append(f"it states a number ({stated.group(0)})")
    else:
        # Counting what the text itself lists is fine.
        counted = {str(n) for n in range(len(set(cited)) + 1)}
        claimed = numbers_in(plain) | {str(COUNT_WORDS[w.lower()]) for w in COUNT_WORD.findall(plain)}
        made_up = sorted(claimed - numbers - counted)
        if made_up:
            found.append(f"the number {made_up[0]} is not in the facts")
    length = len(REF.sub("x" * REF_LENGTH, text))
    if length > max_chars:
        found.append(f"it is longer than {max_chars} characters")
    return found


async def write(
    system: str,
    human: str,
    schema: Type[DraftT],
    check: Callable[[DraftT], Tuple[object, List[str]]],
    temperature: float,
    history: Sequence[BaseMessage] = (),
) -> Tuple[Optional[object], str, str, List[str]]:
    """
    (result, provider, model, problems). `check` turns a draft into the result and a
    list of what is wrong with it. None when no model gave a usable answer in two tries.
    """
    if not gateway.deployments:
        return None, "none", "none", ["no provider is configured"]
    messages: List[BaseMessage] = [SystemMessage(content=system), *history, HumanMessage(content=human)]
    wrong: List[str] = []
    for _ in range(2):
        try:
            draft, provider, model, _usage, _events = await gateway.generate_structured(
                messages=messages, schema=schema, temperature=temperature, timeout=INTERACTIVE_TIMEOUT,
            )
        except Exception as exc:  # every provider exhausted
            logger.error(f"{schema.__name__}: gateway exhausted: {exc}")
            return None, "none", "none", wrong
        result, wrong = check(draft)
        if not wrong:
            return result, provider, model, []
        logger.info(f"{schema.__name__}: refused: {wrong}")
        messages = [
            *messages,
            AIMessage(content=json.dumps(draft.model_dump(), ensure_ascii=False)),
            HumanMessage(content=(
                "That breaks the rules: " + "; ".join(wrong) + ". Write all of it again and keep to the rules."
            )),
        ]
    return None, "none", "none", wrong


def clean_lines(lines: Iterable[str], refs: Set[str], most: int) -> List[str]:
    return [line for line in (tidy(line, refs).lstrip("- ").strip() for line in lines) if line][:most]
