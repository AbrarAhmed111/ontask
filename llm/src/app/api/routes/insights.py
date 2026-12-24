"""
Playful commentary endpoints: member insights for the Reports page and live
comments for the Workspace page. Stateless, like /summary: the caller (the
OnTask Next.js backend) computes every fact and caches the answers. Never
raises for provider failures -- both degrade to rule-based lines.
"""

from fastapi import APIRouter

from src.app.schemas.insights import (
    InsightsRequest,
    InsightsResponse,
    LiveCommentsRequest,
    LiveCommentsResponse,
)
from src.app.services import insights_service

router = APIRouter(tags=["Insights"])


@router.post(
    "/insights/members",
    response_model=InsightsResponse,
    summary="Short, playful one-liners about each member's period",
)
async def member_insights(request: InsightsRequest) -> InsightsResponse:
    return await insights_service.generate_insights(request)


@router.post(
    "/commentary/live",
    response_model=LiveCommentsResponse,
    summary="One short, fun line per live workspace moment",
)
async def live_comments(request: LiveCommentsRequest) -> LiveCommentsResponse:
    return await insights_service.generate_live_comments(request)
