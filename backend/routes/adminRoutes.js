// backend/routes/adminRoutes.js
// ------------------------------------------------------------------
// ADMIN API (read-only). What it gives the admin panel:
//   POST /api/admin/login        -> admin email + password -> admin JWT
//   GET  /api/admin/stats        -> totals (students, clubs, events, registrations...)
//   GET  /api/admin/students     -> every student (+ last login, login count, registrations)
//   GET  /api/admin/students/:id -> one student + the events they registered for
//   GET  /api/admin/clubs        -> every club (+ events / members / registrations counts)
//   GET  /api/admin/clubs/:id    -> one club + its events + its members
//   GET  /api/admin/events       -> every event (+ owner club, registration count)
//   GET  /api/admin/events/:id   -> one event + full registrants list
//   GET  /api/admin/members      -> every club member (+ which club)
//   DELETE /api/admin/events/:id   -> delete an event (and its registrations)
//   DELETE /api/admin/members/:id  -> remove a club member
//   DELETE /api/admin/students/:id -> delete a student account
//   DELETE /api/admin/clubs/:id    -> delete a club AND all its events + members
//
// HOW IS THE ADMIN PROTECTED?
//   1. The admin email/password live ONLY in the .env file (never in the code or GitHub).
//   2. Login returns a JWT with role: "admin" (club tokens say "club", so they cannot get in).
//   3. Every route below runs requireAdmin first: verify the JWT, then check role === "admin".
//   4. Every delete is written to the server log (who deleted what).
//   5. Password hashes are NEVER sent (we remove the password field from every response).
//   6. Login attempts are limited, so nobody can guess the password by trying thousands.
// ------------------------------------------------------------------
const express = require("express");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const User = require("../models/User");
const Otp = require("../models/Otp");

module.exports = function createAdminRouter(JWT_SECRET) {
  const router = express.Router();
  const Club = mongoose.model("Club");
  const Event = mongoose.model("Event");
  const Member = mongoose.model("Member");

  // ---------- helpers ----------
  // Compare two texts without leaking (through timing) how many characters matched.
  const sha = (text) => crypto.createHash("sha256").update(String(text)).digest();
  const safeEqual = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));

  // Login attempt limiter (in memory): max 5 wrong tries per IP and 50 in total, per 15 minutes.
  const WINDOW_MS = 15 * 60 * 1000;
  const perIp = new Map();
  let globalFails = { count: 0, resetAt: Date.now() + WINDOW_MS };
  function isBlocked(ip) {
    const now = Date.now();
    if (now > globalFails.resetAt) globalFails = { count: 0, resetAt: now + WINDOW_MS };
    const rec = perIp.get(ip);
    if (rec && now > rec.resetAt) perIp.delete(ip);
    const current = perIp.get(ip);
    return (current && current.count >= 5) || globalFails.count >= 50;
  }
  function recordFail(ip) {
    const now = Date.now();
    const rec = perIp.get(ip) || { count: 0, resetAt: now + WINDOW_MS };
    rec.count += 1;
    perIp.set(ip, rec);
    globalFails.count += 1;
  }

  // The guard used by every admin route
  function requireAdmin(req, res, next) {
    const header = req.headers.authorization || "";
    const [scheme, token] = header.split(" ");
    if (scheme !== "Bearer" || !token) return res.status(401).json({ error: "Admin login required" });
    jwt.verify(token, JWT_SECRET, (err, decoded) => {
      if (err) return res.status(401).json({ error: "Invalid or expired admin token" });
      if (decoded.role !== "admin") return res.status(403).json({ error: "Admins only" });
      req.admin = decoded;
      next();
    });
  }

  const asyncRoute = (fn) => (req, res) =>
    fn(req, res).catch((err) => {
      console.error(`${req.method} ${req.originalUrl} error:`, err);
      res.status(500).json({ error: "Admin request failed" });
    });

  const lower = (v) => String(v || "").trim().toLowerCase();
  const tally = (map, key) => map.set(key, (map.get(key) || 0) + 1);

  // ---------- login ----------
  router.post("/login", asyncRoute(async (req, res) => {
    const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
    const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
      return res.status(503).json({ error: "Admin login is not configured on the server." });
    }

    const ip = req.ip || "unknown";
    if (isBlocked(ip)) return res.status(429).json({ error: "Too many attempts. Try again in 15 minutes." });

    const { email, password } = req.body ?? {};
    // evaluate BOTH checks before deciding, so the response time does not reveal which one failed
    const emailOk = safeEqual(lower(email), lower(ADMIN_EMAIL));
    const passwordOk = safeEqual(password ?? "", ADMIN_PASSWORD);
    if (!(emailOk && passwordOk)) {
      recordFail(ip);
      return res.status(401).json({ error: "Invalid admin credentials." });
    }

    const token = jwt.sign({ role: "admin", email: lower(ADMIN_EMAIL) }, JWT_SECRET, { expiresIn: "4h" });
    res.json({ token, admin: { email: lower(ADMIN_EMAIL), role: "admin" } });
  }));

  // everything below needs an admin token
  router.use(requireAdmin);

  // ---------- stats ----------
  router.get("/stats", asyncRoute(async (req, res) => {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [students, verifiedStudents, activeLast24h, clubs, members, events] = await Promise.all([
      User.countDocuments(),
      User.countDocuments({ isVerified: true }),
      User.countDocuments({ lastLoginAt: { $gte: since } }),
      Club.countDocuments(),
      Member.countDocuments(),
      Event.find().select("registrations clubId").lean(),
    ]);
    res.json({
      students,
      verifiedStudents,
      activeLast24h,
      clubs,
      members,
      events: events.length,
      totalRegistrations: events.reduce((sum, e) => sum + (e.registrations ? e.registrations.length : 0), 0),
      eventsWithoutOwner: events.filter((e) => !e.clubId).length,
      generatedAt: new Date().toISOString(),
    });
  }));

  // ---------- students ----------
  router.get("/students", asyncRoute(async (req, res) => {
    const [students, events] = await Promise.all([
      User.find().select("-password").sort({ createdAt: -1 }).lean(),
      Event.find().select("registrations").lean(),
    ]);
    const counts = new Map();
    events.forEach((e) => (e.registrations || []).forEach((r) => tally(counts, lower(r.email))));
    res.json(students.map((s) => ({ ...s, registrationsCount: counts.get(lower(s.email)) || 0 })));
  }));

  router.get("/students/:id", asyncRoute(async (req, res) => {
    if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(404).json({ error: "Student not found" });
    const student = await User.findById(req.params.id).select("-password").lean();
    if (!student) return res.status(404).json({ error: "Student not found" });

    const events = await Event.find().select("-image").lean();
    const registeredEvents = [];
    events.forEach((e) => {
      const reg = (e.registrations || []).find((r) => lower(r.email) === lower(student.email));
      if (reg) {
        registeredEvents.push({
          eventId: e._id, title: e.title, date: e.date, time: e.time, location: e.location,
          clubName: e.clubName || "", registeredAt: reg.registeredAt,
        });
      }
    });
    res.json({ student, registeredEvents });
  }));

  // ---------- clubs ----------
  router.get("/clubs", asyncRoute(async (req, res) => {
    const [clubs, events, members] = await Promise.all([
      Club.find().select("-password").sort({ createdAt: -1 }).lean(),
      Event.find().select("clubId registrations").lean(),
      Member.find().select("clubId").lean(),
    ]);
    const eventCounts = new Map(), regCounts = new Map(), memberCounts = new Map();
    events.forEach((e) => {
      const key = String(e.clubId || "");
      tally(eventCounts, key);
      regCounts.set(key, (regCounts.get(key) || 0) + (e.registrations ? e.registrations.length : 0));
    });
    members.forEach((m) => tally(memberCounts, String(m.clubId || "")));
    res.json(clubs.map((c) => ({
      ...c,
      eventsCount: eventCounts.get(String(c._id)) || 0,
      registrationsCount: regCounts.get(String(c._id)) || 0,
      membersCount: memberCounts.get(String(c._id)) || 0,
    })));
  }));

  router.get("/clubs/:id", asyncRoute(async (req, res) => {
    if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(404).json({ error: "Club not found" });
    const club = await Club.findById(req.params.id).select("-password").lean();
    if (!club) return res.status(404).json({ error: "Club not found" });

    const [events, members] = await Promise.all([
      Event.find({ clubId: club._id }).select("-image").sort({ createdAt: -1 }).lean(),
      Member.find({ clubId: club._id }).select("-avatar").sort({ joinedAt: -1 }).lean(),
    ]);
    res.json({
      club,
      events: events.map(({ registrations, ...e }) => ({ ...e, registrationsCount: (registrations || []).length })),
      members,
    });
  }));

  // ---------- events ----------
  router.get("/events", asyncRoute(async (req, res) => {
    const events = await Event.find().select("-image").sort({ createdAt: -1 }).lean();
    res.json(events.map(({ registrations, ...e }) => ({ ...e, registrationsCount: (registrations || []).length })));
  }));

  router.get("/events/:id", asyncRoute(async (req, res) => {
    if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(404).json({ error: "Event not found" });
    const event = await Event.findById(req.params.id).select("-image").lean();
    if (!event) return res.status(404).json({ error: "Event not found" });
    res.json(event);
  }));

  // ---------- members ----------
  router.get("/members", asyncRoute(async (req, res) => {
    const [members, clubs] = await Promise.all([
      Member.find().select("-avatar").sort({ joinedAt: -1 }).lean(),
      Club.find().select("name").lean(),
    ]);
    const names = new Map(clubs.map((c) => [String(c._id), c.name]));
    res.json(members.map((m) => ({ ...m, clubName: names.get(String(m.clubId)) || "" })));
  }));

  // ---------- delete (admin power) ----------
  // A short line in the server log for every delete: "who deleted what".
  const audit = (req, text) => console.log(`[ADMIN ${req.admin.email}] ${text}`);
  const badId = (req) => !mongoose.isObjectIdOrHexString(req.params.id);

  router.delete("/events/:id", asyncRoute(async (req, res) => {
    if (badId(req)) return res.status(404).json({ error: "Event not found" });
    const event = await Event.findByIdAndDelete(req.params.id);
    if (!event) return res.status(404).json({ error: "Event not found" });
    audit(req, `deleted event "${event.title}" (${event._id})`);
    res.json({ success: true });
  }));

  router.delete("/members/:id", asyncRoute(async (req, res) => {
    if (badId(req)) return res.status(404).json({ error: "Member not found" });
    const member = await Member.findByIdAndDelete(req.params.id);
    if (!member) return res.status(404).json({ error: "Member not found" });
    audit(req, `deleted member "${member.name}" (${member._id})`);
    res.json({ success: true });
  }));

  router.delete("/students/:id", asyncRoute(async (req, res) => {
    if (badId(req)) return res.status(404).json({ error: "Student not found" });
    const student = await User.findByIdAndDelete(req.params.id);
    if (!student) return res.status(404).json({ error: "Student not found" });
    await Otp.deleteMany({ email: student.email }); // remove any pending login code too
    audit(req, `deleted student ${student.email} (${student._id})`);
    res.json({ success: true });
  }));

  // Deleting a club also deletes its events and members. Otherwise they would be left
  // behind with an owner that no longer exists, and nobody could edit them.
  router.delete("/clubs/:id", asyncRoute(async (req, res) => {
    if (badId(req)) return res.status(404).json({ error: "Club not found" });
    const club = await Club.findById(req.params.id).select("name").lean();
    if (!club) return res.status(404).json({ error: "Club not found" });
    const [events, members] = await Promise.all([
      Event.deleteMany({ clubId: club._id }),
      Member.deleteMany({ clubId: club._id }),
    ]);
    await Club.findByIdAndDelete(club._id);
    const deletedEvents = (events && events.deletedCount) || 0;
    const deletedMembers = (members && members.deletedCount) || 0;
    audit(req, `deleted club "${club.name}" (${club._id}) with ${deletedEvents} event(s) and ${deletedMembers} member(s)`);
    res.json({ success: true, deletedEvents, deletedMembers });
  }));

  return router;
};