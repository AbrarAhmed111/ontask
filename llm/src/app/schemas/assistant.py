"""
Schemas for the summary of a period, the assistant, suggested tasks and drafted
project updates (services/assistant_service.py).

The caller (the OnTask Next.js backend) gathers every fact and writes it down as
text with references: t1 a task, g1 a Goal, p1 a Project, m1 a person. It keeps the
table of what they stand for; people's names are not sent at all. Texts come back
with [[t1]] in them. `source` is "none" when no model gave a usable answer: what to
show then is the caller's business.
"""

from typing import Annotated, List, Literal, Optional

from pydantic import BaseModel, Field, StringConstraints

Ref = Annotated[str, StringConstraints(pattern=r"^[a-z]\d{1,4}$")]
Source = Literal["ai", "none"]


class Grounded(BaseModel):
    facts: str = Field(min_length=1, max_length=80_000)
    refs: List[Ref] = Field(default_factory=list, max_length=600)


class Written(BaseModel):
    source: Source
    provider: str = "none"
    model: str = "none"
    # Why the last try was refused.
    problems: List[str] = Field(default_factory=list)


# ── a summary of a period ───────────────────────────────────────────────────


class BriefRequest(Grounded):
    # "this week", "last week", "on Mon Dec 14"...
    period: str = Field(min_length=1, max_length=60)
    personal: bool = False
    # Whether the facts say how things stand now; without that there is nothing to do next.
    current: bool = True


class BriefDraft(BaseModel):
    """What the model must return."""

    headline: str = Field(description="One sentence, at most 12 words, without references.")
    summary: List[str] = Field(description="Two to four sentences, one per item.")
    next_steps: List[str] = Field(
        default_factory=list, description="Up to three things to do next, one per item. Empty if there is nothing."
    )


class BriefResponse(Written):
    headline: str = ""
    summary: List[str] = Field(default_factory=list)
    next: List[str] = Field(default_factory=list)


# ── questions ───────────────────────────────────────────────────────────────


class Turn(BaseModel):
    role: Literal["person", "assistant"]
    text: str = Field(min_length=1, max_length=4000)


class AskRequest(Grounded):
    question: str = Field(min_length=1, max_length=600)
    # Who asks, as a reference; "me" and "my" are theirs.
    asker: Optional[Ref] = None
    personal: bool = False
    history: List[Turn] = Field(default_factory=list, max_length=8)


class AnswerDraft(BaseModel):
    """What the model must return."""

    answer: str = Field(description="The answer, in plain text. Lists as lines starting with '- '.")


class AskResponse(Written):
    answer: str = ""


# ── tasks for a Goal ────────────────────────────────────────────────────────


class GoalTasksRequest(BaseModel):
    goal: str = Field(min_length=1, max_length=300)
    description: str = Field(default="", max_length=4000)
    # The Project it belongs to and the idea it came from, if any.
    background: str = Field(default="", max_length=4000)
    existing: List[str] = Field(default_factory=list, max_length=200)
    # What the person added to the request, e.g. "only the design part".
    wish: str = Field(default="", max_length=300)
    personal: bool = False


class SuggestedTask(BaseModel):
    title: str = Field(description="Starts with a verb, at most 10 words.")
    note: str = Field(default="", description="One short sentence on what done looks like.")
    priority: Literal["none", "low", "medium", "high"] = "none"


class GoalTasksDraft(BaseModel):
    """What the model must return."""

    tasks: List[SuggestedTask] = Field(description="Three to eight tasks, in the order they should be done.")


class GoalTasksResponse(Written):
    tasks: List[SuggestedTask] = Field(default_factory=list)


# ── a project update ────────────────────────────────────────────────────────


class ProjectUpdateRequest(Grounded):
    # Clients read it: nothing about what goes on inside the team.
    for_clients: bool = False


class ProjectUpdateDraft(BaseModel):
    """What the model must return."""

    text: str = Field(description="The update: two to five sentences, plain text.")


class ProjectUpdateResponse(Written):
    text: str = ""
