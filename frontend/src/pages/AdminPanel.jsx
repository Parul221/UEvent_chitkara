// frontend/src/pages/AdminPanel.jsx
// ------------------------------------------------------------------
// ADMIN PANEL (read-only). Open it at  /admin
//   - Not logged in  -> shows the admin login form.
//   - Logged in      -> tabs: Overview, Students, Clubs, Events, Members.
//   - Click a student / club / event row to see every detail about it.
// The admin token is kept in localStorage under "adminToken" (same idea as clubToken).
// ------------------------------------------------------------------
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { API_BASE } from "../config/api";

const TOKEN_KEY = "adminToken";
const EMAIL_KEY = "adminEmail";
const ROW_LIMIT = 200; // show at most this many rows per table (use search to narrow down)

// ---------- small helpers ----------
function fmt(value) {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}
const show = (v) => (v === undefined || v === null || v === "" ? "-" : String(v));
const lastDay = (value) => value && Date.now() - new Date(value).getTime() < 24 * 60 * 60 * 1000;

function toCsv(columns, rows) {
  const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const cols = columns.filter((c) => c.label); // skip the button column (no label)
  const head = cols.map((c) => esc(c.label)).join(",");
  const body = rows.map((r) => cols.map((c) => esc(c.text(r))).join(",")).join("\n");
  return `${head}\n${body}`;
}

// ---------- column definitions (text() is used for display, search and CSV) ----------
const STUDENT_COLS = [
  { label: "Name", text: (s) => show(s.name) },
  { label: "Email", text: (s) => show(s.email) },
  { label: "Roll / ID", text: (s) => show(s.userId) },
  { label: "Department", text: (s) => show(s.department) },
  { label: "Year / Sem", text: (s) => `${show(s.year)} / ${show(s.semester)}` },
  { label: "Residence", text: (s) => show(s.residence) },
  { label: "Status", text: (s) => (s.isVerified ? "Verified" : "Not verified") },
  { label: "Registrations", text: (s) => String(s.registrationsCount ?? 0) },
  { label: "Logins", text: (s) => String(s.loginCount ?? 0) },
  { label: "Last login", text: (s) => fmt(s.lastLoginAt) },
  { label: "Joined", text: (s) => fmt(s.createdAt) },
];
const CLUB_COLS = [
  { label: "Club", text: (c) => show(c.name) },
  { label: "Email", text: (c) => show(c.email) },
  { label: "Organizer", text: (c) => show(c.organizer) },
  { label: "Events", text: (c) => String(c.eventsCount ?? 0) },
  { label: "Registrations", text: (c) => String(c.registrationsCount ?? 0) },
  { label: "Members", text: (c) => String(c.membersCount ?? 0) },
  { label: "Registered on", text: (c) => fmt(c.createdAt) },
];
const EVENT_COLS = [
  { label: "Event", text: (e) => show(e.title) },
  { label: "Club", text: (e) => e.clubName || "Unassigned" },
  { label: "Date", text: (e) => show(e.date) },
  { label: "Time", text: (e) => show(e.time) },
  { label: "Venue", text: (e) => show(e.location) },
  { label: "Registrations", text: (e) => String(e.registrationsCount ?? 0) },
  { label: "Created", text: (e) => fmt(e.createdAt) },
];
const MEMBER_COLS = [
  { label: "Name", text: (m) => show(m.name) },
  { label: "Role", text: (m) => show(m.role) },
  { label: "Club", text: (m) => m.clubName || "Unassigned" },
  { label: "Email", text: (m) => show(m.email) },
  { label: "Joined", text: (m) => fmt(m.joinedAt) },
];
const REGISTRANT_COLS = [
  { label: "Name", text: (r) => show(r.name) },
  { label: "Roll", text: (r) => show(r.roll) },
  { label: "Email", text: (r) => show(r.email) },
  { label: "Group", text: (r) => show(r.group) },
  { label: "Sem", text: (r) => show(r.semester) },
  { label: "Year", text: (r) => show(r.year) },
  { label: "Residence", text: (r) => show(r.residence) },
  { label: "Registered", text: (r) => fmt(r.registeredAt) },
];

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "students", label: "Students", cols: STUDENT_COLS, detail: "students" },
  { id: "clubs", label: "Clubs", cols: CLUB_COLS, detail: "clubs" },
  { id: "events", label: "Events", cols: EVENT_COLS, detail: "events" },
  { id: "members", label: "Members", cols: MEMBER_COLS },
];

// ---------- small UI pieces ----------
const inputClass =
  "w-full p-3 mt-1 rounded-xl text-xs text-white bg-white/5 border border-white/10 focus:border-red-500/50 outline-none";
const labelClass = "text-[10px] font-bold text-slate-400 tracking-wider uppercase pl-1";

function DataTable({ columns, rows, onRowClick, empty = "Nothing here yet." }) {
  if (rows.length === 0) {
    return <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-white/10 rounded-2xl">{empty}</div>;
  }
  const visible = rows.slice(0, ROW_LIMIT);
  return (
    <div>
      <div className="overflow-x-auto rounded-2xl border border-white/10">
        <table className="w-full text-left text-xs">
          <thead className="bg-white/5 text-slate-400">
            <tr>
              {columns.map((c) => (
                <th key={c.label} className="px-3 py-2.5 font-bold whitespace-nowrap">{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {visible.map((row, i) => (
              <tr
                key={row._id || i}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                onKeyDown={onRowClick ? (e) => { if (e.key === "Enter") onRowClick(row); } : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                className={onRowClick ? "cursor-pointer hover:bg-white/5 focus:bg-white/5 outline-none" : ""}
              >
                {columns.map((c) => (
                  <td key={c.label} className="px-3 py-2.5 text-slate-200 align-top whitespace-nowrap">{c.render ? c.render(row) : c.text(row)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > ROW_LIMIT && (
        <p className="text-[11px] text-slate-500 mt-2">Showing the first {ROW_LIMIT} of {rows.length}. Use the search box to narrow it down.</p>
      )}
    </div>
  );
}

function StatCard({ label, value, note }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
      <div className="text-[10px] font-bold text-slate-400 tracking-wider uppercase">{label}</div>
      <div className="text-3xl font-black mt-2">{value ?? "-"}</div>
      {note && <div className="text-[11px] text-slate-500 mt-1">{note}</div>}
    </div>
  );
}

function Info({ items }) {
  return (
    <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-3">
      {items.map(([k, v]) => (
        <div key={k}>
          <dt className={labelClass}>{k}</dt>
          <dd className="text-sm text-white break-words mt-0.5">{show(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

function Section({ title, children }) {
  return (
    <section className="mt-6">
      <h3 className="text-xs font-black text-slate-300 mb-2">{title}</h3>
      {children}
    </section>
  );
}

// ---------- "are you sure?" box for deletes ----------
// For big deletes (a whole club) the admin must type the name first, like GitHub does.
function ConfirmDialog({ title, message, confirmWord, busy, error, onConfirm, onCancel }) {
  const [typed, setTyped] = useState("");
  const ready = !confirmWord || typed.trim().toLowerCase() === confirmWord.trim().toLowerCase();

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !busy) onCancel(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel, busy]);

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4" role="alertdialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-md rounded-3xl border border-red-500/30 bg-neutral-950 p-6 shadow-2xl">
        <h2 className="text-base font-black">{title}</h2>
        <p className="text-xs text-slate-300 mt-2 leading-relaxed">{message}</p>
        {confirmWord && (
          <div className="mt-4">
            <label className={labelClass} htmlFor="confirm-word">Type "{confirmWord}" to confirm</label>
            <input id="confirm-word" value={typed} onChange={(e) => setTyped(e.target.value)} className={inputClass} autoComplete="off" />
          </div>
        )}
        {error && <p className="text-xs text-red-400 mt-3" role="alert">{error}</p>}
        <div className="flex justify-end gap-2 mt-5">
          <button type="button" onClick={onCancel} disabled={busy}
            className="px-4 py-2 rounded-xl border border-white/10 text-xs font-bold hover:bg-white/5 disabled:opacity-50 transition">
            Cancel
          </button>
          <button type="button" onClick={onConfirm} disabled={!ready || busy}
            className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-black transition">
            {busy ? "Deleting..." : "Delete"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- detail pop-up (student / club / event) ----------
function DetailModal({ detail, api, onClose, onDelete, locked }) {
  const [state, setState] = useState({ loading: true, error: "", data: null });

  useEffect(() => {
    let alive = true;
    setState({ loading: true, error: "", data: null });
    api(`/${detail.type}/${detail.id}`)
      .then((data) => alive && setState({ loading: false, error: "", data }))
      .catch((err) => alive && setState({ loading: false, error: err.message, data: null }));
    return () => { alive = false; };
  }, [detail, api]);

  useEffect(() => {
    // while the "are you sure?" box is open, Escape should close only that box
    const onKey = (e) => { if (e.key === "Escape" && !locked) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, locked]);

  const { loading, error, data } = state;
  let title = "Details";
  let body = null;
  let deletable = null; // what the Delete button will delete

  if (data && detail.type === "students") {
    const s = data.student;
    title = s.name || s.email;
    deletable = s;
    body = (
      <>
        <Info items={[
          ["Name", s.name], ["Email", s.email], ["Roll / ID", s.userId], ["Department", s.department],
          ["Group", s.group], ["Semester", s.semester], ["Year", s.year], ["Residence", s.residence],
          ["Verified", s.isVerified ? "Yes" : "No"], ["Total logins", s.loginCount ?? 0],
          ["Last login", fmt(s.lastLoginAt)], ["Joined", fmt(s.createdAt)], ["Student id", s._id],
        ]} />
        <Section title={`Registered events (${data.registeredEvents.length})`}>
          <DataTable
            empty="This student has not registered for any event."
            columns={[
              { label: "Event", text: (e) => show(e.title) },
              { label: "Club", text: (e) => e.clubName || "Unassigned" },
              { label: "Date", text: (e) => show(e.date) },
              { label: "Venue", text: (e) => show(e.location) },
              { label: "Registered", text: (e) => fmt(e.registeredAt) },
            ]}
            rows={data.registeredEvents}
          />
        </Section>
      </>
    );
  } else if (data && detail.type === "clubs") {
    const c = data.club;
    title = c.name;
    deletable = { ...c, eventsCount: data.events.length, membersCount: data.members.length };
    body = (
      <>
        <Info items={[
          ["Club name", c.name], ["Login email", c.email], ["Organizer", c.organizer],
          ["Registered on", fmt(c.createdAt)], ["Description", c.description], ["Club id", c._id],
        ]} />
        <Section title={`Events (${data.events.length})`}>
          <DataTable
            empty="This club has not created any event."
            columns={[
              { label: "Event", text: (e) => show(e.title) },
              { label: "Date", text: (e) => show(e.date) },
              { label: "Venue", text: (e) => show(e.location) },
              { label: "Registrations", text: (e) => String(e.registrationsCount ?? 0) },
            ]}
            rows={data.events}
          />
        </Section>
        <Section title={`Members (${data.members.length})`}>
          <DataTable
            empty="This club has not added any member."
            columns={[
              { label: "Name", text: (m) => show(m.name) },
              { label: "Role", text: (m) => show(m.role) },
              { label: "Email", text: (m) => show(m.email) },
              { label: "Joined", text: (m) => fmt(m.joinedAt) },
            ]}
            rows={data.members}
          />
        </Section>
      </>
    );
  } else if (data && detail.type === "events") {
    title = data.title;
    const regs = data.registrations || [];
    deletable = { ...data, registrationsCount: regs.length };
    body = (
      <>
        <Info items={[
          ["Title", data.title], ["Club", data.clubName || "Unassigned"], ["Date", data.date], ["Time", data.time],
          ["Venue", data.location], ["Attendees counter", data.attendees], ["Created", fmt(data.createdAt)],
          ["Last updated", fmt(data.updatedAt)], ["Description", data.description], ["Event id", data._id],
        ]} />
        <Section title={`Registrants (${regs.length})`}>
          <DataTable empty="Nobody has registered yet." columns={REGISTRANT_COLS} rows={regs} />
        </Section>
      </>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-3xl border border-white/10 bg-neutral-950 p-5 sm:p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4 mb-5">
          <h2 className="text-lg font-black break-words">{title}</h2>
          <div className="flex gap-2 shrink-0">
            {deletable && (
              <button type="button" onClick={() => onDelete(detail.type, deletable)}
                className="px-3 py-1.5 rounded-lg border border-red-500/40 text-xs font-bold text-red-300 hover:bg-red-500/10 transition">
                Delete
              </button>
            )}
            <button type="button" onClick={onClose} className="px-3 py-1.5 rounded-lg border border-white/10 text-xs font-bold hover:bg-white/5 transition">
              Close
            </button>
          </div>
        </div>
        {loading && <p className="text-xs text-slate-400">Loading details...</p>}
        {error && <p className="text-xs text-red-400" role="alert">{error}</p>}
        {body}
      </div>
    </div>
  );
}

// ---------- login form ----------
function AdminLogin({ onLogin }) {
  const [form, setForm] = useState({ email: "", password: "" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/admin/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Login failed");
      onLogin(data.token, data.admin?.email || form.email);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-neutral-950 text-white flex items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm rounded-3xl border border-white/10 bg-white/5 p-6 space-y-4">
        <div>
          <h1 className="text-xl font-black">Admin login</h1>
          <p className="text-xs text-slate-400 mt-1">Only the platform administrator can open this panel.</p>
        </div>
        <div>
          <label className={labelClass} htmlFor="admin-email">Email</label>
          <input id="admin-email" type="email" autoComplete="username" className={inputClass} value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })} required />
        </div>
        <div>
          <label className={labelClass} htmlFor="admin-password">Password</label>
          <input id="admin-password" type="password" autoComplete="current-password" className={inputClass} value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })} required />
        </div>
        {error && <p className="text-xs text-red-400" role="alert">{error}</p>}
        <button type="submit" disabled={loading}
          className="w-full py-3 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-60 text-xs font-black transition">
          {loading ? "Signing in..." : "Sign in"}
        </button>
      </form>
    </div>
  );
}

// ---------- the panel itself ----------
function Panel({ token, email, onLogout }) {
  const [tab, setTab] = useState("overview");
  const [data, setData] = useState({ stats: null, students: [], clubs: [], events: [], members: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [detail, setDetail] = useState(null);
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState(null); // the delete waiting for confirmation
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  // one helper for every admin request (adds the token, logs out if it is no longer valid)
  const api = useCallback(async (path, options = {}) => {
    const res = await fetch(`${API_BASE}/api/admin${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) },
    });
    if (res.status === 401 || res.status === 403) {
      onLogout();
      throw new Error("Session expired. Please sign in again.");
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || `Request failed (${res.status})`);
    }
    return res.json();
  }, [token, onLogout]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [stats, students, clubs, events, members] = await Promise.all([
        api("/stats"), api("/students"), api("/clubs"), api("/events"), api("/members"),
      ]);
      setData({ stats, students, clubs, events, members });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => { load(); }, [load]);

  const closeDetail = useCallback(() => setDetail(null), []);
  const cancelDelete = useCallback(() => { setPending(null); setDeleteError(""); }, []);

  // Step 1: the admin clicked Delete -> remember what and ask "are you sure?"
  const requestDelete = useCallback((kind, item) => {
    setDeleteError("");
    if (kind === "students") {
      setPending({ kind, id: item._id, title: "Delete this student?",
        message: `${item.name || item.email} (${item.email}) will be removed. Their past event registrations stay on the events, and they can create a new account by logging in again.` });
    } else if (kind === "clubs") {
      setPending({ kind, id: item._id, confirmWord: item.name, title: "Delete this club?",
        message: `"${item.name}" will be removed together with its ${item.eventsCount ?? 0} event(s) and ${item.membersCount ?? 0} member(s). This cannot be undone.` });
    } else if (kind === "events") {
      setPending({ kind, id: item._id, title: "Delete this event?",
        message: `"${item.title}" and its ${item.registrationsCount ?? 0} registration(s) will be deleted. This cannot be undone.` });
    } else if (kind === "members") {
      setPending({ kind, id: item._id, title: "Remove this member?",
        message: `"${item.name}"${item.clubName ? ` will be removed from ${item.clubName}` : " will be removed"}.` });
    }
  }, []);

  // Step 2: the admin confirmed -> really delete, then reload the lists
  async function performDelete() {
    if (!pending) return;
    setBusy(true);
    setDeleteError("");
    try {
      await api(`/${pending.kind}/${pending.id}`, { method: "DELETE" });
      setPending(null);
      setDetail(null);
      await load();
    } catch (err) {
      setDeleteError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const current = TABS.find((t) => t.id === tab);
  const rows = tab === "overview" ? [] : data[tab];

  // the Members table gets an extra "Delete" button column
  const columns = useMemo(() => {
    if (!current || !current.cols) return [];
    if (current.id !== "members") return current.cols;
    return [...current.cols, {
      label: "",
      text: () => "",
      render: (m) => (
        <button type="button" onClick={() => requestDelete("members", m)}
          className="px-2.5 py-1 rounded-lg border border-red-500/40 text-[10px] font-bold text-red-300 hover:bg-red-500/10 transition">
          Delete
        </button>
      ),
    }];
  }, [current, requestDelete]);

  const filtered = useMemo(() => {
    if (!current || !current.cols) return [];
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => current.cols.map((c) => c.text(r)).join(" ").toLowerCase().includes(q));
  }, [rows, current, query]);

  async function copyCsv() {
    try {
      await navigator.clipboard.writeText(toCsv(columns, filtered));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Could not copy. Your browser blocked clipboard access.");
    }
  }

  const s = data.stats;

  return (
    <div className="min-h-screen bg-neutral-950 text-white">
      <header className="border-b border-white/10 px-4 sm:px-8 py-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-black">UEvents admin</h1>
          <p className="text-[11px] text-slate-400">Signed in as {email}</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={load} disabled={loading}
            className="px-3 py-1.5 rounded-lg border border-white/10 text-xs font-bold hover:bg-white/5 disabled:opacity-50 transition">
            {loading ? "Loading..." : "Refresh"}
          </button>
          <button type="button" onClick={onLogout}
            className="px-3 py-1.5 rounded-lg border border-red-500/40 text-xs font-bold text-red-300 hover:bg-red-500/10 transition">
            Log out
          </button>
        </div>
      </header>

      <main className="px-4 sm:px-8 py-6 max-w-7xl mx-auto">
        <nav className="flex flex-wrap gap-2 mb-6" aria-label="Admin sections">
          {TABS.map((t) => (
            <button key={t.id} type="button" onClick={() => { setTab(t.id); setQuery(""); }} aria-current={tab === t.id ? "page" : undefined}
              className={`px-4 py-2 rounded-xl text-xs font-bold border transition ${
                tab === t.id ? "bg-red-600 border-red-600" : "border-white/10 hover:bg-white/5"
              }`}>
              {t.label}
              {t.id !== "overview" && <span className="ml-1.5 text-white/60">{data[t.id].length}</span>}
            </button>
          ))}
        </nav>

        {error && <p className="text-xs text-red-400 mb-4" role="alert">{error}</p>}

        {tab === "overview" && (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <StatCard label="Students" value={s?.students} note={`${s?.verifiedStudents ?? "-"} verified by OTP`} />
              <StatCard label="Logged in (24h)" value={s?.activeLast24h} note="Passed OTP in the last 24 hours" />
              <StatCard label="Clubs" value={s?.clubs} />
              <StatCard label="Events" value={s?.events} note={s?.eventsWithoutOwner ? `${s.eventsWithoutOwner} without an owner club` : "All events have an owner"} />
              <StatCard label="Registrations" value={s?.totalRegistrations} note="Across all events" />
              <StatCard label="Club members" value={s?.members} />
            </div>
            <div className="grid lg:grid-cols-2 gap-6 mt-8">
              <Section title="Newest students">
                <DataTable columns={STUDENT_COLS.slice(0, 3).concat(STUDENT_COLS[10])} rows={data.students.slice(0, 5)} empty="No students yet." />
              </Section>
              <Section title="Newest clubs">
                <DataTable columns={[CLUB_COLS[0], CLUB_COLS[1], CLUB_COLS[6]]} rows={data.clubs.slice(0, 5)} empty="No clubs yet." />
              </Section>
            </div>
            <p className="text-[11px] text-slate-500 mt-6 max-w-2xl">
              Logins are counted when a student passes OTP verification. The app uses stateless tokens, so the server does not keep a list of live sessions.
              {s?.generatedAt ? ` Updated ${fmt(s.generatedAt)}.` : ""}
            </p>
          </>
        )}

        {current && current.cols && (
          <>
            <div className="flex flex-wrap items-center gap-3 mb-4">
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${current.label.toLowerCase()}...`}
                aria-label={`Search ${current.label}`} className={`${inputClass} !mt-0 max-w-sm`} />
              <span className="text-[11px] text-slate-500">{filtered.length} of {rows.length}</span>
              <button type="button" onClick={copyCsv} disabled={filtered.length === 0}
                className="ml-auto px-3 py-2 rounded-lg border border-white/10 text-[11px] font-bold hover:bg-white/5 disabled:opacity-40 transition">
                {copied ? "Copied" : "Copy as CSV"}
              </button>
            </div>
            <DataTable
              columns={columns}
              rows={filtered}
              empty={loading ? "Loading..." : `No ${current.label.toLowerCase()} found.`}
              onRowClick={current.detail ? (row) => setDetail({ type: current.detail, id: row._id }) : undefined}
            />
            {current.detail && filtered.length > 0 && <p className="text-[11px] text-slate-500 mt-2">Click a row to see every detail.</p>}
          </>
        )}
      </main>

      {detail && <DetailModal detail={detail} api={api} onClose={closeDetail} onDelete={requestDelete} locked={Boolean(pending)} />}
      {pending && (
        <ConfirmDialog title={pending.title} message={pending.message} confirmWord={pending.confirmWord}
          busy={busy} error={deleteError} onConfirm={performDelete} onCancel={cancelDelete} />
      )}
    </div>
  );
}

// ---------- page ----------
export default function AdminPanel() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) || "");
  const [email, setEmail] = useState(() => localStorage.getItem(EMAIL_KEY) || "");

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(EMAIL_KEY);
    setToken("");
    setEmail("");
  }, []);

  function handleLogin(newToken, newEmail) {
    localStorage.setItem(TOKEN_KEY, newToken);
    localStorage.setItem(EMAIL_KEY, newEmail);
    setToken(newToken);
    setEmail(newEmail);
  }

  if (!token) return <AdminLogin onLogin={handleLogin} />;
  return <Panel token={token} email={email} onLogout={logout} />;
}