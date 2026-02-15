# Finideas Lead Intelligence (FastAPI + Ollama)

## Setup

```bash
cd apps/processor/intelligence
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

## Environment

- `OLLAMA_URL` (default: `http://127.0.0.1:11434/api/generate`)
- `OLLAMA_MODEL` (default: `llama3` (set `OLLAMA_MODEL=phi3` for Phi-3))
- `OLLAMA_TIMEOUT_SECONDS` (default: `30`)
- `DATABASE_URL` (default: `sqlite+aiosqlite:///./lead_intelligence.db`)

## Run

```bash
uvicorn main:app --reload --host 127.0.0.1 --port 8001
```

## API

### `POST /leads/{lead_id}/score`

Reads transcript from the `Lead` row, calls local Ollama, validates strict JSON, applies fallback when needed, and stores:

- `ai_score`
- `ai_category`
- `ai_reason`
- `ai_next_action`
- `ai_products`

Example response:

```json
{
  "lead_id": 42,
  "score": 84,
  "category": "Very Hot",
  "capital_detected": "INR 2 crore deployable",
  "primary_trigger": "Liquidity event from recent business sale",
  "intent_level": "High",
  "emotional_drivers": ["capital preservation", "legacy planning"],
  "recommended_products": ["PMS", "AIF Category II"],
  "next_best_action": "Schedule 45-minute portfolio structuring call within 24 hours.",
  "reason": "The lead indicates strong deployable capital and immediate action intent. The trigger and product discussion are concrete, with clear urgency to proceed."
}
```
