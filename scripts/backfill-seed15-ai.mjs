const base = "http://127.0.0.1:5984";
const db = "finideas_leads";
const auth = Buffer.from("admin:admin123").toString("base64");

const headers = {
  Authorization: `Basic ${auth}`,
  Accept: "application/json",
  "Content-Type": "application/json",
};

async function get(path) {
  const response = await fetch(`${base}${path}`, { headers });
  const text = await response.text();
  if (!response.ok) throw new Error(`${response.status} ${text}`);
  return text ? JSON.parse(text) : {};
}

async function put(path, body) {
  const response = await fetch(`${base}${path}`, {
    method: "PUT",
    headers,
    body: JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${response.status} ${text}`);
  return text ? JSON.parse(text) : {};
}

async function scoreText(transcript) {
  const response = await fetch("http://127.0.0.1:8001/lead-intelligence/score", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ transcript }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`AI ${response.status}: ${body}`);
  }

  return response.json();
}

function toQuality(score) {
  if (score > 80) return "high";
  if (score >= 60) return "medium";
  return "low";
}

async function main() {
  const leadDocs = await get(
    `/${db}/_all_docs?include_docs=true&startkey=${encodeURIComponent('"lead:seed15"')}&endkey=${encodeURIComponent('"lead:seed15\\ufff0"')}`,
  );

  const noteDocs = await get(
    `/${db}/_all_docs?include_docs=true&startkey=${encodeURIComponent('"note:seed15text"')}&endkey=${encodeURIComponent('"note:seed15text\\ufff0"')}`,
  );

  const leads = (leadDocs.rows ?? [])
    .map((row) => row.doc)
    .filter((doc) => doc && doc.type === "lead" && !doc.aiScoring);

  const notes = (noteDocs.rows ?? [])
    .map((row) => row.doc)
    .filter((doc) => doc && doc.type === "note" && doc.kind === "text" && typeof doc.text === "string" && doc.text.trim())
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  let scored = 0;
  for (const lead of leads) {
    const note = notes.find((candidate) => candidate.leadId === lead._id);
    if (!note) continue;

    const data = await scoreText(note.text);
    const now = new Date().toISOString();

    const updatedLead = {
      ...lead,
      aiScoring: {
        score: data.score,
        category: data.category,
        capital_detected: data.capital_detected,
        primary_trigger: data.primary_trigger,
        intent_level: data.intent_level,
        emotional_drivers: data.emotional_drivers ?? [],
        recommended_products: data.recommended_products ?? [],
        next_best_action: data.next_best_action,
        reason: data.reason,
      },
      aiScoredAt: now,
      aiTranscript: note.text,
      qualityScore: toQuality(data.score),
      updatedAt: now,
      updatedBy: "manual-backfill",
    };

    await put(`/${db}/${encodeURIComponent(lead._id)}`, updatedLead);
    scored += 1;
  }

  console.log(JSON.stringify({ pending: leads.length, scoredNow: scored }, null, 2));
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
