const base = "http://127.0.0.1:5984";
const db = "finideas_leads";
const auth = Buffer.from("admin:admin123").toString("base64");

const headers = {
  Authorization: `Basic ${auth}`,
  "Content-Type": "application/json",
  Accept: "application/json",
};

function rid() {
  return Math.random().toString(36).slice(2, 10);
}

async function req(method, path, body, okStatuses = [200, 201, 202, 412]) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!okStatuses.includes(res.status)) {
    throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(data)}`);
  }
  return data;
}

function normalizePhoneDigits(phone) {
  return phone.replace(/\D/g, "").slice(-10);
}

function leadDoc(now, idx, input) {
  const phoneLast10 = normalizePhoneDigits(input.phone);
  const leadId = `lead:ai_demo_${now}_${idx}_${rid()}`;
  return {
    _id: leadId,
    type: "lead",
    name: input.name,
    company: input.company,
    role: input.role,
    phone: input.phone,
    email: input.email,
    city: input.city,
    tags: input.tags,
    source: input.source,
    eventName: "Finideas AI Insights Demo",
    capturedAt: new Date(now - idx * 10 * 60 * 1000).toISOString(),
    capturedBy: input.capturedBy,
    stage: input.stage,
    qualityScore: input.qualityScore,
    needsReview: false,
    duplicateCandidateIds: [],
    dismissedCandidateIds: [],
    createdAt: new Date(now - idx * 10 * 60 * 1000).toISOString(),
    updatedAt: new Date(now - idx * 5 * 60 * 1000).toISOString(),
    updatedBy: "seed-ai-demo",
    deviceId: "seed-ai-device",
    normalizedEmail: input.email.toLowerCase(),
    normalizedPhone: phoneLast10,
    phoneLast10,
    fieldUpdatedAt: {
      name: new Date(now - idx * 5 * 60 * 1000).toISOString(),
      company: new Date(now - idx * 5 * 60 * 1000).toISOString(),
      role: new Date(now - idx * 5 * 60 * 1000).toISOString(),
      phone: new Date(now - idx * 5 * 60 * 1000).toISOString(),
      email: new Date(now - idx * 5 * 60 * 1000).toISOString(),
      city: new Date(now - idx * 5 * 60 * 1000).toISOString(),
    },
  };
}

function textNoteDoc(now, idx, leadId, createdBy, text) {
  const createdAt = new Date(now - idx * 8 * 60 * 1000).toISOString();
  return {
    _id: `note:ai_demo_text_${now}_${idx}_${rid()}`,
    type: "note",
    leadId,
    kind: "text",
    text,
    createdBy,
    createdAt,
    updatedAt: createdAt,
  };
}

function transcriptNoteDoc(now, idx, leadId, createdBy, transcriptText) {
  const createdAt = new Date(now - idx * 7 * 60 * 1000).toISOString();
  return {
    _id: `note:ai_demo_audio_${now}_${idx}_${rid()}`,
    type: "note",
    leadId,
    kind: "audio",
    createdBy,
    createdAt,
    updatedAt: createdAt,
    transcriptStatus: "done",
    transcriptText,
    transcriptUpdatedAt: new Date(now - idx * 6 * 60 * 1000).toISOString(),
  };
}

async function main() {
  await req("PUT", `/${encodeURIComponent(db)}`);

  const now = Date.now();
  const rows = [
    {
      name: "Raghav Malhotra",
      company: "Astera Exports",
      role: "Founder",
      phone: "+91 9810011101",
      email: "raghav.malhotra.ai.demo@example.com",
      city: "Mumbai",
      tags: ["aif", "wealth", "tax"],
      source: "stall",
      capturedBy: "rep_1",
      stage: "qualified",
      qualityScore: "high",
      text: "Sold one business vertical recently; looking to deploy around INR 6 crore over next 10 days with downside protection and tax efficiency.",
      transcript: "I can move INR 6 crore this week. Need PMS and AIF shortlist quickly. Let us schedule a 45 minute meeting tomorrow.",
    },
    {
      name: "Neha Bansal",
      company: "Bansal Diagnostics",
      role: "Director",
      phone: "+91 9810011102",
      email: "neha.bansal.ai.demo@example.com",
      city: "Delhi",
      tags: ["retirement", "mutual"],
      source: "field",
      capturedBy: "rep_2",
      stage: "captured",
      qualityScore: "medium",
      text: "Planning retirement corpus over 7 years. Comfortable starting with INR 35 lakh and monthly SIP top-ups.",
      transcript: "I am exploring retirement plans, not urgent. Maybe start with 35 lakh and then SIP. Need options and risk explanation.",
    },
    {
      name: "Ishaan Mehta",
      company: "Vertex Components",
      role: "CFO",
      phone: "+91 9810011103",
      email: "ishaan.mehta.ai.demo@example.com",
      city: "Bengaluru",
      tags: ["pms", "aif", "wealth"],
      source: "stall",
      capturedBy: "rep_3",
      stage: "meeting_scheduled",
      qualityScore: "high",
      text: "Has liquidity event expected this month; wants structured allocation for INR 2.5 crore with clear product comparison.",
      transcript: "We can deploy 2.5 crore in the next 2 weeks. I want PMS versus AIF recommendation with expected drawdown ranges.",
    },
    {
      name: "Pooja Iyer",
      company: "Zen Infra Advisory",
      role: "VP Finance",
      phone: "+91 9810011104",
      email: "pooja.iyer.ai.demo@example.com",
      city: "Chennai",
      tags: ["tax", "mutual"],
      source: "field",
      capturedBy: "rep_4",
      stage: "qualified",
      qualityScore: "medium",
      text: "Interested in tax-optimized debt plus hybrid mix, likely INR 80 lakh tranche this quarter.",
      transcript: "Need tax-saving plus stable returns. We can begin with about 80 lakh this quarter if proposal is clear.",
    },
    {
      name: "Arjun Nair",
      company: "Nair Retail Ventures",
      role: "Business Owner",
      phone: "+91 9810011105",
      email: "arjun.nair.ai.demo@example.com",
      city: "Pune",
      tags: ["wealth"],
      source: "stall",
      capturedBy: "rep_5",
      stage: "captured",
      qualityScore: "low",
      text: "Wants initial orientation call before committing funds; no fixed budget disclosed yet.",
      transcript: "Let us first understand options. I am interested but not ready with amount right now. Maybe next month.",
    },
    {
      name: "Meera Kapoor",
      company: "Kapoor Legal Partners",
      role: "Partner",
      phone: "+91 9810011106",
      email: "meera.kapoor.ai.demo@example.com",
      city: "Hyderabad",
      tags: ["legacy", "wealth", "trust"],
      source: "field",
      capturedBy: "rep_6",
      stage: "meeting_done",
      qualityScore: "high",
      text: "Family office style mandate; discussing trust setup and phased deployment of INR 4 crore.",
      transcript: "Legacy planning is priority. We will allocate around 4 crore in phases. Need trust and portfolio structuring support quickly.",
    },
  ];

  const docs = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const lead = leadDoc(now, i, row);
    docs.push(lead);
    docs.push(textNoteDoc(now, i, lead._id, row.capturedBy, row.text));
    docs.push(transcriptNoteDoc(now, i, lead._id, row.capturedBy, row.transcript));
    docs.push({
      _id: `event:ai_demo_${now}_${i}_${rid()}`,
      type: "event",
      leadId: lead._id,
      eventType: "lead_created",
      actor: "seed-ai-demo",
      payload: { seeded: true, profile: "ai_insights_demo" },
      createdAt: lead.createdAt,
      updatedAt: lead.createdAt,
    });
  }

  const bulk = await req("POST", `/${encodeURIComponent(db)}/_bulk_docs`, { docs }, [201, 202]);
  const inserted = bulk.filter((item) => item.ok).length;
  const failed = bulk.length - inserted;

  console.log(
    JSON.stringify(
      {
        inserted,
        failed,
        seededLeads: rows.length,
        seededNotes: rows.length * 2,
        seededEvents: rows.length,
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});