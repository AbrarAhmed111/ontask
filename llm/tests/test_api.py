"""
API Integration Tests for the OnTask AI Summary Service.
Tests /, /health, and /api/summary/generate. Completely mocked (zero LLM tokens consumed).
"""

import pytest
from httpx import ASGITransport, AsyncClient
from unittest.mock import patch, AsyncMock

from src.app.main import app

GATEWAY_TARGET = "src.app.services.summary_service.gateway.generate_structured"


@pytest.fixture
def anyio_backend():
    return "asyncio"


def _idle_payload():
    return {
        "snapshot": {
            "workspace_id": "ws-1",
            "workspace_name": "Design Team",
            "report_start": "2026-09-16T12:00:00+05:00",
            "report_end": "2026-09-17T12:00:00+05:00",
            "timezone": "Asia/Karachi",
            "total_focused_seconds": 0,
            "members": [],
        }
    }


def _active_payload():
    return {
        "snapshot": {
            "workspace_id": "ws-1",
            "workspace_name": "Design Team",
            "report_start": "2026-09-16T12:00:00+05:00",
            "report_end": "2026-09-17T12:00:00+05:00",
            "timezone": "Asia/Karachi",
            "total_focused_seconds": 3600,
            "members": [
                {
                    "user_id": "user-1",
                    "display_name": "Amina",
                    "focused_seconds": 3600,
                    "events": [
                        {
                            "type": "completed",
                            "timestamp": "2026-09-16T13:00:00Z",
                            "task_id": "task-1",
                            "task_title": "Redesign homepage",
                            "metadata": {},
                        }
                    ],
                    "task_activity": [
                        {
                            "task_id": "task-1",
                            "title": "Redesign homepage",
                            "focused_seconds": 3600,
                            "status_end": "completed",
                        }
                    ],
                }
            ],
        }
    }


@pytest.mark.asyncio
async def test_root():
    """Test root endpoint returns service info."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.get("/")
        assert response.status_code == 200
        data = response.json()
        assert "service" in data
        assert data["endpoints"]["generate_summary"] == "/api/summary/generate"


@pytest.mark.asyncio
async def test_health():
    """Test health check endpoint reports gateway deployment state."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.get("/health")
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "healthy"
        assert "gateway" in data
        assert "total_deployments" in data["gateway"]


@pytest.mark.asyncio
async def test_generate_summary_no_activity_skips_llm():
    """A day with no recorded activity should short-circuit without calling the gateway."""
    with patch(GATEWAY_TARGET, new_callable=AsyncMock) as mock_generate:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            response = await client.post("/api/summary/generate", json=_idle_payload())

            assert response.status_code == 200
            data = response.json()
            assert data["meta"]["provider"] == "none"
            assert data["meta"]["used_fallback_template"] is True
            mock_generate.assert_not_called()


@pytest.mark.asyncio
async def test_generate_summary_with_activity_uses_gateway():
    """A day with activity should route through the (mocked) LLM gateway, validate cleanly, and come
    back as flowing prose with the person's reference replaced by their name."""
    from src.app.schemas.summary import DailyReportDraft

    with patch(GATEWAY_TARGET, new_callable=AsyncMock) as mock_generate:
        mock_generate.return_value = (
            DailyReportDraft(paragraphs=['[[m1]] completed "Redesign homepage" during the reporting period.']),
            "OpenAI",
            "gpt-4o-mini",
            {"prompt_tokens": 50, "completion_tokens": 20, "total_tokens": 70},
            [],
        )

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            response = await client.post("/api/summary/generate", json=_active_payload())

            assert response.status_code == 200
            data = response.json()
            assert data["meta"]["provider"] == "OpenAI"
            assert data["meta"]["used_fallback_template"] is False
            assert data["narrative"]["overall_summary"] == (
                'Amina completed "Redesign homepage" during the reporting period.'
            )
            assert data["narrative"]["members"] == []
            mock_generate.assert_awaited_once()
