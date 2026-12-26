"""
Who may use the service. With SERVICE_TOKEN set, only a caller that sends it
(`Authorization: Bearer <token>`); without it everybody who knows the address, which
is fine on a developer's computer and nowhere else.
"""

import hmac
from typing import Optional

from fastapi import Header, HTTPException, status

from src.app.core.config import get_settings


async def require_service_token(authorization: Optional[str] = Header(default=None)) -> None:
    expected = get_settings().SERVICE_TOKEN.strip()
    if not expected:
        return
    scheme, _, given = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not hmac.compare_digest(given.strip().encode(), expected.encode()):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "A valid service token is required.")
