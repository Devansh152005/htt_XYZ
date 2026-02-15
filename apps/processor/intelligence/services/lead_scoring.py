from __future__ import annotations

import asyncio
import json
import logging
import os
import re
from typing import Any, Literal

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

logger = logging.getLogger(__name__)

SYSTEM_PROMPT = """You are a Senior Investment Banker and Sales Director with 25+ years of experience in wealth management and alternative investments.

Analyze the transcript and score the investment lead.

Be commercially sharp. Detect urgency, capital strength, intent, and emotional triggers.

Return ONLY valid JSON. No markdown. No explanation outside JSON.

Score 0-100 using:

Capital strength (0-30)

Urgency/trigger (0-25)

Intent (0-25)

Product clarity (0-10)

Emotional signals (0-10)

Category mapping:
0-30 Cold
31-60 Warm
61-80 Hot
81-100 Very Hot

If capital is unclear, say \"Not explicitly stated\".

USER INPUT:
Transcript:
\"\"\"
{transcript}
\"\"\"
"""

OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434/api/generate")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "llama3")
OLLAMA_TIMEOUT_SECONDS = float(os.getenv("OLLAMA_TIMEOUT_SECONDS", "30"))

_JSON_BLOCK_RE = re.compile(r"\{.*\}", re.DOTALL)
_CAPITAL_RE = re.compile(r"(?i)\b(?:inr|rs\.?|₹)?\s*\d+(?:\.\d+)?\s*(?:crore|cr|lakh|lac|million|mn|billion|bn)?\b")
_COMMITMENT_HIGH_RE = re.compile(
    r"(?i)\b(ready to invest|can deploy|deploy this week|invest this week|tomorrow|asap|immediately|finalize this week)\b"
)
_COMMITMENT_MEDIUM_RE = re.compile(
    r"(?i)\b(interested|exploring|considering|shortlist|review options|evaluate)\b"
)
_NEGATIVE_INTENT_RE = re.compile(
    r"(?i)\b(not interested|not ready|later|next month|just checking|no budget|no amount yet)\b"
)


class LeadScoreResult(BaseModel):
    model_config = ConfigDict(extra="ignore")

    score: int = Field(ge=0, le=100)
    category: Literal["Cold", "Warm", "Hot", "Very Hot"]
    capital_detected: str
    primary_trigger: str
    intent_level: Literal["Low", "Medium", "High"]
    emotional_drivers: list[str] = Field(default_factory=list)
    recommended_products: list[str] = Field(default_factory=list)
    next_best_action: str
    reason: str

    @field_validator("capital_detected", "primary_trigger", "next_best_action", "reason", mode="before")
    @classmethod
    def _normalize_text(cls, value: Any) -> str:
        return str(value or "").strip()

    @field_validator("emotional_drivers", "recommended_products", mode="before")
    @classmethod
    def _normalize_list(cls, value: Any) -> list[str]:
        if value is None:
            return []
        if isinstance(value, list):
            return [str(item).strip() for item in value if str(item).strip()]
        text_value = str(value).strip()
        return [text_value] if text_value else []


async def score_lead_async(transcript: str) -> dict[str, Any]:
    transcript = (transcript or "").strip()
    if not transcript:
        logger.warning("Received empty transcript for lead scoring.")
        return _fallback_result("Transcript was empty.")

    prompt = SYSTEM_PROMPT.format(transcript=transcript)

    try:
        raw_response = await _call_ollama(prompt)
        parsed = _parse_response(raw_response, transcript)
        return _normalize_scoring_consistency(parsed, transcript).model_dump()
    except Exception as exc:
        logger.exception("Primary Ollama scoring failed: %s", exc)

    try:
        repair_prompt = (
            "Return only valid JSON with keys: "
            "score, category, capital_detected, primary_trigger, intent_level, "
            "emotional_drivers, recommended_products, next_best_action, reason.\n\n"
            f"Transcript:\n{transcript}"
        )
        raw_response = await _call_ollama(repair_prompt)
        parsed = _parse_response(raw_response, transcript)
        logger.info("Recovered lead scoring result via repair prompt.")
        return _normalize_scoring_consistency(parsed, transcript).model_dump()
    except Exception as exc:
        logger.exception("Repair attempt failed: %s", exc)

    return _fallback_result("Model response was not valid JSON; fallback used.")


def score_lead(transcript: str) -> dict[str, Any]:
    return asyncio.run(score_lead_async(transcript))


async def _call_ollama(prompt: str) -> str:
    payload = {
        "model": OLLAMA_MODEL,
        "prompt": prompt,
        "stream": False,
        "format": "json",
    }

    timeout = httpx.Timeout(timeout=OLLAMA_TIMEOUT_SECONDS, connect=5.0)
    async with httpx.AsyncClient(timeout=timeout, trust_env=False) as client:
        response = await client.post(OLLAMA_URL, json=payload)
        response.raise_for_status()
        body = response.json()

    generated = body.get("response", "")
    if not isinstance(generated, str) or not generated.strip():
        raise ValueError("Ollama returned an empty response payload.")

    logger.debug("Raw Ollama response: %s", generated)
    return generated.strip()


def _parse_response(raw_text: str, transcript: str) -> LeadScoreResult:
    parsed = _extract_json(raw_text)
    try:
        return LeadScoreResult.model_validate(parsed)
    except ValidationError:
        coerced = _coerce_to_required_schema(parsed, transcript)
        try:
            return LeadScoreResult.model_validate(coerced)
        except ValidationError as exc:
            logger.error("Lead score JSON validation failed after coercion: %s", exc)
            raise


def _extract_json(raw_text: str) -> dict[str, Any]:
    try:
        parsed = json.loads(raw_text)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    match = _JSON_BLOCK_RE.search(raw_text)
    if not match:
        raise ValueError("No JSON object found in model response.")

    parsed = json.loads(match.group(0))
    if not isinstance(parsed, dict):
        raise ValueError("Model response JSON is not an object.")
    return parsed


def _normalize_scoring_consistency(result: LeadScoreResult, transcript: str) -> LeadScoreResult:
    result.score = _calibrate_score_with_signals(result, transcript)
    if result.reason.lower().startswith("score "):
        result.reason = _build_dynamic_reason(
            transcript,
            result.score,
            result.intent_level,
            result.capital_detected,
            result.recommended_products,
        )

    expected_category = _map_category(result.score)
    if result.category != expected_category:
        logger.warning(
            "Category mismatch for score=%s: got %s, expected %s. Normalizing.",
            result.score,
            result.category,
            expected_category,
        )
        result.category = expected_category

    if not result.capital_detected:
        result.capital_detected = "Not explicitly stated"

    return result


def _calibrate_score_with_signals(result: LeadScoreResult, transcript: str) -> int:
    heuristic = _heuristic_score(
        transcript,
        result.intent_level,
        bool(result.recommended_products),
        result.capital_detected,
    )

    transcript_len = len((transcript or "").strip())
    model_consistent = _map_category(result.score) == result.category

    if transcript_len < 40:
        model_weight = 0.25
    elif model_consistent:
        model_weight = 0.45
    else:
        model_weight = 0.3

    blended = round(result.score * model_weight + heuristic * (1 - model_weight))

    text = (transcript or "").lower()
    has_capital = result.capital_detected != "Not explicitly stated"
    has_urgency = any(token in text for token in ("urgent", "immediate", "tomorrow", "this week", "asap"))
    has_products = bool(result.recommended_products)

    if has_capital and has_urgency and has_products:
        blended = max(blended, 78)

    if not has_capital and not has_urgency and not has_products and result.intent_level == "Low":
        blended = min(blended, 35)

    if _NEGATIVE_INTENT_RE.search(text):
        blended = min(blended, 45)

    if transcript_len < 20:
        blended = min(blended, 40)

    return max(0, min(100, blended))


def _coerce_to_required_schema(data: dict[str, Any], transcript: str) -> dict[str, Any]:
    def pick(*keys: str, default: Any = "") -> Any:
        for key in keys:
            if key in data and data[key] not in (None, ""):
                return data[key]
        return default

    capital_raw = str(pick("capital_detected", "capital", "capital_strength", default="")).strip()
    capital_detected = _extract_capital_from_text(transcript)
    if not capital_detected and capital_raw and "not" not in capital_raw.lower():
        capital_detected = capital_raw
    if not capital_detected:
        capital_detected = "Not explicitly stated"

    primary_trigger = str(
        pick("primary_trigger", "urgency/trigger", "urgency_trigger", "trigger", default="")
    ).strip()

    if (
        not primary_trigger
        or len(primary_trigger) < 6
        or primary_trigger.replace(".", "", 1).isdigit()
        or primary_trigger.lower() in {"na", "n/a", "none", "unknown"}
    ):
        primary_trigger = _infer_primary_trigger(transcript)

    intent_text = str(pick("intent_level", "intent", default="")).strip()
    intent_level = _normalize_intent_level(intent_text, transcript)

    recommended_products = _extract_products(str(pick("recommended_products", "intent", default="")) + " " + transcript)
    emotional_drivers = _extract_emotional_drivers(str(pick("emotional_drivers", "emotional_signals", default="")))
    if not emotional_drivers:
        emotional_drivers = ["Wealth growth", "Capital preservation"]

    score_raw = pick("score", "lead_score", default=None)
    score: int
    if isinstance(score_raw, (int, float)) and 0 <= int(score_raw) <= 100:
        score = int(score_raw)
    elif isinstance(score_raw, str) and score_raw.strip().isdigit() and 0 <= int(score_raw.strip()) <= 100:
        score = int(score_raw.strip())
    else:
        score = _heuristic_score(transcript, intent_level, bool(recommended_products), capital_detected)

    score = max(0, min(100, score))
    category = _map_category(score)

    reason = str(pick("reason", default="")).strip()
    if not reason:
        reason = _build_dynamic_reason(transcript, score, intent_level, capital_detected, recommended_products)

    next_best_action = str(pick("next_best_action", default="")).strip()
    if not next_best_action:
        next_best_action = _suggest_next_best_action(score, intent_level, recommended_products)

    return {
        "score": score,
        "category": category,
        "capital_detected": capital_detected,
        "primary_trigger": primary_trigger,
        "intent_level": intent_level,
        "emotional_drivers": emotional_drivers,
        "recommended_products": recommended_products,
        "next_best_action": next_best_action,
        "reason": reason,
    }


def _infer_primary_trigger(transcript: str) -> str:
    text = (transcript or "").lower()

    if any(token in text for token in ("urgent", "immediate", "tomorrow", "this week", "asap")):
        return "Time-sensitive deployment intent"
    if any(token in text for token in ("business sale", "exit", "liquidity event", "bonus", "inherit")):
        return "Liquidity event driving investment interest"
    if any(token in text for token in ("retire", "retirement", "pension")):
        return "Retirement planning need"
    if any(token in text for token in ("tax", "80c", "capital gains")):
        return "Tax optimization objective"
    if any(token in text for token in ("child", "education", "family", "legacy")):
        return "Family goal-based planning"

    return "General investment exploration"


def _build_dynamic_reason(
    transcript: str,
    score: int,
    intent_level: str,
    capital_detected: str,
    recommended_products: list[str],
) -> str:
    signals: list[str] = []
    if capital_detected != "Not explicitly stated":
        signals.append(f"capital signal detected ({capital_detected})")
    else:
        signals.append("capital was not explicitly stated")

    if intent_level == "High":
        signals.append("intent appears high based on urgency language")
    elif intent_level == "Medium":
        signals.append("intent appears moderate with exploration cues")
    else:
        signals.append("intent appears early-stage")

    if recommended_products:
        signals.append(f"product fit identified ({', '.join(recommended_products)})")
    else:
        signals.append("product fit remains broad")

    text = transcript.lower()
    if any(token in text for token in ("urgent", "immediate", "tomorrow", "this week")):
        signals.append("timing urgency is present")

    return f"Score {score} assigned because " + "; ".join(signals) + "."


def _extract_capital_from_text(text: str) -> str:
    match = _CAPITAL_RE.search(text or "")
    return match.group(0).strip() if match else ""


def _normalize_intent_level(intent_text: str, transcript: str) -> str:
    haystack = f"{intent_text} {transcript}".lower()
    if _NEGATIVE_INTENT_RE.search(haystack):
        return "Low"
    if _COMMITMENT_HIGH_RE.search(haystack):
        return "High"
    if _COMMITMENT_MEDIUM_RE.search(haystack):
        return "Medium"
    return "Low"


def _extract_products(text: str) -> list[str]:
    upper = text.upper()
    products: list[str] = []
    if "PMS" in upper:
        products.append("PMS")
    if "AIF" in upper:
        products.append("AIF")
    if "MUTUAL FUND" in upper or "SIP" in upper:
        products.append("Mutual Funds/SIP")
    if "ETF" in upper:
        products.append("ETF")
    if "BOND" in upper or "DEBT" in upper:
        products.append("Bonds/Debt")
    if "TERM PLAN" in upper or "INSURANCE" in upper:
        products.append("Insurance")
    return list(dict.fromkeys(products))


def _extract_emotional_drivers(text: str) -> list[str]:
    lower = text.lower()
    drivers: list[str] = []
    if "security" in lower or "preserv" in lower:
        drivers.append("Capital preservation")
    if "growth" in lower or "return" in lower:
        drivers.append("Wealth growth")
    if "legacy" in lower:
        drivers.append("Legacy planning")
    if "urgent" in lower:
        drivers.append("Time-sensitive action")
    return drivers


def _heuristic_score(transcript: str, intent_level: str, has_products: bool, capital_detected: str) -> int:
    text = (transcript or "").lower()

    capital_points = _score_capital_strength(capital_detected)
    urgency_points = _score_urgency_trigger(text)
    intent_points = _score_intent_strength(intent_level, text)
    product_points = _score_product_clarity(text, has_products)
    emotional_points = _score_emotional_signals(text)

    total = capital_points + urgency_points + intent_points + product_points + emotional_points
    return max(0, min(100, total))


def _score_capital_strength(capital_detected: str) -> int:
    if capital_detected == "Not explicitly stated":
        return 6

    amount_lakh = _extract_capital_amount_lakh(capital_detected)
    if amount_lakh is None:
        return 18
    if amount_lakh >= 500:  # 5cr+
        return 30
    if amount_lakh >= 200:  # 2cr+
        return 27
    if amount_lakh >= 100:  # 1cr+
        return 24
    if amount_lakh >= 50:
        return 20
    if amount_lakh >= 20:
        return 16
    return 12


def _score_urgency_trigger(text: str) -> int:
    if any(token in text for token in ("tomorrow", "asap", "immediately", "this week", "urgent")):
        return 24
    if any(token in text for token in ("within 2 weeks", "next week", "this month")):
        return 17
    if any(token in text for token in ("this quarter", "few months")):
        return 10
    return 5


def _score_intent_strength(intent_level: str, text: str) -> int:
    if _NEGATIVE_INTENT_RE.search(text):
        return 6
    if intent_level == "High":
        return 24
    if intent_level == "Medium":
        return 16
    return 9


def _score_product_clarity(text: str, has_products: bool) -> int:
    if not has_products:
        return 3
    if any(token in text for token in ("compare", "allocation", "mandate", "drawdown", "proposal")):
        return 10
    return 7


def _score_emotional_signals(text: str) -> int:
    points = 0
    if any(token in text for token in ("family", "legacy", "children", "education")):
        points += 4
    if any(token in text for token in ("security", "preserv", "risk")):
        points += 3
    if any(token in text for token in ("growth", "return", "wealth")):
        points += 3
    return min(points, 10)


def _extract_capital_amount_lakh(capital_text: str) -> float | None:
    raw = (capital_text or "").lower().replace(",", " ")
    match = re.search(r"(\d+(?:\.\d+)?)\s*(crore|cr|lakh|lac|million|mn|billion|bn)?", raw)
    if not match:
        return None

    value = float(match.group(1))
    unit = (match.group(2) or "").lower()
    if unit in ("crore", "cr"):
        return value * 100
    if unit in ("lakh", "lac"):
        return value
    if unit in ("million", "mn"):
        return value * 10
    if unit in ("billion", "bn"):
        return value * 10000
    return value


def _suggest_next_best_action(score: int, intent_level: str, recommended_products: list[str]) -> str:
    if score >= 80:
        return "Book an advisor meeting within 24 hours and share a first-cut allocation with risk bands."
    if score >= 60:
        if recommended_products:
            return f"Send a concise proposal for {', '.join(recommended_products[:2])} and schedule a follow-up call in 48 hours."
        return "Run a needs-to-product fit call and send a tailored 2-option proposal within 48 hours."
    if intent_level == "Low":
        return "Run a qualification call to confirm investable amount, horizon, and decision timeline before pitching products."
    return "Share educational material and schedule a discovery call within one week."


def _map_category(score: int) -> str:
    if score <= 30:
        return "Cold"
    if score <= 60:
        return "Warm"
    if score <= 80:
        return "Hot"
    return "Very Hot"


def _fallback_result(reason_hint: str) -> dict[str, Any]:
    return {
        "score": 25,
        "category": "Cold",
        "capital_detected": "Not explicitly stated",
        "primary_trigger": "Insufficient validated transcript signals",
        "intent_level": "Low",
        "emotional_drivers": ["Unclear from transcript"],
        "recommended_products": [],
        "next_best_action": "Schedule a qualification call to confirm capital and intent.",
        "reason": (
            "The model response could not be validated reliably. "
            f"{reason_hint} A conservative fallback score was applied to avoid over-qualification."
        ),
    }
