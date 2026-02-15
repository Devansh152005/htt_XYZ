from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class LeadScoreResponse(BaseModel):
    lead_id: int
    score: int = Field(ge=0, le=100)
    category: Literal["Cold", "Warm", "Hot", "Very Hot"]
    capital_detected: str
    primary_trigger: str
    intent_level: Literal["Low", "Medium", "High"]
    emotional_drivers: list[str]
    recommended_products: list[str]
    next_best_action: str
    reason: str


class DirectScoreRequest(BaseModel):
    transcript: str = Field(min_length=1)
