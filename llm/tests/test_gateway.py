"""
Unit tests for Multi-Provider LLM Gateway.
Tests primary success, 429 quota fallback, 404 model not found fallback, cooldowns,
exhausted failover, and structured-output generation. Completely mocked (0 real API
tokens consumed).
"""

import pytest
from unittest.mock import patch, MagicMock, AsyncMock
from pydantic import BaseModel
from langchain_core.messages import HumanMessage, AIMessage

from src.app.gateway import LLMGateway, ProviderDeployment, ErrorClassifier

# NOTE: patch this exact dotted path -- it's where `gateway.py` actually binds the
# `ChatOpenAI` name at import time. `pyproject.toml`'s pythonpath is deliberately just
# "." (not also "src") so "src.app.gateway.gateway" is the ONLY module identity this
# file is ever loaded under; patching any other spelling would silently miss.
GATEWAY_MODULE = "src.app.gateway.gateway"


class _EchoSchema(BaseModel):
    text: str


@pytest.fixture
def mock_gateway():
    """Returns an LLMGateway with two synthetic provider deployments."""
    gw = LLMGateway(max_attempts=5, cooldown_seconds=60)
    gw.deployments = [
        ProviderDeployment(
            name="Primary Mock Provider",
            provider="mock_primary",
            api_key="test-key-1",
            base_url="https://mock.primary.ai/v1",
            default_model="mock-fast-model",
            cooldown_seconds=60,
        ),
        ProviderDeployment(
            name="Fallback Mock Provider",
            provider="mock_fallback",
            api_key="test-key-2",
            base_url="https://mock.fallback.ai/v1",
            default_model="mock-fallback-model",
            cooldown_seconds=60,
        ),
    ]
    return gw


@pytest.mark.asyncio
async def test_gateway_primary_success(mock_gateway):
    """Verify successful response on the primary deployment."""
    mock_ai_resp = AIMessage(
        content="This is a successful mock response.",
        usage_metadata={"input_tokens": 10, "output_tokens": 8, "total_tokens": 18},
    )

    with patch(f"{GATEWAY_MODULE}.ChatOpenAI") as mock_chat_cls:
        instance = MagicMock()
        instance.ainvoke = AsyncMock(return_value=mock_ai_resp)
        mock_chat_cls.return_value = instance

        messages = [HumanMessage(content="Hello")]
        reply, provider, model, usage, status_events = await mock_gateway.generate(messages)

        assert reply == "This is a successful mock response."
        assert provider == "Primary Mock Provider"
        assert model == "mock-fast-model"
        assert usage["total_tokens"] == 18
        assert len(status_events) == 0


@pytest.mark.asyncio
async def test_gateway_fallback_on_429_rate_limit(mock_gateway):
    """Verify gateway falls back to secondary provider on 429 rate limit."""
    mock_ai_resp = AIMessage(
        content="Fallback response after 429.",
        usage_metadata={"input_tokens": 12, "output_tokens": 5, "total_tokens": 17},
    )

    with patch(f"{GATEWAY_MODULE}.ChatOpenAI") as mock_chat_cls:
        primary_inst = MagicMock()
        primary_inst.ainvoke = AsyncMock(side_effect=Exception("Error code: 429 - Rate limit reached or quota exceeded"))

        fallback_inst = MagicMock()
        fallback_inst.ainvoke = AsyncMock(return_value=mock_ai_resp)

        mock_chat_cls.side_effect = [primary_inst, fallback_inst]

        messages = [HumanMessage(content="Test query")]
        reply, provider, model, usage, status_events = await mock_gateway.generate(messages)

        assert reply == "Fallback response after 429."
        assert provider == "Fallback Mock Provider"
        assert model == "mock-fallback-model"
        assert len(status_events) >= 1
        assert any(e.status == "fallback" for e in status_events)
        assert not mock_gateway.deployments[0].is_available


@pytest.mark.asyncio
async def test_gateway_fallback_on_404_model_not_found(mock_gateway):
    """Verify gateway permanently disables a 404 deployment and recovers via fallback."""
    mock_ai_resp = AIMessage(
        content="Fallback response after 404.",
        usage_metadata={"input_tokens": 10, "output_tokens": 6, "total_tokens": 16},
    )

    with patch(f"{GATEWAY_MODULE}.ChatOpenAI") as mock_chat_cls:
        primary_inst = MagicMock()
        primary_inst.ainvoke = AsyncMock(side_effect=Exception("Error code: 404 - The model mock-fast-model is not found"))

        fallback_inst = MagicMock()
        fallback_inst.ainvoke = AsyncMock(return_value=mock_ai_resp)

        mock_chat_cls.side_effect = [primary_inst, fallback_inst]

        messages = [HumanMessage(content="Test 404 query")]
        reply, provider, model, usage, status_events = await mock_gateway.generate(messages)

        assert reply == "Fallback response after 404."
        assert provider == "Fallback Mock Provider"
        assert mock_gateway.deployments[0].is_permanently_disabled is True


@pytest.mark.asyncio
async def test_gateway_all_deployments_failed(mock_gateway):
    """Verify gateway raises a clean RuntimeError when all providers fail."""
    with patch(f"{GATEWAY_MODULE}.ChatOpenAI") as mock_chat_cls:
        fail_inst = MagicMock()
        fail_inst.ainvoke = AsyncMock(side_effect=Exception("Error code: 503 - Service Unavailable"))
        mock_chat_cls.return_value = fail_inst

        messages = [HumanMessage(content="Query to failing gateway")]
        with pytest.raises(RuntimeError, match="All LLM providers are currently unavailable"):
            await mock_gateway.generate(messages)


@pytest.mark.asyncio
async def test_gateway_structured_success(mock_gateway):
    """Verify generate_structured() returns a validated schema instance and token usage."""
    mock_ai_resp = AIMessage(
        content="",
        usage_metadata={"input_tokens": 20, "output_tokens": 9, "total_tokens": 29},
    )

    with patch(f"{GATEWAY_MODULE}.ChatOpenAI") as mock_chat_cls:
        instance = MagicMock()
        structured_llm = MagicMock()
        structured_llm.ainvoke = AsyncMock(
            return_value={"raw": mock_ai_resp, "parsed": _EchoSchema(text="hi"), "parsing_error": None}
        )
        instance.with_structured_output.return_value = structured_llm
        mock_chat_cls.return_value = instance

        messages = [HumanMessage(content="Say hi")]
        result, provider, model, usage, status_events = await mock_gateway.generate_structured(
            messages, schema=_EchoSchema
        )

        assert isinstance(result, _EchoSchema)
        assert result.text == "hi"
        assert provider == "Primary Mock Provider"
        assert usage["total_tokens"] == 29
        assert status_events == []
        instance.with_structured_output.assert_called_once_with(_EchoSchema, method="function_calling", include_raw=True)


@pytest.mark.asyncio
async def test_gateway_structured_parse_error_falls_back(mock_gateway):
    """A structured-output parsing failure on one deployment should fall back, not crash."""
    good_resp = AIMessage(
        content="",
        usage_metadata={"input_tokens": 5, "output_tokens": 3, "total_tokens": 8},
    )

    with patch(f"{GATEWAY_MODULE}.ChatOpenAI") as mock_chat_cls:
        broken_llm = MagicMock()
        broken_llm.ainvoke = AsyncMock(
            return_value={"raw": None, "parsed": None, "parsing_error": ValueError("bad json")}
        )
        broken_instance = MagicMock()
        broken_instance.with_structured_output.return_value = broken_llm

        working_llm = MagicMock()
        working_llm.ainvoke = AsyncMock(
            return_value={"raw": good_resp, "parsed": _EchoSchema(text="ok"), "parsing_error": None}
        )
        working_instance = MagicMock()
        working_instance.with_structured_output.return_value = working_llm

        mock_chat_cls.side_effect = [broken_instance, working_instance]

        messages = [HumanMessage(content="Say hi")]
        result, provider, model, usage, status_events = await mock_gateway.generate_structured(
            messages, schema=_EchoSchema
        )

        assert result.text == "ok"
        assert provider == "Fallback Mock Provider"
        assert any(e.status == "fallback" for e in status_events)


def test_deployments_are_numbered_in_fallback_order():
    """Every deployment is named by its place in the fallback chain, gaps in keys included."""
    from types import SimpleNamespace

    settings = SimpleNamespace(
        GOOGLE_API_KEY1="g1",
        GOOGLE_API_KEY2="",
        GOOGLE_API_KEY3="g3",
        GOOGLE_API_KEY4="",
        GEMINI_MODEL="gemini-fast",
        GEMINI_FALLBACK_MODEL="gemini-quality",
        GROQ_API_KEY="q",
        GROQ_MODEL="groq-fast",
        GROQ_FALLBACK_MODEL="",
        OPENAI_API_KEY="",
        OPENAI_MODEL="gpt",
        MISTRAL_API_KEY="m",
        MISTRAL_MODEL="mistral",
        CEREBRAS_API_KEY="",
        CEREBRAS_MODEL="cerebras",
    )
    with patch(f"{GATEWAY_MODULE}.get_settings", return_value=settings):
        gw = LLMGateway()

    assert [(d.position, d.name) for d in gw.deployments] == [
        (1, "#1 Gemini (key 1)"),
        (2, "#2 Gemini (key 3)"),
        (3, "#3 Gemini (Quality Fallback)"),
        (4, "#4 Groq"),
        (5, "#5 Mistral"),
    ]
