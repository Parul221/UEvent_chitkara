// backend/scripts/assignOwners.js
// ------------------------------------------------------------------
// RUN THIS ONCE:   cd backend   then   node scripts/assignOwners.js
//
// WHY: events and members created BEFORE the ownership fix have no owner (no clubId).
// Only you know which club each one belongs to, so this script asks you, one by one.
//   - It shows the list of clubs.
//   - For each event/member without an owner you type the club number (or press Enter to skip).
//   - Nothing is changed until you type "yes" at the end.
// It is safe to run again later: it only shows items that still have no owner.
// ------------------------------------------------------------------
require("dotenv").config();
const mongoose = require("mongoose");
const readline = require("readline/promises");
const { stdin: input, stdout: output } = require("process");

const NO_OWNER = { $or: [{ clubId: { $exists: false } }, { clubId: null }] };

async function main() {
  if (!process.env.MONGO_URI) {
    console.error("MONGO_URI is missing. Run this from the backend folder (where .env is).");
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection;

  // We use the raw collections so this script does not depend on server.js
  const clubs = await db.collection("clubs").find({}).toArray();
  const events = await db.collection("events").find(NO_OWNER).toArray();
  const members = await db.collection("members").find(NO_OWNER).toArray();

  if (clubs.length === 0) {
    console.log("No clubs found. Register a club first.");
    return;
  }
  if (events.length === 0 && members.length === 0) {
    console.log("Nothing to do: every event and member already has an owner.");
    return;
  }

  console.log("\nCLUBS:");
  clubs.forEach((c, i) => console.log(`  ${i + 1}. ${c.name}  (${c.email})`));

  const rl = readline.createInterface({ input, output });
  const plan = []; // what we are going to change

  async function ask(kind, collection, docs, label) {
    if (docs.length === 0) return;
    console.log(`\n${kind.toUpperCase()} WITHOUT AN OWNER (${docs.length}):`);
    for (const d of docs) {
      const answer = (await rl.question(`  "${label(d)}"  -> club number (Enter = skip): `)).trim();
      if (!answer) continue;
      const club = clubs[Number(answer) - 1];
      if (!club) { console.log("    not a valid number, skipped."); continue; }
      plan.push({ collection, id: d._id, club, text: `${kind}: "${label(d)}" -> ${club.name}` });
    }
  }

  await ask("event", "events", events, (e) => `${e.title}${e.date ? " | " + e.date : ""}`);
  await ask("member", "members", members, (m) => `${m.name}${m.role ? " | " + m.role : ""}`);

  if (plan.length === 0) {
    console.log("\nNo changes chosen.");
    rl.close();
    return;
  }

  console.log("\nCHANGES TO APPLY:");
  plan.forEach((p) => console.log("  - " + p.text));
  const ok = (await rl.question('\nType "yes" to save these changes: ')).trim().toLowerCase();
  rl.close();
  if (ok !== "yes") { console.log("Cancelled. Nothing was changed."); return; }

  for (const p of plan) {
    const set = { clubId: p.club._id };
    if (p.collection === "events") set.clubName = p.club.name;
    await db.collection(p.collection).updateOne({ _id: p.id }, { $set: set });
  }
  console.log(`Done. Updated ${plan.length} item(s).`);
}

main()
  .catch((err) => { console.error("Script failed:", err.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());