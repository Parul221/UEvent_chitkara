const express = require("express");

// Free image endpoint (no API key). You can override it from .env if it ever changes.
const AI_IMAGE_BASE = process.env.AI_IMAGE_BASE || "https://image.pollinations.ai/prompt";

// Do not let a request hang forever (image AIs can be slow).
const TIMEOUT_MS = 60 * 1000;

// Helper: keep a number inside a safe range.
const clamp = (n, min, max, fallback) => {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, Math.round(v)));
};

// We receive authenticateToken from server.js so this file reuses the SAME club-login guard.
module.exports = function createAiRouter(authenticateToken) {
  const router = express.Router();

  // GET /api/ai/background?prompt=...&seed=123&width=768&height=960
  router.get("/background", authenticateToken, async (req, res) => {
    try {
      const prompt = String(req.query.prompt || "").trim().slice(0, 500); // max 500 chars
      if (!prompt) return res.status(400).json({ error: "prompt is required" });

      const width = clamp(req.query.width, 256, 1024, 768);
      const height = clamp(req.query.height, 256, 1280, 960);
      const seed = clamp(req.query.seed, 1, 999999, 1); // same seed = same picture, new seed = new picture

      const url =
        `${AI_IMAGE_BASE}/${encodeURIComponent(prompt)}` +
        `?width=${width}&height=${height}&seed=${seed}&nologo=true&model=flux`;

      // AbortController = a "cancel button" for fetch, used for the timeout
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

      let upstream;
      try {
        upstream = await fetch(url, { signal: controller.signal }); // Node 18+ has fetch built in
      } finally {
        clearTimeout(timer);
      }

      if (!upstream.ok) {
        // 429 = "too many requests" (free tier is rate-limited). We pass it on so the frontend can retry.
        return res
          .status(upstream.status === 429 ? 429 : 502)
          .json({ error: `AI image service responded with ${upstream.status}` });
      }

      const contentType = upstream.headers.get("content-type") || "";
      if (!contentType.startsWith("image/")) {
        return res.status(502).json({ error: "AI service did not return an image" });
      }

      const buffer = Buffer.from(await upstream.arrayBuffer()); // raw image bytes
      res.set("Content-Type", contentType);
      res.set("Cache-Control", "no-store");
      return res.send(buffer);
    } catch (error) {
      const timedOut = error && error.name === "AbortError";
      return res
        .status(timedOut ? 504 : 500)
        .json({ error: timedOut ? "AI image took too long" : "AI image failed" });
    }
  });

  return router;
};