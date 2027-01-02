"""
Tests for Ask OnTask line by line (zero LLM tokens: the gateway is a stand-in).
"""

import json
from datetime import date
from unittest.mock import patch

import pytest
from httpx import ASGITransport, AsyncClient

from src.app.gateway.gateway import LLMGateway
from src.app.main import app
from src.app.schemas.assistant import AskStreamRequest, Turn
from src.app.services import ask_service, grounded

FACTS = "t1 \"Fix the header\": due Dec 24, 2 days late, on it: m1\nt2 \"Order chairs\": due Dec 27"
REFS = ["t1", "t2", "t3", "g1", "m1", "m2", "a1"]


class FakeGateway:
    """Gives the answers one after the other, in small pieces, and keeps what it was sent."""

    def __init__(self, *answers):
        self.deployments = ["x"]
        self.answers = list(answers)
        self.calls = []

    async def stream(self, messages, temperature, timeout, prefer_model=""):
        self.calls.append((messages, prefer_model))
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer

        async def pieces():
            for at in range(0, len(answer), 7):
                if answer[at:at + 7].startswith("~"):
                    raise ConnectionError("gone")
                yield answer[at:at + 7]

        return pieces(), "Fake", "fake-1"


def request(**over):
    return AskStreamRequest(**{
        "facts": FACTS, "refs": REFS, "question": "What is late?", "asker": "m1", "today": date(2026, 12, 26),
        "guide": "- Leave: [[a1]], \"Leave\".", **over,
    })


async def run(*answers, **over):
    fake = FakeGateway(*answers)
    with patch.object(grounded, "gateway", fake):
        events = [event async for event in ask_service.answer(request(**over))]
    return fake, [e["text"] for e in events if e["type"] == "text"], events[-1]


def tail(**block):
    return "\n===\n" + json.dumps(block)


async def test_an_answer_line_by_line():
    fake, texts, end = await run(
        "**One** is late:\n\n- [t1] blocks the rest" + tail(follow_ups=["What is next?", "And [[t1]]?", "All 99?"])
    )
    assert texts == ["One is late:", "- [[t1]] blocks the rest"]
    assert end["follow_ups"] == ["What is next?"] and end["action"] is None and end["complete"]
    system, human = fake.calls[0][0][0].content, fake.calls[0][0][-1].content
    assert "[[a1]], \"Leave\"" in system and FACTS in human
    assert "Sat 2026-12-26 (today), Sun 2026-12-27" in human


async def test_small_talk_and_no_block():
    _, texts, end = await run("I am fine, thanks! What can I help you with?")
    assert texts == ["I am fine, thanks! What can I help you with?"]
    assert end["follow_ups"] == [] and end["complete"]


async def test_a_number_waits_for_the_list_it_counts():
    _, texts, _ = await run("There are three:\n- [[t1]]\n- [[t2]]\n- [[t3]]" + tail(follow_ups=[]))
    assert len(texts) == 4


async def test_goes_on_after_the_last_good_line():
    fake, texts, end = await run("[[t1]] is late.\nIt needs 99 hours." + tail(), "It is on [[m1]]." + tail())
    assert texts == ["[[t1]] is late.", "It is on [[m1]]."] and end["complete"]
    again = fake.calls[1][0]
    assert again[-2].content == "[[t1]] is late." and "99 is not in the facts" in again[-1].content


@pytest.mark.parametrize("bad", ["[[t9]] is late.", "Ask her.", "It needs 99 hours.", "", "ok\n~~~~~~~~~~~~~~~~"])
async def test_a_bad_line_never_goes_out(bad):
    fake, texts, end = await run(bad, bad)
    assert len(fake.calls) == 2
    assert not any(text in bad.split("\n") and text != "ok" for text in texts)
    assert end == {"type": "none"} or end["complete"] is False


async def test_none_when_every_provider_is_down():
    assert (await run(RuntimeError("down")))[2] == {"type": "none"}


async def test_the_larger_model():
    fake, texts, _ = await run("HARDER", "[[t1]] first.")
    assert [bool(prefer) for _, prefer in fake.calls] == [False, True] and texts == ["[[t1]] first."]
    fake, _, _ = await run("[[t1]] first.", hard=True)
    assert fake.calls[0][1] and "HARDER" not in fake.calls[0][0][0].content


async def test_the_conversation():
    fake, _, _ = await run("Yes.", history=[Turn(role="person", text="Is it done?"), Turn(role="assistant", text="No.")])
    assert [m.content for m in fake.calls[0][0][1:3]] == ["Is it done?", "No."]


@pytest.mark.parametrize("action, read", [
    ({"kind": "add_task", "title": "Call m2.", "due_on": "2026-12-28", "remind": True, "people": ["[[m1]]", "m2"], "goal": ""},
     {"title": "Call [[m2]]", "due_on": "2026-12-28", "remind": True, "people": ["m1"], "goal": None}),
    ({"kind": "change_date", "task": "[[t1]]", "due_on": "2026-12-26"}, {"task": "t1", "due_on": "2026-12-26"}),
    ({"kind": "assign", "task": "t1", "people": ["m2"]}, {"people": ["m2"], "instead_of": []}),
    ({"kind": "finish", "task": "t2"}, {"task": "t2"}),
])
async def test_an_action(action, read):
    _, _, end = await run("Here it is. Check it." + tail(follow_ups=["More?"], action=action))
    assert read.items() <= end["action"].items()
    assert end["follow_ups"] == [] and end["action_failed"] is False


# Today is Saturday, December 26th 2026.
@pytest.mark.parametrize("question, written, meant", [
    ("Remind me to call [[m2]] on Friday at 3pm", "2029-01-05", "2027-01-01"),
    ("Remind me on Friday", "2027-01-01", "2027-01-01"),
    ("Remind me next Friday", "2027-01-08", "2027-01-08"),
    ("Move it to Saturday", "2027-02-02", "2027-01-02"),
    ("Remind me tomorrow at 9:30", "2026-12-28", "2026-12-27"),
    ("Do it today", "2027-12-26", "2026-12-26"),
    ("Friday the 15th of January", "2027-01-15", "2027-01-15"),
    ("Friday in two weeks", "2027-01-15", "2027-01-15"),
    ("Move the Monday report to tomorrow", "2026-12-27", "2026-12-27"),
    ("By Jan 12", "2029-01-12", "2027-01-12"),
    ("By June 1, 2029", "2029-06-01", "2029-06-01"),
    ("Move the Monday report to the end of January", "2027-01-31", "2027-01-31"),
])
async def test_the_day_that_was_meant(question, written, meant):
    action = {"kind": "change_date", "task": "t1", "due_on": written}
    _, _, end = await run("Here it is." + tail(action=action), question=question)
    assert end["action"]["due_on"] == meant


@pytest.mark.parametrize("question, day, time, remind", [
    ("Remind me to call the printer on Friday at 3pm", "2027-01-01", "15:00", True),
    ("Remind me to call the printer tomorrow at 12:30 am", "2026-12-27", "00:30", True),
    ("Add a task for today: call the printer", "2026-12-26", None, False),
    ("Add a task: write the Friday report", None, None, False),
    ("Add a task: call the printer on Friday the 15th", None, None, False),
    ("Add a task: call the printer", None, None, False),
])
async def test_a_day_the_model_left_out_is_added(question, day, time, remind):
    action = {"kind": "add_task", "title": "Call the printer"}
    _, _, end = await run("Here it is." + tail(action=action), question=question)
    assert (end["action"]["due_on"], end["action"]["due_time"], end["action"]["remind"]) == (day, time, remind)


@pytest.mark.parametrize("action", [
    {"kind": "delete_task", "task": "t1"},
    {"kind": "finish", "task": "t9"},
    {"kind": "finish", "task": "g1"},
    {"kind": "assign", "task": "t1", "people": ["t2"]},
    {"kind": "assign", "task": "t1", "people": []},
    {"kind": "assign", "task": "t1", "people": ["m2"], "instead_of": ["t2"]},
    {"kind": "change_date", "task": "t1", "due_on": "2026-12-25"},
    {"kind": "change_date", "task": "t1", "due_on": "2027-02-30"},
    {"kind": "add_task", "title": " "},
    {"kind": "add_task", "title": "Call [[m9]]"},
    "finish t1",
])
async def test_no_such_action(action):
    _, texts, end = await run("Here it is." + tail(action=action))
    assert texts == ["Here it is."] and end["action"] is None and end["action_failed"] is True


async def test_no_action_for_who_can_not_be_shown_one():
    fake, _, end = await run("Done." + tail(action={"kind": "finish", "task": "t1"}), may_propose=False)
    assert end["action"] is None and "add_task" not in fake.calls[0][0][0].content


async def test_over_http():
    body = request().model_dump(mode="json")
    with patch.object(grounded, "gateway", FakeGateway("Fine.\n" + "=== {\"follow_ups\": [\"Next?\"]}")):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://x") as client:
            response = await client.post("/api/ask/stream", json=body)
    lines = [json.loads(line) for line in response.text.splitlines()]
    assert lines[0] == {"type": "text", "text": "Fine."} and lines[1]["follow_ups"] == ["Next?"]


# ── the gateway ─────────────────────────────────────────────────────────────


class Chunk:
    def __init__(self, content):
        self.content = content


def chat_model(says):
    class Fake:
        def __init__(self, model, **_):
            self.model = model

        async def astream(self, _messages):
            for text in says(self.model):
                if isinstance(text, Exception):
                    raise text
                yield Chunk(text)

    return patch("src.app.gateway.gateway.ChatOpenAI", Fake)


def gateway(*models):
    from src.app.gateway.deployment import ProviderDeployment
    with patch.object(LLMGateway, "_load_deployments_from_config"):
        made = LLMGateway()
    made.deployments = [ProviderDeployment(m, "x", "k", None, m) for m in models]
    return made


async def test_stream_falls_back_until_the_first_piece():
    with chat_model(lambda m: [Exception("503")] if m == "a" else ["", "Hel", "lo"]):
        pieces, name, _ = await gateway("a", "b").stream([])
        assert [p async for p in pieces] == ["Hel", "lo"] and name == "b"


async def test_stream_prefers_a_model_and_raises_when_it_breaks_off():
    with chat_model(lambda m: [m, Exception("gone")]):
        pieces, name, _ = await gateway("a", "b").stream([], prefer_model="b")
        assert name == "b" and await anext(pieces) == "b"
        with pytest.raises(Exception, match="gone"):
            await anext(pieces)
