"""
Tests for the playful commentary endpoints (zero LLM tokens: the gateway is mocked).
"""

from unittest.mock import AsyncMock, patch

import pytest
from httpx import ASGITransport, AsyncClient

from src.app.main import app
from src.app.schemas.insights import (
    InsightDraftItem,
    InsightsDraft,
    InsightsRequest,
    LiveCommentDraftItem,
    LiveCommentsDraft,
    LiveCommentsRequest,
    LiveMoment,
    MemberStats,
)
from src.app.services import insights_service

GATEWAY = "src.app.services.insights_service.gateway"


@pytest.fixture
def anyio_backend():
    return "asyncio"


def _request():
    return InsightsRequest(
        workspace_name="Devwebies",
        period_label="this week",
        members=[
            MemberStats(
                user_id="u-abrar", display_name="Abrar Ahmed", focus_level="heavy",
                completed_level="heavy", top_completions=True, top_focus=True,
                completed_titles=["Fix login"],
            ),
            MemberStats(
                user_id="u-araysh", display_name="Araysh Khan", focus_level="steady",
                parallel_level="very_heavy",
            ),
        ],
    )


def _usage():
    return {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}


class FakeGateway:
    def __init__(self, drafts):
        self.deployments = ["x"]
        self.generate_structured = AsyncMock(
            side_effect=[(d, "Fake", "fake-1", _usage(), []) for d in drafts]
        )


@pytest.mark.anyio
async def test_insights_substitute_names_and_map_users():
    fake = FakeGateway([InsightsDraft(insights=[
        InsightDraftItem(ref="m1", kind="praise", text="[[m1]] is performing really great these days!"),
        InsightDraftItem(ref="m2", kind="workload", text="[[m2]] is handling a lot of pressure, lend a hand?"),
    ])])
    with patch(GATEWAY, fake):
        result = await insights_service.generate_insights(_request())
    assert result.source == "ai"
    assert [i.text for i in result.insights] == [
        "Abrar is performing really great these days!",
        "Araysh is handling a lot of pressure, lend a hand?",
    ]
    assert [i.user_id for i in result.insights] == ["u-abrar", "u-araysh"]


@pytest.mark.anyio
@pytest.mark.parametrize("bad", [
    "[[m3]] is great",                       # unknown person
    "[[m1]] finished 5 tasks",               # a number
    "[[m1]] did three things",               # a spelled number
    "[[m1]] is great, he rocks",             # a pronoun
    "Abrar is great",                        # fine text, but see below: no ref is ok
])
async def test_insight_validation_rejects_rule_breakers(bad):
    problems = insights_service._problems(bad, {"m1": "u", "m2": "v"}, 160)
    if bad == "Abrar is great":
        assert problems == []
    else:
        assert problems


@pytest.mark.anyio
async def test_insights_retry_then_fall_back_to_rules():
    bad = InsightsDraft(insights=[InsightDraftItem(ref="m1", kind="praise", text="[[m1]] closed 9 tasks")])
    fake = FakeGateway([bad, bad])
    with patch(GATEWAY, fake):
        result = await insights_service.generate_insights(_request())
    assert fake.generate_structured.await_count == 2
    assert result.source == "rules"
    assert result.insights
    assert all("[[" not in i.text for i in result.insights)


def test_rule_insights_praise_top_and_support_heavy_workload():
    lines = insights_service.rule_insights(_request())
    kinds = {(i.user_id, i.kind) for i in lines}
    assert ("u-abrar", "praise") in kinds
    assert ("u-araysh", "workload") in kinds


def test_names_disambiguate_shared_first_names():
    names = insights_service._names_for([("m1", "Ali Khan"), ("m2", "Ali Raza"), ("m3", "Iqra")])
    assert names == {"m1": "Ali Khan", "m2": "Ali Raza", "m3": "Iqra"}


def _moments():
    return LiveCommentsRequest(workspace_name="Devwebies", moments=[
        LiveMoment(key="k1", user_id="u-abrar", display_name="Abrar Ahmed", moment="completed",
                   task_title="Fix login", on_a_roll=True),
        LiveMoment(key="k2", user_id="u-iqra", display_name="Iqra", moment="break"),
    ])


@pytest.mark.anyio
async def test_live_comments_keep_good_lines_and_replace_bad_ones():
    fake = FakeGateway([LiveCommentsDraft(comments=[
        LiveCommentDraftItem(key="k1", text="Wow, [[m1]] just completed \"Fix login\" and is going for another!"),
        # names the other person: replaced by the rule line
        LiveCommentDraftItem(key="k2", text="[[m1]] says [[m2]] is resting"),
    ])])
    with patch(GATEWAY, fake):
        result = await insights_service.generate_live_comments(_moments())
    by_key = {c.key: c for c in result.comments}
    assert by_key["k1"].source == "ai"
    assert by_key["k1"].text.startswith("Wow, Abrar just completed")
    assert by_key["k2"].source == "rules"
    assert "Iqra" in by_key["k2"].text


@pytest.mark.anyio
async def test_live_comments_without_any_provider_use_rules():
    fake = FakeGateway([])
    fake.deployments = []
    with patch(GATEWAY, fake):
        result = await insights_service.generate_live_comments(_moments())
    assert [c.source for c in result.comments] == ["rules", "rules"]
    assert "Abrar" in result.comments[0].text


@pytest.mark.anyio
async def test_endpoints_are_mounted():
    fake = FakeGateway([])
    fake.deployments = []
    with patch(GATEWAY, fake):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            r1 = await client.post("/api/insights/members", json=_request().model_dump())
            r2 = await client.post("/api/commentary/live", json=_moments().model_dump())
    assert r1.status_code == 200 and r1.json()["source"] == "rules"
    assert r2.status_code == 200 and len(r2.json()["comments"]) == 2
