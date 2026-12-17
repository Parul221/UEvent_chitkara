// backend/server.js
require("dotenv").config();
const crypto = require("crypto");
const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const connectDB = require("./config/db");
const authRoutes = require("./routes/authRoutes");
const protectedRoutes = require("./routes/protectedRoutes");
const User = require("./models/User");

const app = express();
connectDB();

// Hosts like Render put a proxy in front of the app. This makes req.ip the real visitor IP
// (the admin login limiter needs it).
app.set("trust proxy", 1);

// Accept larger payloads (base64 images)
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

// CORS: set CORS_ORIGIN in .env to your frontend address (comma separated for several),
// e.g. CORS_ORIGIN=https://uevents.vercel.app   If it is not set, every origin is allowed.
const corsOrigins = (process.env.CORS_ORIGIN || "").split(",").map((s) => s.trim()).filter(Boolean);
app.use(cors(corsOrigins.length ? { origin: corsOrigins } : undefined));

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// The secret that signs club and admin tokens. It must come from .env.
// If it is missing we use a RANDOM secret (never a guessable default like "replace_with_your_secret"),
// which means logins stop working after every restart, so set JWT_SECRET in .env and on Render.
let JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  JWT_SECRET = crypto.randomBytes(32).toString("hex");
  console.warn("WARNING: JWT_SECRET is not set in .env. Using a random secret for this run only.");
}

// ---------- Schemas & Models ----------
const { Schema } = mongoose;

const EventSchema = new Schema({
  title: { type: String, required: true },
  date: String,
  time: String,
  location: String,
  attendees: { type: Number, default: 0 },
  description: String,
  image: String, // base64 dataURL or image URL
  clubId: { type: Schema.Types.ObjectId, ref: "Club", default: null, index: true }, // OWNER club
  clubName: String,
  registrations: [
    {
      name: String,
      roll: String,
      email: String,
      group: String,
      semester: String,
      year: String,
      residence: String,
      registeredAt: { type: Date, default: Date.now },
    },
  ],
  createdAt: { type: Date, default: Date.now },
  updatedAt: Date,
});
const Event = mongoose.model("Event", EventSchema);

const ClubSchema = new Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  organizer: String,
  description: String,
  createdAt: { type: Date, default: Date.now },
});
const Club = mongoose.model("Club", ClubSchema);

const MemberSchema = new Schema({
  name: { type: String, required: true },
  email: String,
  role: String,
  joinedAt: { type: Date, default: Date.now },
  avatar: String, // base64 or url
  meta: Schema.Types.Mixed,
  clubId: { type: Schema.Types.ObjectId, ref: "Club", default: null, index: true }, // OWNER club
});
const Member = mongoose.model("Member", MemberSchema);

// Keep your updates buffer & broadcast
let updates = [
  { id: 1, event: "Seminar", update: "Starts at 5 PM" },
  { id: 2, event: "Photography Club", update: "New event announced" },
];

function broadcast(update) {
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(JSON.stringify(update));
    }
  });
}

function toStudentProfile(user) {
  if (!user) return null;
  const source = typeof user.toObject === "function" ? user.toObject() : user;
  return {
    id: source._id,
    name: source.name || "",
    userId: source.userId || "",
    department: source.department || "CSE",
    group: source.group || "",
    semester: source.semester || "",
    year: source.year || "",
    residence: source.residence || "",
    email: source.email || "",
    isVerified: Boolean(source.isVerified),
  };
}

// Find a club by email ignoring upper/lower case ("Football@x.com" = "football@x.com").
// Old clubs were saved with whatever case the user typed, so we cannot just lowercase the search.
const escapeRegex = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const findClubByEmail = (email) => Club.findOne({ email: new RegExp(`^${escapeRegex(email)}$`, "i") });

// ---------- Auth middleware ----------
// Checks the token is real and not expired. (Who is allowed to do WHAT is decided by the routes.)
function authenticateToken(req, res, next) {
  const authHeader = req.headers["authorization"];
  if (!authHeader) return res.status(401).json({ error: "Missing Authorization header" });

  const parts = authHeader.split(" ");
  if (parts.length !== 2) return res.status(401).json({ error: "Malformed Authorization header" });

  const token = parts[1];
  jwt.verify(token, JWT_SECRET, (err, decoded) => {
    if (err) return res.status(401).json({ error: "Invalid token" });
    req.club = decoded;
    next();
  });
}

// ---------- Routes ----------
// IMPORTANT: these lines must stay BELOW the models and JWT_SECRET above (they use them),
// and ABOVE the "/api/events/:id" routes below (so "/api/events/mine" is not read as an id).
app.use("/api/auth", authRoutes);
app.use("/api/protected", protectedRoutes);
app.use("/api/ai", require("./routes/aiRoutes")(authenticateToken)); // AI poster backgrounds
app.use("/api/admin", require("./routes/adminRoutes")(JWT_SECRET)); // admin panel API
app.use("/api", require("./routes/clubOwnedRoutes")(authenticateToken, broadcast)); // club-owned events + members

// Basic health
app.get("/", (req, res) => res.send("Backend up"));

// Club registration
app.post("/api/club-register", async (req, res) => {
  try {
    const { name, email, password, organizer, description } = req.body ?? {};
    if (!name || !email || !password) {
      return res.status(400).json({ error: "Club name, email and password are required." });
    }
    const cleanEmail = String(email).trim().toLowerCase();
    if (!/\S+@\S+\.\S+/.test(cleanEmail)) {
      return res.status(400).json({ error: "Invalid email format." });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ error: "Password must be at least 6 characters." });
    }

    const exists = await findClubByEmail(cleanEmail);
    if (exists) return res.status(400).json({ error: "Club already registered." });

    const club = await Club.create({
      name: String(name).trim(),
      email: cleanEmail,
      password: await bcrypt.hash(String(password), 10),
      organizer: organizer || "",
      description: description || "",
    });

    const clubPayload = { id: club._id, name: club.name, email: club.email, role: "club" };
    const token = jwt.sign(clubPayload, JWT_SECRET, { expiresIn: "2h" });
    return res.status(201).json({ token, club: clubPayload });
  } catch (err) {
    console.error("POST /api/club-register error:", err);
    return res.status(500).json({ error: "Failed to register club" });
  }
});

// Club login - returns JWT + club info
app.post("/api/club-login", async (req, res) => {
  try {
    const { email, password } = req.body ?? {};
    if (!email || !password) return res.status(400).json({ error: "Email and password are required." });
    const cleanEmail = String(email).trim();
    if (!/\S+@\S+\.\S+/.test(cleanEmail)) return res.status(400).json({ error: "Invalid email format." });

    const club = await findClubByEmail(cleanEmail);
    // Unknown email OR wrong password gives the SAME answer, so nobody can find out which emails exist.
    if (!club || !(await bcrypt.compare(String(password), club.password))) {
      return res.status(401).json({ error: "Invalid club credentials." });
    }

    const clubPayload = { id: club._id, name: club.name, email: club.email, role: "club" };
    const token = jwt.sign(clubPayload, JWT_SECRET, { expiresIn: "2h" });
    return res.json({ token, club: clubPayload });
  } catch (err) {
    console.error("POST /api/club-login error:", err);
    return res.status(500).json({ error: "Login failed" });
  }
});

// Updates endpoints (existing)
app.post("/api/add-update", authenticateToken, (req, res) => {
  if (!req.club || req.club.role !== "club") return res.status(403).json({ error: "Club accounts only" });
  const { event, update } = req.body ?? {};
  if (!event || !update) return res.status(400).json({ error: "event and update required" });
  const newUpdate = { id: updates.length + 1, event, update };
  updates.push(newUpdate);
  broadcast(newUpdate);
  res.json({ success: true, update: newUpdate });
});
app.get("/api/updates", (req, res) => res.json(updates));

// ---------- Events API (public reads + student registration) ----------
// Creating, editing and deleting events/members (club only, owner only) lives in
// routes/clubOwnedRoutes.js

// GET /api/events  -> list all events (public)
app.get("/api/events", async (req, res) => {
  try {
    const events = await Event.find().sort({ createdAt: -1 }).lean();
    res.json(events);
  } catch (err) {
    console.error("GET /api/events error:", err);
    res.status(500).json({ error: "Failed to fetch events" });
  }
});

// GET /api/events/:id -> event details (public)
app.get("/api/events/:id", async (req, res) => {
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(404).json({ error: "Event not found" });
    const ev = await Event.findById(req.params.id).lean();
    if (!ev) return res.status(404).json({ error: "Event not found" });
    res.json(ev);
  } catch (err) {
    console.error("GET /api/events/:id error:", err);
    res.status(500).json({ error: "Failed to fetch event" });
  }
});

// POST /api/events/:id/register -> student event registration (public)
app.post("/api/events/:id/register", async (req, res) => {
  try {
    const { name, roll, email, group, semester, year, residence } = req.body ?? {};
    if (!name || !roll || !email) {
      return res.status(400).json({ error: "Name, roll number and email are required." });
    }
    if (!/\S+@\S+\.\S+/.test(email)) {
      return res.status(400).json({ error: "Invalid email format." });
    }

    if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(404).json({ error: "Event not found" });
    const ev = await Event.findById(req.params.id);
    if (!ev) return res.status(404).json({ error: "Event not found" });

    const alreadyRegistered = (ev.registrations || []).some(
      (entry) =>
        String(entry.email || "").toLowerCase() === String(email).toLowerCase() ||
        String(entry.roll || "").toLowerCase() === String(roll).toLowerCase()
    );
    if (alreadyRegistered) {
      return res.status(409).json({ error: "Student is already registered for this event." });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const registration = {
      name: String(name).trim(),
      roll: String(roll).trim(),
      email: normalizedEmail,
      group: group || "",
      semester: semester || "",
      year: year || "",
      residence: residence || "",
    };

    ev.registrations.push(registration);
    ev.attendees = Number(ev.attendees || 0) + 1;
    ev.updatedAt = new Date();
    await ev.save();

    const user = await User.findOneAndUpdate(
      { email: normalizedEmail },
      {
        $set: {
          name: registration.name,
          userId: registration.roll,
          group: registration.group,
          semester: registration.semester,
          year: registration.year,
          residence: registration.residence,
        },
        $setOnInsert: {
          email: normalizedEmail,
          department: "CSE",
          isVerified: false,
        },
      },
      { new: true, upsert: true }
    );

    broadcast({ type: "event_registration", eventId: ev._id, attendees: ev.attendees });
    res.status(201).json({
      success: true,
      message: "Registration successful.",
      attendees: ev.attendees,
      event: ev,
      user: toStudentProfile(user),
      registration,
    });
  } catch (err) {
    console.error("POST /api/events/:id/register error:", err);
    res.status(500).json({ error: "Failed to register for event" });
  }
});

// ---------- Members API (public reads) ----------

// GET /api/members -> list members (public)
app.get("/api/members", async (req, res) => {
  try {
    const members = await Member.find().sort({ joinedAt: -1 }).lean();
    res.json(members);
  } catch (err) {
    console.error("GET /api/members error:", err);
    res.status(500).json({ error: "Failed to fetch members" });
  }
});

// GET /api/members/:id -> single member (public)
app.get("/api/members/:id", async (req, res) => {
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(404).json({ error: "Member not found" });
    const mem = await Member.findById(req.params.id).lean();
    if (!mem) return res.status(404).json({ error: "Member not found" });
    res.json(mem);
  } catch (err) {
    console.error("GET /api/members/:id error:", err);
    res.status(500).json({ error: "Failed to fetch member" });
  }
});

// ---------- WebSocket ----------
wss.on("connection", (ws) => {
  console.log("New client connected");
  // send current updates buffer on connect
  ws.send(JSON.stringify(updates));
  ws.on("close", () => console.log("Client disconnected"));
});

// ---------- Error handler (must be the LAST app.use) ----------
// Without it, errors like "image too large" come back as an HTML page instead of JSON.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error("Unhandled error:", err);
  res.status(status).json({
    error:
      status === 413 ? "The image or request is too large (limit 10 MB)."
      : status < 500 ? "Bad request."
      : "Something went wrong.",
  });
});

// Start server
const PORT = process.env.PORT || 5000;
server.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));