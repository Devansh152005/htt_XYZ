from __future__ import annotations

from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from models import Lead


async def get_lead_by_id(db: AsyncSession, lead_id: int) -> Lead | None:
    return await db.get(Lead, lead_id)


async def update_ai_scoring_fields(db: AsyncSession, lead: Lead, scored_payload: dict[str, Any]) -> Lead:
    lead.ai_score = int(scored_payload["score"])
    lead.ai_category = scored_payload["category"]
    lead.ai_reason = scored_payload["reason"]
    lead.ai_next_action = scored_payload["next_best_action"]
    lead.ai_products = scored_payload["recommended_products"]

    await db.commit()
    await db.refresh(lead)
    return lead
