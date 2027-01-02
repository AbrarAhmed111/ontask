"""
The summary of a period, questions, tasks for a Goal and drafted project updates.
Stateless, and never an error because of a provider: `source` is "none" then.
"""

import json
from typing import AsyncIterator

from fastapi import APIRouter
from fastapi.responses import StreamingResponse

from src.app.schemas.assistant import (
    AskRequest,
    AskResponse,
    AskStreamRequest,
    BriefRequest,
    BriefResponse,
    GoalTasksRequest,
    GoalTasksResponse,
    ProjectUpdateRequest,
    ProjectUpdateResponse,
)
from src.app.services import ask_service, assistant_service

router = APIRouter(tags=["Assistant"])


@router.post("/brief", response_model=BriefResponse, summary="Summarise a period")
async def brief(request: BriefRequest) -> BriefResponse:
    return await assistant_service.brief(request)


@router.post("/ask", response_model=AskResponse, summary="Answer a question about a workspace")
async def ask(request: AskRequest) -> AskResponse:
    return await assistant_service.ask(request)


@router.post("/ask/stream", summary="Answer a message line by line (one JSON object per line)")
async def ask_stream(request: AskStreamRequest) -> StreamingResponse:
    async def lines() -> AsyncIterator[str]:
        async for event in ask_service.answer(request):
            yield json.dumps(event, ensure_ascii=False) + "\n"

    return StreamingResponse(
        lines(), media_type="application/x-ndjson",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )


@router.post("/goal-tasks", response_model=GoalTasksResponse, summary="Suggest tasks for a Goal")
async def goal_tasks(request: GoalTasksRequest) -> GoalTasksResponse:
    return await assistant_service.goal_tasks(request)


@router.post("/project-update", response_model=ProjectUpdateResponse, summary="Draft a project update")
async def project_update(request: ProjectUpdateRequest) -> ProjectUpdateResponse:
    return await assistant_service.project_update(request)
