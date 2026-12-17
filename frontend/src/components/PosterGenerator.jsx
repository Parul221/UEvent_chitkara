// frontend/src/components/PosterGenerator.jsx
// ------------------------------------------------------------------
// WHAT THIS COMPONENT DOES (simple words):
//   1. The club types basic info (title, date, venue...).
//   2. We make 4 poster designs.
//   3. AI paints a different BACKGROUND picture for each design.
//   4. OUR CODE writes the text (title, date, venue) on top using a <canvas>.
//   5. The club picks one -> it becomes the event banner (or they download it).
//
// WHY don't we let the AI write the text?
//   Image AIs are bad at spelling ("CodeSprnit 2O26"). So: AI = art, our code = text.
//   That way the title/date on the poster is always 100% correct.
//
// WHAT IF the AI service is slow or down?
//   Every poster is drawn instantly with a gradient background first.
//   AI art replaces it when (and if) it arrives. The feature never "fails".
// ------------------------------------------------------------------
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { API_BASE } from "../config/api";

// ---------- 1. Poster size (4:5 ratio, good for Instagram/WhatsApp) ----------
const W = 800;
const H = 1000;

// ---------- 2. The 4 design styles ----------
// from/to = gradient colours, accent = highlight colour, text = text colour,
// overlay = colour of the fade behind the text, align = left/center,
// style = the look we ask the AI for. The event topic is put FIRST in the prompt (see buildPrompt)
// so the picture matches the event (wildlife -> animals, music -> instruments...)
const VARIANTS = [
  {
    id: "neon",
    name: "Neon Night",
    style: "cinematic neon lighting, glowing magenta and cyan, moody night atmosphere",
    from: "#0b1020", to: "#5b21b6", accent: "#22d3ee", text: "#ffffff",
    overlay: "0,0,0", align: "left", weight: 900, shadow: true,
    font: "'Segoe UI', 'Helvetica Neue', Arial, sans-serif", seed: 11,
  },
  {
    id: "festival",
    name: "Festival",
    style: "vibrant saturated colors, orange pink and yellow, joyful energy, colorful paint splash accents",
    from: "#9f1239", to: "#f97316", accent: "#fde047", text: "#ffffff",
    overlay: "0,0,0", align: "center", weight: 900, shadow: true,
    font: "'Segoe UI', 'Helvetica Neue', Arial, sans-serif", seed: 22,
  },
  {
    id: "soft",
    name: "Soft Minimal",
    style: "bright pastel colors, flat vector illustration, simple friendly shapes, clean modern design",
    from: "#e0f2fe", to: "#fde68a", accent: "#be123c", text: "#0f172a",
    overlay: "255,255,255", align: "left", weight: 700, shadow: false,
    font: "'Segoe UI', 'Helvetica Neue', Arial, sans-serif", seed: 33,
  },
  {
    id: "gold",
    name: "Royal Gold",
    style: "dark navy and gold color palette, elegant luxury mood, dramatic golden light",
    from: "#0b132b", to: "#3a2e0f", accent: "#fbbf24", text: "#fff7e0",
    overlay: "0,0,0", align: "center", weight: 700, shadow: true,
    font: "Georgia, 'Times New Roman', serif", seed: 44,
  },
];

// NOTE: never write the word "poster" here - the AI then draws a poster hanging on a wall.
const PROMPT_SUFFIX =
  ", main subject in the upper half, calm empty space in the lower half, full-frame artwork, no text, no letters, no words, no frame, no border, no mockup, no watermark";

// Topic first, style second. Image AIs pay most attention to the first words.
function buildPrompt(variant, snap) {
  // "violin , flute,guitar" -> "violin, flute, guitar" (clean spaces, remove empty and repeated words)
  const things = String(snap.vibe || "")
    .split(",")
    .map((t) => t.trim())
    .filter((t, i, all) => t && all.indexOf(t) === i);
  const subject = [...things, (snap.title || "").trim()].filter(Boolean).join(", ");
  return `${subject}, ${variant.style}${PROMPT_SUFFIX}`;
}

const STATUS_TEXT = {
  waiting: "In queue...",
  painting: "AI is painting...",
  ai: "AI art ready",
  fallback: "Gradient only (AI was busy)",
};

// ---------- 3. Small helpers ----------
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// "2026-06-12" -> "12 Jun 2026"  (we split the text by hand to avoid timezone surprises)
function prettyDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || "");
  if (!m) return value || "";
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

// "17:00" -> "5:00 PM"
function prettyTime(value) {
  const m = /^(\d{1,2}):(\d{2})/.exec(value || "");
  if (!m) return value || "";
  let h = Number(m[1]);
  const suffix = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${m[2]} ${suffix}`;
}

// Break a long sentence into lines that fit a width (canvas does not wrap text by itself)
function wrapText(ctx, text, maxWidth) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth || !line) {
      line = test;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

// Turn the picture bytes we got from our server into an <img> the canvas can draw
function blobToImage(blob) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });
}

// ---------- 4. Draw ONE poster on a canvas and return it as a JPEG data URL ----------
function renderPoster(variant, info, bgImage) {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  const v = variant;

  // 4a. background gradient
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, v.from);
  g.addColorStop(1, v.to);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // 4b. AI picture (cropped to fill, like CSS object-fit: cover) or decorative circles
  if (bgImage) {
    const scale = Math.max(W / bgImage.width, H / bgImage.height);
    const dw = bgImage.width * scale;
    const dh = bgImage.height * scale;
    // We ask the AI for a slightly TALLER picture (768x1024) and keep its top edge,
    // so the bottom ~6% (where the free service puts its small logo) is cropped away.
    ctx.drawImage(bgImage, (W - dw) / 2, 0, dw, dh);
  } else {
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = v.accent;
    ctx.beginPath(); ctx.arc(W * 0.8, H * 0.2, 220, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(W * 0.15, H * 0.45, 140, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
  }

  // 4c. dark (or light) fade at the bottom + top so text is always readable
  const bottomFade = ctx.createLinearGradient(0, H * 0.2, 0, H);
  bottomFade.addColorStop(0, `rgba(${v.overlay},0)`);
  bottomFade.addColorStop(0.55, `rgba(${v.overlay},0.35)`);
  bottomFade.addColorStop(1, `rgba(${v.overlay},0.88)`);
  ctx.fillStyle = bottomFade;
  ctx.fillRect(0, 0, W, H);

  const topFade = ctx.createLinearGradient(0, 0, 0, 220);
  topFade.addColorStop(0, `rgba(${v.overlay},0.55)`);
  topFade.addColorStop(1, `rgba(${v.overlay},0)`);
  ctx.fillStyle = topFade;
  ctx.fillRect(0, 0, W, 220);

  // 4d. text setup
  const margin = 64;
  const maxW = W - margin * 2;
  const center = v.align === "center";
  const x = center ? W / 2 : margin;
  ctx.textAlign = center ? "center" : "left";
  ctx.textBaseline = "alphabetic";

  const shadowOn = () => {
    if (!v.shadow) return;
    ctx.shadowColor = "rgba(0,0,0,0.45)";
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 2;
  };
  const shadowOff = () => {
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
  };

  ctx.fillStyle = v.text;
  shadowOn();

  // club name at the top
  if (info.clubName) {
    ctx.font = `600 30px ${v.font}`;
    ctx.fillText(info.clubName, x, 96, maxW);
  }

  // We now build the bottom part UPWARDS: footer -> details -> bar -> tagline -> title
  let y = H - 60;

  ctx.font = `500 24px ${v.font}`;
  ctx.globalAlpha = 0.85;
  ctx.fillText("Register on UEvents", x, y, maxW);
  ctx.globalAlpha = 1;
  y -= 70;

  // details: "12 Jun 2026  |  5:00 PM" and the venue
  const dateTime = [prettyDate(info.date), prettyTime(info.time)].filter(Boolean).join("   |   ");
  const details = [dateTime, info.location].filter(Boolean);
  ctx.font = `600 36px ${v.font}`;
  for (let i = details.length - 1; i >= 0; i--) {
    ctx.fillStyle = i === 0 && dateTime ? v.accent : v.text; // date line gets the accent colour
    ctx.fillText(details[i], x, y, maxW);
    y -= 52;
  }
  y -= 4;

  // small accent bar
  shadowOff();
  ctx.fillStyle = v.accent;
  const barW = 110;
  ctx.fillRect(center ? x - barW / 2 : x, y - 8, barW, 8);
  y -= 44;
  shadowOn();

  // tagline (optional, max 2 lines)
  if (info.tagline) {
    ctx.fillStyle = v.text;
    ctx.font = `italic 400 32px ${v.font}`;
    const tLines = wrapText(ctx, info.tagline, maxW).slice(0, 2);
    for (let i = tLines.length - 1; i >= 0; i--) {
      ctx.fillText(tLines[i], x, y, maxW);
      y -= 42;
    }
    y -= 24; // breathing space between title and tagline
  }

  // title: start big, shrink until it fits in 3 lines
  ctx.fillStyle = v.text;
  const sizes = [88, 80, 72, 64, 56, 48, 44];
  let size = sizes[0];
  let lines = [];
  for (const s of sizes) {
    size = s;
    ctx.font = `${v.weight} ${size}px ${v.font}`;
    lines = wrapText(ctx, info.title, maxW);
    if (lines.length <= 3) break;
  }
  if (lines.length > 3) {
    lines = lines.slice(0, 3);
    lines[2] = `${lines[2]}...`;
  }
  const lineHeight = size * 1.12;
  for (let i = lines.length - 1; i >= 0; i--) {
    ctx.fillText(lines[i], x, y, maxW);
    y -= lineHeight;
  }

  return canvas.toDataURL("image/jpeg", 0.88);
}

// ---------- 4b. Wide BANNER version (this is what your event cards show) ----------
// Event cards crop every image to a wide strip (about 2:1 up to 4:1). A tall poster loses its title.
// So the banner keeps ALL text in the middle band, where every crop still shows it.
const BW = 1280;
const BH = 512;
function renderBanner(variant, info, bgImage) {
  const canvas = document.createElement("canvas");
  canvas.width = BW;
  canvas.height = BH;
  const ctx = canvas.getContext("2d");
  const v = variant;

  const g = ctx.createLinearGradient(0, 0, BW, BH);
  g.addColorStop(0, v.from);
  g.addColorStop(1, v.to);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, BW, BH);

  if (bgImage) {
    const scale = Math.max(BW / bgImage.width, BH / bgImage.height);
    const dw = bgImage.width * scale;
    const dh = bgImage.height * scale;
    ctx.drawImage(bgImage, (BW - dw) / 2, (BH - dh) / 2, dw, dh); // centre crop
  } else {
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = v.accent;
    ctx.beginPath(); ctx.arc(BW * 0.85, BH * 0.1, 200, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(BW * 0.1, BH * 0.9, 150, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
  }

  // even fade over the whole banner so text is readable on any art
  ctx.fillStyle = `rgba(${v.overlay},0.5)`;
  ctx.fillRect(0, 0, BW, BH);

  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  if (v.shadow) {
    ctx.shadowColor = "rgba(0,0,0,0.5)";
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 2;
  }

  const x = BW / 2;
  const maxW = BW * 0.76; // keep away from the left/right edges (narrow cards crop the sides)

  // title: max 2 lines
  let size = 76;
  let lines = [];
  for (const s of [76, 68, 60, 52, 46, 40]) {
    size = s;
    ctx.font = `${v.weight} ${size}px ${v.font}`;
    lines = wrapText(ctx, info.title, maxW);
    if (lines.length <= 2) break;
  }
  if (lines.length > 2) {
    lines = lines.slice(0, 2);
    lines[1] = `${lines[1]}...`;
  }

  const dateTime = [prettyDate(info.date), prettyTime(info.time)].filter(Boolean).join("   |   ");
  const details = [dateTime, info.location].filter(Boolean).join("   \u2022   ");

  // vertically centre the whole text block
  const titleH = lines.length * size * 1.12;
  const total = (info.clubName ? 38 : 0) + titleH + (details ? 48 : 0);
  let y = (BH - total) / 2;

  if (info.clubName) {
    ctx.fillStyle = v.text;
    ctx.font = `600 24px ${v.font}`;
    ctx.fillText(info.clubName, x, y + 22, maxW);
    y += 38;
  }

  ctx.fillStyle = v.text;
  ctx.font = `${v.weight} ${size}px ${v.font}`;
  for (const line of lines) {
    y += size * 0.95;
    ctx.fillText(line, x, y, maxW);
    y += size * 0.17;
  }

  if (details) {
    ctx.fillStyle = v.accent;
    ctx.font = `600 30px ${v.font}`;
    ctx.fillText(details, x, y + 40, maxW);
  }

  return canvas.toDataURL("image/jpeg", 0.88);
}

// ---------- 5. The component ----------
export default function PosterGenerator({ onClose, onUse, defaults = {} }) {
  const [info, setInfo] = useState({
    clubName: defaults.clubName || "",
    title: defaults.title || "",
    tagline: "",
    date: defaults.date || "",
    time: defaults.time || "",
    location: defaults.location || "",
    vibe: "",
  });
  const [posters, setPosters] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");

  // runRef = "which generation is the current one?" so an old run stops if a new one starts
  const runRef = useRef(0);
  const genCountRef = useRef(0);
  const rerollRef = useRef({}); // how many times each poster was re-rolled (new seed each time)
  const bgRef = useRef({});   // the AI picture of each poster, kept so we can build the wide banner later
  const snapRef = useRef(null); // copy of the form at the time of "Generate"

  // Stop everything if the modal closes; also close on Escape key
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      runRef.current += 1; // cancels any running generation
    };
  }, [onClose]);

  const setField = (e) => setInfo((s) => ({ ...s, [e.target.name]: e.target.value }));

  // Ask OUR server for an AI background. Returns an <img> or null.
  async function fetchBackground(variant, snap, runId, bump = 0) {
    const token = localStorage.getItem("clubToken");
    if (!token) return null;

    const prompt = buildPrompt(variant, snap);
    const seed = variant.seed + genCountRef.current * 7 + bump * 13; // new seed each time = new artwork
    const url =
      `${API_BASE}/api/ai/background?prompt=${encodeURIComponent(prompt)}` +
      `&seed=${seed}&width=768&height=1024`;

    // The free AI allows roughly 1 picture per 15 seconds, so if it says "slow down" (429)
    // we wait 16 seconds and try again (max 4 tries).
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
        if (res.ok) return await blobToImage(await res.blob());
        if (res.status === 401 || res.status === 400) return null; // retrying will not help
      } catch {
        /* network problem: fall through and retry */
      }
      if (attempt < 3) {
        await sleep(16000);
        if (runRef.current !== runId) return null;
      }
    }
    return null;
  }

  async function generate() {
    if (!info.title.trim()) {
      setError("Enter the event title first.");
      return;
    }
    if (!localStorage.getItem("clubToken")) {
      setError("Please log in as a club first.");
      return;
    }

    genCountRef.current += 1;
    const runId = ++runRef.current;
    const snap = { ...info };   // freeze the form values for this run
    snapRef.current = snap;
    bgRef.current = {};
    rerollRef.current = {};
    setError("");
    setGenerating(true);
    setSelectedId(null);

    // Step 1: instant posters (gradient only), so the club sees something immediately
    setPosters(
      VARIANTS.map((v) => ({
        id: v.id,
        name: v.name,
        status: "waiting",
        url: renderPoster(v, snap, null),
      }))
    );

    // Step 2: one-by-one, ask the AI for art and redraw that poster with it
    for (const v of VARIANTS) {
      if (runRef.current !== runId) return;
      setPosters((list) => list.map((p) => (p.id === v.id ? { ...p, status: "painting" } : p)));

      const img = await fetchBackground(v, snap, runId);
      if (runRef.current !== runId) return;

      if (img) {
        bgRef.current[v.id] = img;
        const url = renderPoster(v, snap, img);
        setPosters((list) => list.map((p) => (p.id === v.id ? { ...p, url, status: "ai" } : p)));
      } else {
        setPosters((list) => list.map((p) => (p.id === v.id ? { ...p, status: "fallback" } : p)));
      }
    }
    setGenerating(false);
  }

  // Paint NEW art for ONE poster (also used to retry a poster that stayed gradient-only)
  async function retryOne(id) {
    const v = VARIANTS.find((x) => x.id === id);
    const snap = snapRef.current;
    if (!v || !snap || generating) return;
    const runId = ++runRef.current;
    rerollRef.current[id] = (rerollRef.current[id] || 0) + 1;
    setGenerating(true);
    setPosters((list) => list.map((p) => (p.id === id ? { ...p, status: "painting" } : p)));
    const img = await fetchBackground(v, snap, runId, rerollRef.current[id]);
    if (runRef.current !== runId) return;
    if (img) {
      bgRef.current[id] = img;
      const url = renderPoster(v, snap, img);
      setPosters((list) => list.map((p) => (p.id === id ? { ...p, url, status: "ai" } : p)));
    } else {
      setPosters((list) => list.map((p) => (p.id === id ? { ...p, status: "fallback" } : p)));
    }
    setGenerating(false);
  }

  function useSelected() {
    const v = VARIANTS.find((x) => x.id === selectedId);
    if (!v) return;
    // The event cards are wide strips, so we send back the WIDE banner version (text stays visible).
    // The tall poster is still available with the Download button.
    const banner = renderBanner(v, snapRef.current || info, bgRef.current[v.id] || null);
    onUse(banner); // base64 JPEG goes back to the Club Dashboard
    onClose();
  }

  const inputClass =
    "w-full glass-input p-3 mt-1 rounded-xl text-xs text-white bg-white/5 border border-white/10 focus:border-red-500/50 outline-none";
  const labelClass = "text-[10px] font-bold text-slate-400 tracking-wider uppercase pl-1";

  // createPortal draws the modal directly in <body>, so it always covers the whole screen
  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Create a poster with AI"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="w-full max-w-5xl max-h-[92vh] overflow-y-auto rounded-3xl border border-white/10 bg-neutral-950 text-white shadow-2xl">
        {/* header */}
        <div className="flex items-start justify-between gap-4 p-5 sm:p-6 border-b border-white/5">
          <div>
            <h2 className="text-lg font-black">Create a poster with AI</h2>
            <p className="text-xs text-slate-400 mt-1 max-w-xl">
              AI paints the background art. Your title, date and venue are added by code, so the spelling is always right.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg border border-white/10 text-xs font-bold hover:bg-white/5 transition"
          >
            Close
          </button>
        </div>

        <div className="grid gap-6 p-5 sm:p-6 lg:grid-cols-[320px_1fr]">
          {/* form */}
          <div className="space-y-3">
            <div>
              <label className={labelClass}>Club name</label>
              <input name="clubName" value={info.clubName} onChange={setField} className={inputClass} placeholder="Music Club" />
            </div>
            <div>
              <label className={labelClass}>Event title *</label>
              <input name="title" value={info.title} onChange={setField} className={inputClass} placeholder="CodeSprint 2026" />
            </div>
            <div>
              <label className={labelClass}>Tagline (optional)</label>
              <input name="tagline" value={info.tagline} onChange={setField} className={inputClass} placeholder="24 hours. One big idea." />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelClass}>Date</label>
                <input type="date" name="date" value={info.date} onChange={setField} className={inputClass} />
              </div>
              <div>
                <label className={labelClass}>Time</label>
                <input type="time" name="time" value={info.time} onChange={setField} className={inputClass} />
              </div>
            </div>
            <div>
              <label className={labelClass}>Venue</label>
              <input name="location" value={info.location} onChange={setField} className={inputClass} placeholder="Main Auditorium" />
            </div>
            <div>
              <label className={labelClass}>What should the picture show? (optional)</label>
              <input name="vibe" value={info.vibe} onChange={setField} className={inputClass} placeholder="violin, flute, guitar" />
              <p className="text-[11px] text-slate-500 mt-1 pl-1">List 2 or 3 objects or a scene. Check the spelling, the AI cannot guess misspelled words.</p>
            </div>

            {error && <p className="text-xs text-red-400" role="alert">{error}</p>}

            <button
              type="button"
              onClick={generate}
              disabled={generating}
              className="w-full py-3 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-60 disabled:cursor-not-allowed text-xs font-black transition"
            >
              {generating ? "Generating..." : posters.length ? "Generate again" : "Generate 4 posters"}
            </button>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              The free AI paints one background every 10 to 20 seconds, so the four posters fill in one by one.
            </p>
          </div>

          {/* posters */}
          <div>
            {posters.length === 0 ? (
              <div className="h-full min-h-[260px] flex items-center justify-center text-center text-xs text-slate-500 border border-dashed border-white/10 rounded-2xl p-6">
                Fill in the details and press Generate. You will get four designs to choose from.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-4">
                  {posters.map((p) => {
                    const active = p.id === selectedId;
                    return (
                      <div key={p.id} className="space-y-2">
                        <button
                          type="button"
                          onClick={() => setSelectedId(p.id)}
                          aria-pressed={active}
                          className={`block w-full rounded-2xl overflow-hidden border-2 transition ${
                            active ? "border-red-500" : "border-white/10 hover:border-white/30"
                          }`}
                        >
                          <img src={p.url} alt={`${p.name} poster`} className="w-full aspect-[4/5] object-cover" />
                        </button>
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="text-xs font-bold">{p.name}</div>
                            <div className="text-[10px] text-slate-400">{STATUS_TEXT[p.status]}</div>
                          </div>
                          <div className="flex gap-1.5">
                            {(p.status === "fallback" || p.status === "ai") && !generating && (
                              <button
                                type="button"
                                onClick={() => retryOne(p.id)}
                                className="px-2.5 py-1 rounded-lg border border-red-500/40 text-[10px] font-bold text-red-300 hover:bg-red-500/10 transition"
                              >
                                {p.status === "fallback" ? "Retry art" : "New art"}
                              </button>
                            )}
                            <a
                              href={p.url}
                              download={`poster-${p.id}.jpg`}
                              className="px-2.5 py-1 rounded-lg border border-white/10 text-[10px] font-bold hover:bg-white/5 transition"
                            >
                              Download
                            </a>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between gap-4 pt-5">
                  <p className="text-[11px] text-slate-500 max-w-xs">
                    Download saves the tall poster for sharing. "Use as event banner" saves a wide version that fits the event cards.
                  </p>
                  <button
                    type="button"
                    onClick={useSelected}
                    disabled={!selectedId}
                    className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-black transition"
                  >
                    Use as event banner
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}