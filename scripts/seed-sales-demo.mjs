const base = "http://127.0.0.1:5984";
const db = "finideas_leads";
const auth = Buffer.from("admin:admin123").toString("base64");
const headers = {
  Authorization: `Basic ${auth}`,
  "Content-Type": "application/json",
  Accept: "application/json",
};

const firstNames = ["Aarav", "Vihaan", "Aditya", "Arjun", "Ishaan", "Kabir", "Rohan", "Kunal", "Neha", "Isha", "Riya", "Ananya", "Meera", "Naina", "Pooja"];
const lastNames = ["Sharma", "Verma", "Kapoor", "Mehta", "Gupta", "Iyer", "Nair", "Jain", "Patel", "Bansal"];
const companies = ["Apex Capital", "BlueOrbit", "Nexa Realty", "Vertex Tech", "Orion Foods", "Zenith Infra", "Summit Labs", "Pulse Retail"];
const cities = ["Mumbai", "Delhi", "Bengaluru", "Pune", "Hyderabad", "Chennai", "Ahmedabad"];
const roles = ["Founder", "Director", "CFO", "VP Finance", "Head Treasury", "Business Owner"];
const tagsPool = ["sip", "mutual", "retirement", "tax", "wealth", "aif"];
const stages = ["captured", "qualified", "meeting_scheduled", "meeting_done", "closed_won", "closed_lost"];

function rand(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function iso(timestampMs, offsetMin) {
  return new Date(timestampMs - offsetMin * 60000).toISOString();
}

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

async function main() {
  await req("PUT", `/${encodeURIComponent(db)}`);

  const seedTime = Date.now();
  const leadCount = 48;
  const docs = [];

  for (let i = 0; i < leadCount; i += 1) {
    const first = rand(firstNames);
    const last = rand(lastNames);
    const name = `${first} ${last}`;
    const company = `${rand(companies)} ${1 + (i % 5)}`;
    const city = rand(cities);
    const role = rand(roles);
    const email = `${first.toLowerCase()}.${last.toLowerCase()}${i}.seed@example.com`;
    const phoneDigits = `98${String(10000000 + i).padStart(8, "0")}`;
    const phone = `+91 ${phoneDigits}`;
    const quality = i % 3 === 0 ? "high" : i % 3 === 1 ? "medium" : "low";

    const capturedAt = iso(seedTime, 45 * (i + 1));
    const updatedAt = iso(seedTime, 20 * (i + 1));

    const leadId = `lead:seed_${seedTime}_${i}_${rid()}`;
    const noteId = `note:seed_${seedTime}_${i}_${rid()}`;
    const taskId = `task:seed_${seedTime}_${i}_${rid()}`;
    const eventId = `event:seed_${seedTime}_${i}_${rid()}`;

    docs.push({
      _id: leadId,
      type: "lead",
      name,
      company,
      role,
      phone,
      email,
      city,
      tags: [rand(tagsPool), rand(tagsPool)].filter((v, idx, arr) => arr.indexOf(v) === idx),
      source: i % 2 === 0 ? "stall" : "field",
      eventName: "Finideas Smart Dashboard Demo",
      capturedAt,
      capturedBy: `rep_${(i % 6) + 1}`,
      stage: stages[i % stages.length],
      qualityScore: quality,
      needsReview: false,
      duplicateCandidateIds: [],
      dismissedCandidateIds: [],
      createdAt: capturedAt,
      updatedAt,
      updatedBy: "seed-script",
      deviceId: `seed-device-${(i % 4) + 1}`,
      normalizedEmail: email.toLowerCase(),
      normalizedPhone: phoneDigits,
      phoneLast10: phoneDigits,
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
      _id: noteId,
      type: "note",
      leadId,
      kind: "text",
      text: `Lead discussed ${quality} investment intent for ${company} and requested next-step advisory details around ${rand(tagsPool)}.`,
      createdBy: `rep_${(i % 6) + 1}`,
      createdAt: iso(seedTime, 15 * (i + 1)),
      updatedAt: iso(seedTime, 15 * (i + 1)),
    });

    docs.push({
      _id: taskId,
      type: "task",
      leadId,
      title: i % 2 === 0 ? "Schedule investment consultation" : "Share tailored proposal",
      dueAt: new Date(seedTime + (i % 10 + 1) * 24 * 3600 * 1000).toISOString(),
      status: i % 6 === 0 ? "done" : "open",
      outcome: i % 6 === 0 ? "meeting_set" : undefined,
      nextAction: i % 6 === 0 ? "Prepare allocation plan" : undefined,
      createdAt: iso(seedTime, 12 * (i + 1)),
      updatedAt: iso(seedTime, 8 * (i + 1)),
    });

    docs.push({
      _id: eventId,
      type: "event",
      leadId,
      eventType: "lead_created",
      actor: "seed-script",
      payload: { seeded: true, seq: i + 1 },
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
  }

  const bulk = await req("POST", `/${encodeURIComponent(db)}/_bulk_docs`, { docs }, [201, 202]);
  const inserted = bulk.filter((item) => item.ok).length;
  const failed = bulk.length - inserted;

  const dbInfo = await req("GET", `/${encodeURIComponent(db)}`, undefined, [200]);
  console.log(JSON.stringify({ inserted, failed, dbDocCount: dbInfo.doc_count }, null, 2));
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
