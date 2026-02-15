from __future__ import annotations

import logging
from typing import Any

from fastapi import Depends, FastAPI, HTTPException, status
from logging_config import configure_logging
from schemas.lead_scoring import DirectScoreRequest, LeadScoreResponse
from services.lead_scoring import _fallback_result, score_lead_async

logger = logging.getLogger(__name__)
configure_logging()

app = FastAPI(title="Finideas Lead Intelligence API", version="2.0.0")

SQLALCHEMY_READY = True
try:
    from sqlalchemy.ext.asyncio import AsyncSession

    from db import engine, get_db
    from models import Base
    from repositories.leads import get_lead_by_id, update_ai_scoring_fields
except Exception as exc:  # pragma: no cover - environment-dependent fallback
    SQLALCHEMY_READY = False
    AsyncSession = Any  # type: ignore[assignment]
    logger.warning("SQLAlchemy dependencies not available; DB-backed endpoint disabled: %s", exc)


@app.on_event("startup")
async def startup() -> None:
    if not SQLALCHEMY_READY:
        return

    # For production, replace with migrations (Alembic).
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


if SQLALCHEMY_READY:

    @app.post("/leads/{lead_id}/score", response_model=LeadScoreResponse)
    async def score_lead_endpoint(lead_id: int, db: AsyncSession = Depends(get_db)) -> LeadScoreResponse:
        lead = await get_lead_by_id(db, lead_id)
        if lead is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Lead {lead_id} was not found.",
            )

        transcript = (lead.transcript or "").strip()
        if not transcript:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Lead transcript is empty; cannot run AI scoring.",
            )

        try:
            result = await score_lead_async(transcript)
        except Exception as exc:
            logger.exception("Lead scoring failed for lead_id=%s: %s", lead_id, exc)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Failed to generate lead score from local Ollama service.",
            ) from exc

        lead = await update_ai_scoring_fields(db, lead, result)

        return LeadScoreResponse(
            lead_id=lead.id,
            score=lead.ai_score or 0,
            category=result["category"],
            capital_detected=result["capital_detected"],
            primary_trigger=result["primary_trigger"],
            intent_level=result["intent_level"],
            emotional_drivers=result["emotional_drivers"],
            recommended_products=result["recommended_products"],
            next_best_action=result["next_best_action"],
            reason=result["reason"],
        )
else:

    @app.post("/leads/{lead_id}/score", response_model=LeadScoreResponse)
    async def score_lead_endpoint(lead_id: int) -> LeadScoreResponse:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="SQLAlchemy dependencies are not installed in this runtime.",
        )


@app.post("/lead-intelligence/score", response_model=LeadScoreResponse)
async def score_lead_direct(payload: DirectScoreRequest) -> LeadScoreResponse:
    """
    Compatibility endpoint for direct transcript scoring without DB lookup.
    """
    result = await score_lead_async(payload.transcript)
    if "score" not in result:
        result = _fallback_result("Unexpected scoring payload.")

    return LeadScoreResponse(
        lead_id=0,
        score=result["score"],
        category=result["category"],
        capital_detected=result["capital_detected"],
        primary_trigger=result["primary_trigger"],
        intent_level=result["intent_level"],
        emotional_drivers=result["emotional_drivers"],
        recommended_products=result["recommended_products"],
        next_best_action=result["next_best_action"],
        reason=result["reason"],
    )
