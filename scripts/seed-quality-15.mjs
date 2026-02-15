const base = "http://127.0.0.1:5984";
const db = "finideas_leads";
const auth = Buffer.from("admin:admin123").toString("base64");

const headers = {
  Authorization: `Basic ${auth}`,
  "Content-Type": "application/json",
  Accept: "application/json",
};

function id(prefix) {
  return `${prefix}:${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function iso(minutesAgo) {
  return new Date(Date.now() - minutesAgo * 60_000).toISOString();
}

function normalizePhone(phone) {
  return (phone || "").replace(/\D/g, "").slice(-10);
}

function normalizeEmail(email) {
  return (email || "").trim().toLowerCase();
}

async function req(method, path, body) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (![200, 201, 202, 412].includes(res.status)) {
    throw new Error(`${method} ${path} => ${res.status} ${text}`);
  }
  return data;
}

const seeds = [
  ["Riya Sharma", "Apex Metals Ltd", "CFO", "Mumbai", "+91 9876543210", "riya@apexmetals.com", ["wealth", "aif"], "field", "qualified", "high", "Can allocate INR 3 crore this quarter; wants PMS+AIF mix with downside protection."],
  ["Arjun Mehta", "Vertex Components", "Founder", "Pune", "+91 9812345670", "arjun@vertexcomponents.in", ["retirement", "tax"], "stall", "captured", "medium", "Exploring retirement plus tax planning, can start with INR 45 lakh over 6 months."],
  ["Neha Iyer", "BlueOrbit Analytics", "VP Finance", "Bengaluru", "+91 9898981200", "neha.iyer@blueorbit.ai", ["mutual", "sip"], "field", "captured", "low", "Needs basic orientation and product education before committing investment amount."],
  ["Kabir Nair", "Summit Labs", "Director", "Hyderabad", "+91 9822001144", "kabir@summitlabs.in", ["pms", "wealth"], "stall", "meeting_scheduled", "high", "Liquidity event completed; deploy INR 2.2 crore in next 15 days."],
  ["Meera Patel", "Nexa Realty", "Business Owner", "Ahmedabad", "+91 9730012200", "meera@nexarealty.com", ["tax", "debt"], "field", "qualified", "medium", "Prefers tax-efficient fixed income + hybrid allocation for INR 80 lakh."],
  ["Ishaan Verma", "Orion Foods", "Treasury Head", "Delhi", "+91 9711003344", "ishaan.verma@orionfoods.co", ["aif", "wealth"], "stall", "meeting_done", "high", "Wants AIF category comparison and can deploy INR 1.8 crore soon."],
  ["Ananya Kapoor", "Zenith Infra", "Partner", "Chennai", "+91 9888011122", "ananya.kapoor@zenithinfra.in", ["retirement", "mutual"], "field", "qualified", "medium", "Building retirement corpus with staggered INR 30 lakh + monthly SIP."],
  ["Rohan Gupta", "Pulse Retail", "Founder", "Jaipur", "+91 9991192288", "rohan@pulseretail.in", ["sip", "wealth"], "stall", "captured", "low", "Interested but timeline unclear; requested call next month."],
  ["Pooja Jain", "Astera Exports", "CFO", "Kolkata", "+91 9823456711", "pooja.jain@asteraexports.com", ["pms", "tax"], "field", "meeting_scheduled", "high", "Immediate requirement for tax-optimized INR 2.8 crore investment plan."],
  ["Aarav Bansal", "Crest Pharma", "Director", "Noida", "+91 9765432109", "aarav.bansal@crestpharma.in", ["mutual", "debt"], "stall", "captured", "medium", "Moderate risk investor, considering INR 60 lakh over two tranches."],
  ["Naina Rao", "Horizon Logistics", "VP Finance", "Mumbai", "+91 9845001188", "naina.rao@horizonlogistics.in", ["aif", "legacy"], "field", "meeting_done", "high", "Legacy planning mandate and trust setup; INR 4 crore phased deployment."],
  ["Vihaan Malhotra", "Nova Mobility", "Founder", "Gurugram", "+91 9833004411", "vihaan@novamobility.in", ["wealth", "equity"], "stall", "qualified", "medium", "Open to long-term equity wealth strategy, starting around INR 70 lakh."],
  ["Isha Kulkarni", "Prime Textiles", "Business Owner", "Surat", "+91 9797972244", "isha.kulkarni@primetextiles.in", ["sip", "retirement"], "field", "captured", "low", "Wants only introductory details now; no committed budget yet."],
  ["Kunal Shah", "Alpha Energies", "Director", "Vadodara", "+91 9870011223", "kunal.shah@alphaenergies.in", ["pms", "aif"], "stall", "qualified", "high", "Needs urgent proposal for INR 5 crore allocation across PMS and AIF."],
  ["Aditya Menon", "Evergreen Ventures", "CFO", "Kochi", "+91 9890012233", "aditya.menon@evergreenvc.in", ["tax", "wealth"], "field", "meeting_scheduled", "medium", "Looking for tax harvesting plus balanced growth for INR 1.1 crore."],
];

async function main() {
  await req("PUT", `/${encodeURIComponent(db)}`);

  const docs = [];

  for (let i = 0; i < seeds.length; i += 1) {
    const [name, company, role, city, phone, email, tags, source, stage, quality, text] = seeds[i];
    const leadId = id("lead:seed15");
    const capturedAt = iso(30 + i * 9);
    const updatedAt = iso(15 + i * 6);
    const normalizedPhone = normalizePhone(phone);

    docs.push({
      _id: leadId,
      type: "lead",
      name,
      company,
      role,
      phone,
      email,
      city,
      tags,
      source,
      eventName: "FinIdeas Quality Seed Batch",
      capturedAt,
      capturedBy: `rep_${(i % 6) + 1}`,
      stage,
      qualityScore: quality,
      needsReview: false,
      duplicateCandidateIds: [],
      dismissedCandidateIds: [],
      createdAt: capturedAt,
      updatedAt,
      updatedBy: "seed-batch-15",
      deviceId: `seed-device-${(i % 4) + 1}`,
      normalizedEmail: normalizeEmail(email),
      normalizedPhone,
      phoneLast10: normalizedPhone,
      fieldUpdatedAt: {
        name: updatedAt,
        company: updatedAt,
        role: updatedAt,
        phone: updatedAt,
        email: updatedAt,
        city: updatedAt,
      },
    });

    docs.push({
      _id: id("note:seed15text"),
      type: "note",
      leadId,
      kind: "text",
      text,
      createdBy: `rep_${(i % 6) + 1}`,
      createdAt: iso(12 + i * 5),
      updatedAt: iso(12 + i * 5),
    });

    docs.push({
      _id: id("task:seed15"),
      type: "task",
      leadId,
      title: "Follow-up investment consultation",
      dueAt: new Date(Date.now() + ((i % 7) + 1) * 86_400_000).toISOString(),
      status: "open",
      createdAt: iso(10 + i * 4),
      updatedAt: iso(10 + i * 4),
    });

    docs.push({
      _id: id("event:seed15"),
      type: "event",
      leadId,
      eventType: "lead_created",
      actor: "seed-batch-15",
      payload: { seeded: true, batch: "quality15" },
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
  }

  const result = await req("POST", `/${encodeURIComponent(db)}/_bulk_docs`, { docs });
  const insertedDocs = result.filter((item) => item.ok).length;
  const failedDocs = result.length - insertedDocs;
  const qualityBreakdown = docs
    .filter((doc) => doc.type === "lead")
    .reduce((acc, lead) => {
      acc[lead.qualityScore] = (acc[lead.qualityScore] ?? 0) + 1;
      return acc;
    }, {});

  console.log(
    JSON.stringify(
      {
        insertedDocs,
        failedDocs,
        seededLeads: seeds.length,
        qualityBreakdown,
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
