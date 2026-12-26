"""
Central API Router.
Aggregates and prefixes domain route handlers under /api.
"""

from fastapi import APIRouter, Depends
from src.app.api.auth import require_service_token
from src.app.api.routes.assistant import router as assistant_router
from src.app.api.routes.health import router as health_router
from src.app.api.routes.summary import router as summary_router
from src.app.api.routes.insights import router as insights_router

api_router = APIRouter(prefix="/api")

# Mount sub-routers. All of them spend tokens, so all of them ask for the service token.
for router in (summary_router, insights_router, assistant_router):
    api_router.include_router(router, dependencies=[Depends(require_service_token)])
api_router.include_router(health_router)
