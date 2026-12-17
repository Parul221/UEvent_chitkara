// backend/routes/clubOwnedRoutes.js
// ------------------------------------------------------------------
// PROBLEM THIS FILE SOLVES (simple words):
//   Before: every event had NO owner, so every club's dashboard showed ALL events,
//   and any club could edit or delete any other club's events.
//
//   Now: when a club creates an event/member we stamp it with the club's id (clubId).
//     - "/events/mine" and "/members/mine" return ONLY this club's data.
//     - Edit / delete first check: "is this YOUR event?"  If not -> 403 Forbidden.
//
// This is "authorization" (what are you allowed to do), on top of the
// "authentication" (who are you) that the JWT already gave us.
// ------------------------------------------------------------------
const express = require("express");
const mongoose = require("mongoose");

module.exports = function createClubOwnedRouter(authenticateToken, broadcast) {
  const router = express.Router();

  // The models were already created in server.js, so we just fetch them by name.
  const Event = mongoose.model("Event");
  const Member = mongoose.model("Member");
  const Club = mongoose.model("Club");

  // Extra guard after the JWT check: the token must belong to a REAL club account
  // that STILL EXISTS. A JWT stays valid until it expires, even if the admin deleted the club
  // in the meantime, so we ask the database. Otherwise a deleted club could keep creating events.
  async function requireClub(req, res, next) {
    try {
      const club = req.club || {};
      if (club.role !== "club" || !mongoose.isObjectIdOrHexString(club.id)) {
        return res.status(403).json({ error: "A valid club account is required." });
      }
      const stillThere = await Club.exists({ _id: club.id });
      if (!stillThere) return res.status(401).json({ error: "This club account no longer exists." });
      next();
    } catch (err) {
      console.error("requireClub error:", err);
      res.status(500).json({ error: "Could not verify the club account." });
    }
  }
  const guard = [authenticateToken, requireClub]; // run JWT check first, then club check

  // Does this document belong to the logged-in club?
  const owns = (doc, req) => Boolean(doc && doc.clubId && String(doc.clubId) === String(req.club.id));

  // Copy only the allowed fields from the request body (stops people sneaking in clubId, etc.)
  function pick(body, fields) {
    const out = {};
    fields.forEach((f) => { if (body[f] !== undefined) out[f] = body[f]; });
    return out;
  }

  // ===================== EVENTS =====================

  // GET /api/events/mine  -> only MY club's events
  // (This route is mounted BEFORE "/api/events/:id" in server.js, otherwise "mine" would be read as an id.)
  router.get("/events/mine", ...guard, async (req, res) => {
    try {
      const events = await Event.find({ clubId: req.club.id }).sort({ createdAt: -1 }).lean();
      res.json(events);
    } catch (err) {
      console.error("GET /api/events/mine error:", err);
      res.status(500).json({ error: "Failed to fetch your events" });
    }
  });

  // POST /api/events  -> create an event owned by the logged-in club
  router.post("/events", ...guard, async (req, res) => {
    try {
      const title = String(req.body.title || "").trim();
      if (!title) return res.status(400).json({ error: "Event title is required" });

      const ev = new Event({
        ...pick(req.body, ["date", "time", "location", "description", "image"]),
        title,
        attendees: Number(req.body.attendees) || 0,
        clubId: req.club.id,      // <-- the owner comes from the TOKEN, never from the request body
        clubName: req.club.name,
        createdAt: new Date(),
      });
      await ev.save();
      broadcast({ type: "event_created", event: ev });
      res.status(201).json(ev);
    } catch (err) {
      console.error("POST /api/events error:", err);
      res.status(500).json({ error: "Failed to create event" });
    }
  });

  // PUT /api/events/:id  -> edit (owner only)
  router.put("/events/:id", ...guard, async (req, res) => {
    try {
      if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(404).json({ error: "Event not found" });
      const existing = await Event.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: "Event not found" });
      if (!owns(existing, req)) return res.status(403).json({ error: "You can only edit your own events." });

      const update = pick(req.body, ["title", "date", "time", "location", "attendees", "description", "image"]);
      update.updatedAt = new Date();
      const ev = await Event.findByIdAndUpdate(req.params.id, update, { new: true });
      broadcast({ type: "event_updated", event: ev });
      res.json(ev);
    } catch (err) {
      console.error("PUT /api/events/:id error:", err);
      res.status(500).json({ error: "Failed to update event" });
    }
  });

  // DELETE /api/events/:id  -> delete (owner only)
  router.delete("/events/:id", ...guard, async (req, res) => {
    try {
      if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(404).json({ error: "Event not found" });
      const existing = await Event.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: "Event not found" });
      if (!owns(existing, req)) return res.status(403).json({ error: "You can only delete your own events." });

      await Event.findByIdAndDelete(req.params.id);
      broadcast({ type: "event_deleted", id: req.params.id });
      res.json({ success: true });
    } catch (err) {
      console.error("DELETE /api/events/:id error:", err);
      res.status(500).json({ error: "Failed to delete event" });
    }
  });

  // ===================== MEMBERS =====================
  const MEMBER_FIELDS = ["name", "email", "role", "avatar", "meta"];

  // GET /api/members/mine  -> only MY club's members
  router.get("/members/mine", ...guard, async (req, res) => {
    try {
      const members = await Member.find({ clubId: req.club.id }).sort({ joinedAt: -1 }).lean();
      res.json(members);
    } catch (err) {
      console.error("GET /api/members/mine error:", err);
      res.status(500).json({ error: "Failed to fetch your members" });
    }
  });

  // POST /api/members
  router.post("/members", ...guard, async (req, res) => {
    try {
      const name = String(req.body.name || "").trim();
      if (!name) return res.status(400).json({ error: "Member name is required" });

      const m = new Member({
        ...pick(req.body, MEMBER_FIELDS),
        name,
        avatar: req.body.avatar || "",
        meta: req.body.meta || {},
        clubId: req.club.id,
      });
      await m.save();
      res.status(201).json(m);
    } catch (err) {
      console.error("POST /api/members error:", err);
      res.status(500).json({ error: "Failed to create member" });
    }
  });

  // PUT /api/members/:id (owner only, and only the allowed fields can change)
  router.put("/members/:id", ...guard, async (req, res) => {
    try {
      if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(404).json({ error: "Member not found" });
      const existing = await Member.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: "Member not found" });
      if (!owns(existing, req)) return res.status(403).json({ error: "You can only edit your own club's members." });

      const m = await Member.findByIdAndUpdate(req.params.id, pick(req.body, MEMBER_FIELDS), { new: true });
      res.json(m);
    } catch (err) {
      console.error("PUT /api/members/:id error:", err);
      res.status(500).json({ error: "Failed to update member" });
    }
  });

  // DELETE /api/members/:id (owner only)
  router.delete("/members/:id", ...guard, async (req, res) => {
    try {
      if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(404).json({ error: "Member not found" });
      const existing = await Member.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: "Member not found" });
      if (!owns(existing, req)) return res.status(403).json({ error: "You can only delete your own club's members." });

      await Member.findByIdAndDelete(req.params.id);
      res.json({ success: true });
    } catch (err) {
      console.error("DELETE /api/members/:id error:", err);
      res.status(500).json({ error: "Failed to delete member" });
    }
  });

  return router;
};