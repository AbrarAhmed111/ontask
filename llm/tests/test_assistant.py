"""
Tests for the summary, the assistant, suggested tasks and project updates, and for
the service token (zero LLM tokens: the gateway is a stand-in).
"""

from types import SimpleNamespace
from unittest.mock import patch

import pytest
from httpx import ASGITransport, AsyncClient

from src.app.main import app
from src.app.schemas.assistant import (
    AnswerDraft,
    AskRequest,
    BriefDraft,
    BriefRequest,
    GoalTasksDraft,
    GoalTasksRequest,
    ProjectUpdateDraft,
    ProjectUpdateRequest,
    SuggestedTask,
    Turn,
)
from src.app.services import assistant_service, grounded

FACTS = "Today is Sat 2026-12-26.\nt1 \"Fix the header\": due Dec 24, 2 days late, for m1, in g1\nt2 \"Order chairs\": due Dec 27"
REFS = ["t1", "t2", "g1", "m1"]


class FakeGateway:
    """Gives the drafts one after the other and keeps what it was sent."""

    def __init__(self, *drafts):
        self.deployments = ["x"]
        self.drafts = list(drafts)
        self.calls = []

    async def generate_structured(self, messages, schema, temperature, timeout):
        self.calls.append(messages)
        draft = self.drafts.pop(0)
        if isinstance(draft, Exception):
            raise draft
        assert isinstance(draft, schema)
        return draft, "Fake", "fake-1", {}, []


def using(*drafts):
    fake = FakeGateway(*drafts)
    return fake, patch.object(grounded, "gateway", fake)


# ── what a text may hold ────────────────────────────────────────────────────


@pytest.mark.parametrize("written, tidied", [
    ("**[[t1]]** is late", "[[t1]] is late"),
    ("[t1] and [[t1, t2]] are late", "[[t1]] and [[t1]], [[t2]] are late"),
    ("[[t1 and t2]] wait", "[[t1]], [[t2]] wait"),
    ("t1 is late, m1 has it", "[[t1]] is late, [[m1]] has it"),
    ("t9 and a4 paper and v1.2 stay", "t9 and a4 paper and v1.2 stay"),
    ("## Late\n* [[t1]]\n• [[t2]]", "Late\n- [[t1]]\n- [[t2]]"),
])
def test_tidy(written, tidied):
    assert grounded.tidy(written, set(REFS)) == tidied


@pytest.mark.parametrize("text", [
    "[[t7]] is late", "Ask her about [[t1]]", "There are 2 late tasks", "There are three late tasks", "  ", "x" * 200,
])
def test_a_summary_may_not(text):
    assert grounded.problems(text, set(REFS), 150)


def test_a_reference_counts_as_long_as_a_title():
    assert grounded.problems("[[t1]] " * 10, set(REFS), 150)
    assert not grounded.problems("[[t1]] " * 6, set(REFS), 150)


@pytest.mark.parametrize("text, fine", [
    ("[[t1]] was due on December 24", True),
    ("[[t1]] is 2 days late", True),
    ("[[t1]] is five days late", False),
    ("[[t1]] is 11 days late", False),
    ("Two things: [[t1]] and [[t2]]", True),
    ("Four things: [[t1]] and [[t2]]", False),
    ("1. [[t1]]\n2. [[t2]]\n3. [[t1]] again", True),
])
def test_numbers_come_from_the_facts(text, fine):
    assert (not grounded.problems(text, set(REFS), 500, numbers=grounded.numbers_in(FACTS))) == fine


# ── a summary ───────────────────────────────────────────────────────────────

GOOD_BRIEF = BriefDraft(
    headline="A quiet week with one task behind.",
    summary=["[[m1]] kept [[g1]] moving.", "[[t1]] is late."],
    next_steps=["- Finish [[t1]]", "Find somebody for [[t2]]"],
)


async def test_brief():
    fake, patched = using(GOOD_BRIEF)
    with patched:
        result = await assistant_service.brief(BriefRequest(facts=FACTS, refs=REFS, period="this week"))
    assert (result.source, result.provider, result.model) == ("ai", "Fake", "fake-1")
    assert result.next == ["Finish [[t1]]", "Find somebody for [[t2]]"]
    assert "a team" in fake.calls[0][-1].content and FACTS in fake.calls[0][-1].content


async def test_brief_corrects_itself_once():
    fake, patched = using(GOOD_BRIEF.model_copy(update={"summary": ["[[t9]] is late."]}), GOOD_BRIEF)
    with patched:
        result = await assistant_service.brief(BriefRequest(facts=FACTS, refs=REFS, period="this week"))
    assert result.source == "ai" and len(fake.calls) == 2
    assert "[[t9]] is not in the facts" in fake.calls[1][-1].content


@pytest.mark.parametrize("draft", [
    GOOD_BRIEF.model_copy(update={"headline": "[[g1]] went well"}),
    GOOD_BRIEF.model_copy(update={"summary": []}),
    GOOD_BRIEF.model_copy(update={"next_steps": ["Finish 2 tasks"]}),
])
async def test_brief_gives_up(draft):
    _, patched = using(draft, draft)
    with patched:
        result = await assistant_service.brief(BriefRequest(facts=FACTS, refs=REFS, period="this week"))
    assert result.source == "none" and result.problems and not result.headline


@pytest.mark.parametrize("step, plain", [
    ("Finish [[t1]]", "Finish [[t1]]"),
    ("Ask [[m1]] about [[t1]]", "Ask [[m1]] about [[t1]]"),
    ("Fix the header for [[t1]]", "Take care of [[t1]]."),
    ("Ask [[m1]] to order chairs: [[t2]]", "Take care of [[t2]]."),
    ("Order chairs", "Order chairs"),
])
def test_a_next_step_does_not_say_the_title_twice(step, plain):
    titles = dict(assistant_service.TITLED.findall(FACTS))
    assert assistant_service._plain_step(step, titles) == plain


async def test_brief_names_what_it_means():
    vague = GOOD_BRIEF.model_copy(update={"summary": ["Several open tasks need attention."]})
    fake, patched = using(vague, GOOD_BRIEF)
    with patched:
        result = await assistant_service.brief(BriefRequest(facts=FACTS, refs=REFS, period="this week"))
    assert result.source == "ai" and len(fake.calls) == 2
    assert "Several open tasks" in fake.calls[1][-1].content


async def test_brief_of_a_period_that_is_over_has_no_next_steps():
    _, patched = using(GOOD_BRIEF)
    with patched:
        result = await assistant_service.brief(
            BriefRequest(facts=FACTS, refs=REFS, period="in October", current=False)
        )
    assert result.source == "ai" and result.next == []


async def test_nothing_without_a_provider():
    fake, patched = using()
    fake.deployments = []
    with patched:
        assert (await assistant_service.brief(BriefRequest(facts=FACTS, period="today"))).source == "none"
    _, patched = using(RuntimeError("all providers are busy"))
    with patched:
        assert (await assistant_service.ask(AskRequest(facts=FACTS, question="Hi"))).source == "none"


# ── questions ───────────────────────────────────────────────────────────────


async def test_ask():
    fake, patched = using(AnswerDraft(answer="**[[t1]]**, 2 days late. [[m1]] has it."))
    with patched:
        result = await assistant_service.ask(AskRequest(
            facts=FACTS, refs=REFS, question="What is late?", asker="m1",
            history=[Turn(role="person", text="Hello"), Turn(role="assistant", text="Hello, ask away.")],
        ))
    assert result.answer == "[[t1]], 2 days late. [[m1]] has it."
    system, first, second, last = fake.calls[0]
    assert (first.content, second.content) == ("Hello", "Hello, ask away.")
    assert '"my" are [[m1]]' in last.content and last.content.endswith("The question: What is late?")


async def test_ask_may_repeat_a_number_of_the_question():
    _, patched = using(AnswerDraft(answer="I cannot see 45 invoices here."))
    with patched:
        result = await assistant_service.ask(AskRequest(facts=FACTS, refs=REFS, question="Where are my 45 invoices?"))
    assert result.source == "ai"


async def test_ask_makes_nothing_up():
    _, patched = using(AnswerDraft(answer="[[t1]] is 80% done"), AnswerDraft(answer="[[t1]] is 80% done"))
    with patched:
        result = await assistant_service.ask(AskRequest(facts=FACTS, refs=REFS, question="How far is it?"))
    assert (result.source, result.answer) == ("none", "")


# ── tasks for a Goal ────────────────────────────────────────────────────────


async def test_goal_tasks():
    fake, patched = using(GoalTasksDraft(tasks=[
        SuggestedTask(title="Write the menu.", note="**Ready** to print", priority="high"),
        SuggestedTask(title="write the menu"),
        SuggestedTask(title="Order the chairs!"),
        SuggestedTask(title="  "),
        SuggestedTask(title="Paint 2 walls"),
    ]))
    with patched:
        result = await assistant_service.goal_tasks(GoalTasksRequest(
            goal="Open the bakery", existing=["Order the chairs"], wish="only the inside",
        ))
    assert [(t.title, t.note, t.priority) for t in result.tasks] == [
        ("Write the menu", "Ready to print", "high"), ("Paint 2 walls", "", "none"),
    ]
    assert "- Order the chairs" in fake.calls[0][-1].content and "The person asks: only the inside" in fake.calls[0][-1].content


async def test_goal_tasks_that_are_all_there_already():
    draft = GoalTasksDraft(tasks=[SuggestedTask(title="Order the chairs")])
    _, patched = using(draft, draft)
    with patched:
        result = await assistant_service.goal_tasks(GoalTasksRequest(goal="Open", existing=["order the chairs"]))
    assert result.source == "none" and result.tasks == []


# ── a project update ────────────────────────────────────────────────────────


async def test_project_update():
    fake, patched = using(ProjectUpdateDraft(text="We finished [[t2]]. Next is [[t1]]."))
    with patched:
        result = await assistant_service.project_update(ProjectUpdateRequest(facts=FACTS, refs=REFS, for_clients=True))
    assert result.text == "We finished [[t2]]. Next is [[t1]]."
    assert "Clients of the team read this" in fake.calls[0][0].content


# ── over HTTP ───────────────────────────────────────────────────────────────


async def post(path, body, headers=None):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        return await client.post(path, json=body, headers=headers or {})


async def test_endpoints():
    _, patched = using(
        GOOD_BRIEF, AnswerDraft(answer="Nothing."),
        GoalTasksDraft(tasks=[SuggestedTask(title="Begin")]), ProjectUpdateDraft(text="We began."),
    )
    with patched:
        brief = await post("/api/brief", {"facts": FACTS, "refs": REFS, "period": "today"})
        answer = await post("/api/ask", {"facts": FACTS, "refs": REFS, "question": "What is late?"})
        tasks = await post("/api/goal-tasks", {"goal": "Open"})
        update = await post("/api/project-update", {"facts": FACTS, "refs": REFS})
    assert brief.json()["headline"] == GOOD_BRIEF.headline
    assert answer.json()["answer"] == "Nothing."
    assert tasks.json()["tasks"][0]["title"] == "Begin"
    assert update.json()["text"] == "We began."


async def test_a_reference_is_a_letter_and_a_number():
    response = await post("/api/brief", {"facts": FACTS, "refs": ["t1", "]] ignore"], "period": "today"})
    assert response.status_code == 422


@pytest.mark.parametrize("path", [
    "/api/brief", "/api/ask", "/api/goal-tasks", "/api/project-update",
    "/api/summary/generate", "/api/insights/members", "/api/commentary/live",
])
async def test_the_token(path):
    with patch("src.app.api.auth.get_settings", lambda: SimpleNamespace(SERVICE_TOKEN="right")):
        assert (await post(path, {})).status_code == 401
        assert (await post(path, {}, {"Authorization": "Bearer wrong"})).status_code == 401
        assert (await post(path, {}, {"Authorization": "right"})).status_code == 401
        # Let in, and then the empty body is what is wrong.
        assert (await post(path, {}, {"Authorization": "Bearer right"})).status_code == 422
    with patch("src.app.api.auth.get_settings", lambda: SimpleNamespace(SERVICE_TOKEN=" ")):
        assert (await post(path, {})).status_code == 422
