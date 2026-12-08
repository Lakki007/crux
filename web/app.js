/* Crux front end. No framework: a small reducer over the server's event stream, plus views.
   Every number on screen comes from the server's events or API responses; nothing is invented here. */
"use strict";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ARROW = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M7 17L17 7M9 7h8v8"/></svg>`;
const ICO = {
  q: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5V14M12 17.5h.01"/></svg>`,
  check: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`,
  fork: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="6" cy="5" r="2"/><circle cx="18" cy="5" r="2"/><circle cx="12" cy="19" r="2"/><path d="M6 7v2a4 4 0 0 0 4 4h4a4 4 0 0 0 4-4V7M12 13v4"/></svg>`,
  eye: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>`,
};
const STATUS_TEXT = { 200: "OK", 201: "Created", 204: "No content", 400: "Bad request", 401: "Unauthorized", 403: "Forbidden", 404: "Not found",
  409: "Conflict", 422: "Validation error", 429: "Too many requests", 500: "Server error" };
const RAIL = [["Generate", ["queued", "generating"]], ["Probe", ["planning", "probing"]], ["Ask", ["asking", "triaging"]],
  ["Confirm", ["diffing", "confirming"]], ["Test", ["testing"]], ["Report", ["converged"]]];
const STAGE_COPY = {
  queued: "Queued.", generating: "Writing independent versions of the change.",
  planning: "Planning probes from the ticket: boundary values and clock jumps.",
  probing: "Running every probe on every version and on today's code, twice, to learn what is noise.",
  triaging: "Checking the disagreement against the ticket for obvious bugs.",
  asking: "Waiting for you: the versions disagree here.", diffing: "Comparing the surviving version with today's code.",
  confirming: "Waiting for you: a change nobody decided.", testing: "Freezing your answers as tests and running them on every version.",
  converged: "Converged.", regenerate: "None of the versions match your intent.", failed: "The run failed.", cancelled: "Cancelled.",
};
const WORKING = new Set(["queued", "generating", "planning", "probing", "triaging", "diffing", "testing"]);

const S = { config: null, run: null, replay: null, es: null, toastT: 0, matrixBuilt: false, busy: false };

/* ------------------------------------------------------------------ utils */
async function api(path, opts = {}) {
  const r = await fetch(path, { headers: { "content-type": "application/json" }, ...opts });
  let body = null;
  try { body = await r.json(); } catch { /* non-JSON */ }
  if (!r.ok) {
    let d = body && body.detail;
    if (Array.isArray(d)) d = d.map((x) => x.msg).join("; ");
    throw new Error(d || `HTTP ${r.status}`);
  }
  return body;
}
function toast(msg, err = false) {
  const t = $("#toast");
  t.innerHTML = `<div class="toast ${err ? "err" : ""}">${esc(msg)}</div>`;
  clearTimeout(S.toastT);
  S.toastT = setTimeout(() => (t.innerHTML = ""), err ? 6500 : 3200);
}
function secs(s) {
  s = Math.round(s);
  if (s < 60) return `${s}s`;
  if (s < 3600) return s % 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s / 60} min`;
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return m ? `${h}h ${m}m` : `${h} h`;
}
function stepArgs(st) {
  const a = { ...(st.json || {}), ...(st.params || {}) };
  const h = st.headers || {};
  const parts = Object.entries(a).map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`);
  for (const [k, v] of Object.entries(h)) parts.push(`${k.toLowerCase() === "x-forwarded-for" ? "from IP" : k} ${v}`);
  return parts.join(" · ");
}
function timeline(witness) {
  let t = 0;
  return `<ol class="timeline">${witness.map((st, i) => {
    if (i) t += st.dt || 0;
    return `<li><span class="t">t+${esc(secs(t))}</span><span class="r">${esc(st.method)} ${esc(st.path)}${stepArgs(st) ? ` · ${esc(stepArgs(st))}` : ""}</span></li>`;
  }).join("")}</ol>`;
}
/* Outcome view (flattened paths -> values) to a readable head + detail. */
function outcome(v) {
  if (!v) return { head: "—", detail: "" };
  if (v.error) return { head: `Crashed (${v.error})`, detail: "" };
  const head = [];
  if ("status" in v) head.push(`${v.status} ${STATUS_TEXT[v.status] || ""}`.trim());
  const types = Object.entries(v).filter(([k]) => /^effects\.\d+\.type$/.test(k));
  if (types.length) {
    head.push(types.map(([k, t]) => {
      const to = v[k.replace(/type$/, "to")];
      return `${t} sent${to ? ` to ${to}` : ""}`;
    }).join(", "));
  } else if (Array.isArray(v.effects) && v.effects.length === 0) head.push("nothing sent");
  const body = {};
  for (const [k, val] of Object.entries(v)) {
    if (k === "body") body["(body)"] = val;
    else if (k.startsWith("body.")) body[k.slice(5)] = val;
  }
  const detail = summarizeBody(body);
  return { head: head.join(" · ") || "no observable output", detail };
}
function summarizeBody(b) {
  const keys = Object.keys(b);
  if (!keys.length) return "";
  if ("(body)" in b) return `body ${JSON.stringify(b["(body)"])}`;
  const top = {};
  for (const k of keys) {
    const [h, ...rest] = k.split(".");
    (top[h] = top[h] || []).push([rest.join("."), b[k]]);
  }
  const out = [];
  const numeric = Object.keys(top).every((h) => /^\d+$/.test(h));
  if (numeric) return `list of ${Object.keys(top).length} items${firstItem(top)}`;
  for (const [h, items] of Object.entries(top)) {
    if (items.length === 1 && items[0][0] === "") out.push(`${h}: ${JSON.stringify(items[0][1])}`);
    else {
      const idx = new Set(items.map(([p]) => p.split(".")[0]).filter((x) => /^\d+$/.test(x)));
      out.push(idx.size ? `${h}: ${idx.size} items` : `${h}: {…}`);
    }
  }
  return out.slice(0, 5).join(" · ");
}
function firstItem(top) {
  const f = top["0"];
  if (!f) return "";
  const id = f.find(([p]) => p === "id");
  return id ? ` (first id ${id[1]})` : "";
}
/* change entries are flattened paths; side effects read as "email to x: sent → not sent" */
function changeLine(ch) {
  const lines = [];
  for (const c of ch) {
    if (c.path === "effects") continue;
    const m = c.path.match(/^effects\.(\d+)\.(to|type)$/);
    if (m) {
      if (m[2] === "type") continue;
      const who = c.before ?? c.after;
      lines.push(`<div class="chg">effect to ${esc(who)} <s>${c.before == null ? "not sent" : "sent"}</s><span class="arr">→</span>${c.after == null ? "not sent" : "sent"}</div>`);
      continue;
    }
    lines.push(`<div class="chg">${esc(c.path)} <s>${esc(JSON.stringify(c.before))}</s><span class="arr">→</span>${esc(JSON.stringify(c.after))}</div>`);
  }
  return lines.slice(0, 3).join("");
}
/* several changes can touch the same fields: the example request tells them apart */
function exampleOf(c) {
  const n = c.witness.length;
  return ` · e.g. ${esc(stepArgs(c.witness[n - 1]) || "no parameters")}${n > 1 ? `, request ${n}` : ""}`;
}
function seedText(seed) {
  if (!seed) return "";
  return Object.values(seed).join(" · ");
}

/* ------------------------------------------------------------------ reducer */
function newRun(meta) {
  return { ...meta, status: meta.status || "queued", candidates: {}, order: [], alive: [], initial: [], matrix: null, plan: null,
    calibration: null, question: null, cluster: null, decisions: [], diff: null, tests: null, notes: [], proposed: [], reason: "", error: meta.error || "" };
}
function apply(run, ev) {
  const d = ev.data;
  switch (ev.type) {
    case "stage":
      run.status = d.status;
      if (d.error) run.error = d.error;
      if (d.reason) run.reason = d.reason;
      if (d.status === "probing") run.probing = d;
      if (!["asking", "triaging"].includes(d.status)) run.question = null;
      if (d.status !== "confirming") run.cluster = null;
      if (d.status === "converged") run.final = d.final;
      break;
    case "candidate":
      if (!run.candidates[d.id]) run.order.push(d.id);
      run.candidates[d.id] = { ...(run.candidates[d.id] || {}), ...d };
      break;
    case "plan": run.plan = d; break;
    case "calibration": run.calibration = d; break;
    case "decisions": run.proposed = d.decisions || []; break;
    case "matrix": run.matrix = d; run.alive = [...d.alive]; run.initial = [...d.alive]; break;
    case "question": run.question = d; break;
    case "decision": run.decisions.push(d); if (run.question && run.question.id === d.id) run.question = null; break;
    case "triage": run.decisions.push(d); run.notes.push(`Eliminated ${d.eliminated.join(", ")} as a likely bug: ${Object.values(d.reasons || {}).join(" ")}`); break;
    case "alive": run.alive = [...d.alive]; break;
    case "behaviour_diff": run.diff = d; run.final = d.final; break;
    case "cluster": run.cluster = d; break;
    case "tests": run.tests = d; break;
    case "note": run.notes.push(d.text); break;
  }
}

/* ------------------------------------------------------------------ router */
async function route() {
  const h = location.hash || "#/";
  closeStream();
  stopReplay();
  $("#replaybar").innerHTML = "";
  document.body.classList.toggle("run-mode", /^#\/(run|replay|report)/.test(h));
  $$(".navpill a").forEach((a) => a.classList.toggle("on", (a.dataset.nav === "home" && (h === "#/" || h === "")) || h.startsWith(`#/${a.dataset.nav}`)));
  let m;
  if ((m = h.match(/^#\/run\/([a-f0-9]{10})$/))) return openRun(m[1]);
  if ((m = h.match(/^#\/report\/([a-f0-9]{10})$/))) return openReport(m[1]);
  if ((m = h.match(/^#\/replay\/([a-z0-9-]{3,40})$/))) return openReplay(m[1]);
  if (h.startsWith("#/runs")) return viewRuns();
  if (h.startsWith("#/how")) return viewHow();
  return viewHome();
}
window.addEventListener("hashchange", route);

function topRight() {
  const c = S.config;
  const el = $("#topright");
  if (!c) return (el.innerHTML = "");
  const mnav = `<a class="btn small mnav" href="#/runs">Runs</a>`;
  el.innerHTML = mnav + (c.live
    ? `<span class="pill live" title="Versions are generated by ${esc(c.models.join(", "))}"><span class="dot"></span>Live · Groq</span>`
    : `<span class="pill" title="No GROQ_API_KEY on the server: runs use hand-written stand-in versions; the engine itself runs live."><span class="dot"></span>Stand-in mode</span>`);
}

/* ------------------------------------------------------------------ home */
const home = { task: null, preset: "vague", text: "" };
function viewHome() {
  const c = S.config;
  if (!home.task) home.task = (c.tasks.find((t) => t.id === "reset") || c.tasks[0]).id;
  const task = c.tasks.find((t) => t.id === home.task);
  if (home.preset !== "custom") home.text = task[home.preset];
  $("#view").innerHTML = `
  <section class="wrap hero">
    <span class="pill ${c.live ? "live" : ""}"><span class="dot"></span>${c.live ? "Agent available · live generation" : "Stand-in versions · engine runs live"}</span>
    <h1 class="display">Ask only what<br>the code can't decide</h1>
    <p class="lede">Crux hands your ticket to several agents, runs every version against hundreds of probes, and brings back only the decisions where they truly disagree, with the real outputs as evidence.</p>
    <form class="card composer" id="composer" autocomplete="off">
      <div class="row">
        <span class="eyebrow">Service</span>
        <div class="seg" role="tablist" aria-label="Service">${c.tasks.map((t) => `<button type="button" role="tab" aria-selected="${t.id === home.task}" class="${t.id === home.task ? "on" : ""}" data-task="${t.id}">${esc(t.title)}</button>`).join("")}</div>
        <span class="svc" style="margin-left:auto"><b>${esc(task.service)}</b> · ${esc(task.summary)}</span>
      </div>
      <div class="row">
        <span class="eyebrow">Ticket</span>
        <div class="seg" aria-label="Ticket preset">
          <button type="button" data-preset="vague" class="${home.preset === "vague" ? "on" : ""}">Vague ticket</button>
          <button type="button" data-preset="precise" class="${home.preset === "precise" ? "on" : ""}">Precise ticket</button>
          <button type="button" data-preset="custom" class="${home.preset === "custom" ? "on" : ""}" ${c.live ? "" : `title="Custom tickets need live mode (GROQ_API_KEY)"`}>Write my own</button>
        </div>
      </div>
      <label class="sr" for="ticket">Ticket text</label>
      <textarea id="ticket" maxlength="2000" placeholder="Describe the change, the way you would in a ticket…">${esc(home.text)}</textarea>
      <div class="formerr" id="formerr"></div>
      <div class="foot">
        <div class="hint" id="hint"></div>
        <button class="go" type="submit" id="runbtn"><span>Run Crux</span><i>${ARROW}</i></button>
      </div>
    </form>
  </section>
  <section class="wrap">
    <div class="steps3">
      <div class="card"><div class="n">01</div><h3 class="h3">Fork</h3><p>Independent agents implement the same ticket, each in its own sandbox, nudged toward different readings of what it leaves open.</p></div>
      <div class="card"><div class="n">02</div><h3 class="h3">Probe</h3><p>Hundreds of request sequences, with clock jumps and edge values, run on every version and on today's code. Noise is learned and ignored.</p></div>
      <div class="card dark notch"><span class="notch-ico">${ICO.q}</span><div class="n">03</div><h3 class="h3">Ask</h3><p>Where versions behave differently, you get one concrete card. Your answer removes versions and becomes a test in the PR.</p></div>
    </div>
  </section>
  <section class="section wrap" id="recent"></section>`;
  bindHome();
  loadRecent();
}
function homeHint() {
  const c = S.config, task = c.tasks.find((t) => t.id === home.task);
  const text = $("#ticket").value;
  const norm = (s) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const isPreset = ["vague", "precise"].find((v) => norm(text) === norm(task[v]));
  const btn = $("#runbtn"), hint = $("#hint");
  let ok = text.trim().length >= 8;
  if (c.live) {
    hint.innerHTML = `${c.models.length} models will write ${4} versions; a decision list seeds them so rare readings show up.`;
  } else if (isPreset) {
    const n = (task.standins[isPreset] || []).length;
    hint.innerHTML = `Uses ${n} <b>hand-written stand-in</b> versions for this ticket. Probing, questions, diff and tests all run live.`;
  } else {
    hint.innerHTML = `Custom tickets need live generation. Set <b>GROQ_API_KEY</b> on the server, or pick a preset ticket.`;
    ok = false;
  }
  btn.disabled = !ok;
}
function bindHome() {
  $$("[data-task]").forEach((b) => b.onclick = () => { home.task = b.dataset.task; if (home.preset === "custom") home.preset = "vague"; viewHome(); });
  $$("[data-preset]").forEach((b) => b.onclick = () => {
    home.preset = b.dataset.preset;
    if (home.preset === "custom") home.text = "";
    viewHome();
    if (home.preset === "custom") $("#ticket").focus();
  });
  const ta = $("#ticket");
  ta.oninput = () => { home.text = ta.value; homeHint(); };
  homeHint();
  $("#composer").onsubmit = async (e) => {
    e.preventDefault();
    const btn = $("#runbtn");
    if (btn.disabled) return;
    btn.disabled = true;
    $("#formerr").textContent = "";
    try {
      const r = await api("/api/runs", { method: "POST", body: JSON.stringify({ task: home.task, ticket: ta.value, mode: "auto" }) });
      location.hash = `#/run/${r.id}`;
    } catch (err) {
      $("#formerr").textContent = err.message;
      btn.disabled = false;
    }
  };
}
async function loadRecent() {
  const el = $("#recent");
  try {
    const [runs, reps] = await Promise.all([api("/api/runs"), api("/api/replays")]);
    const bundled = reps.filter((r) => r.source === "bundled");
    el.innerHTML = `<div class="head"><div><div class="eyebrow">History</div><h2 class="h2" style="margin-top:8px">Recent runs</h2></div>
      ${bundled.length ? `<a class="go dark" href="#/replay/${esc(bundled[0].id)}"><span>Watch a recorded run</span><i>${ARROW}</i></a>` : ""}</div>
      ${runRows(runs.slice(0, 6))}`;
  } catch (e) { el.innerHTML = `<div class="empty">Could not load history: ${esc(e.message)}</div>`; }
}
function runRows(runs) {
  if (!runs.length) return `<div class="empty">No runs yet. Start one above; each run is kept here and can be replayed.</div>`;
  return `<div class="runs">${runs.map((r) => {
    const st = statusPill(r.status);
    const href = r.status === "interrupted" ? `#/replay/${r.id}` : `#/run/${r.id}`;
    return `<a class="runrow" href="${href}"><span class="mono muted">${esc(r.created.slice(5, 16))}</span>
      <span class="t">${esc(r.ticket)}</span><span class="muted mono">${esc(r.task_title)} · ${r.mode === "live" ? "live" : "stand-in"}</span><span>${st}</span></a>`;
  }).join("")}</div>`;
}
function statusPill(s) {
  const map = { converged: "green", regenerate: "red", failed: "red", cancelled: "", interrupted: "", asking: "amber", confirming: "amber" };
  return `<span class="pill ${map[s] ?? ""} ${WORKING.has(s) ? "work" : ""}"><span class="dot"></span>${esc(s)}</span>`;
}

/* ------------------------------------------------------------------ runs + how */
async function viewRuns() {
  $("#view").innerHTML = `<section class="section wrap" style="margin-top:48px"><div class="head"><div><div class="eyebrow">History</div><h1 class="h2" style="margin-top:8px">Runs &amp; replays</h1></div></div><div id="rl"><div class="empty">Loading…</div></div>
  <div class="head" style="margin-top:42px"><div><div class="eyebrow">Recorded</div><h2 class="h2" style="margin-top:8px">Replays</h2></div></div><div id="rp"></div></section>`;
  try {
    const [runs, reps] = await Promise.all([api("/api/runs"), api("/api/replays")]);
    $("#rl").innerHTML = runRows(runs);
    $("#rp").innerHTML = reps.length ? `<div class="runs">${reps.map((r) => `<a class="runrow" href="#/replay/${esc(r.id)}"><span class="mono muted">${esc(String(r.recorded).slice(5, 16))}</span><span class="t">${esc(r.ticket)}</span><span class="muted mono">${esc(r.title)} · ${r.mode === "live" ? "live" : "stand-in"}</span><span class="pill amber"><span class="dot"></span>Replay</span></a>`).join("")}</div>`
      : `<div class="empty">No recordings yet. Every converged run becomes replayable.</div>`;
  } catch (e) { $("#rl").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}
function viewHow() {
  $("#view").innerHTML = `<section class="wrap how">
    <div class="eyebrow">How it works</div>
    <h1 class="display" style="font-size:clamp(44px,6vw,86px);margin-top:12px">Other agents guess.<br>Crux asks.</h1>
    <div class="grid2">
      <div class="card"><h3 class="h3">Disagreement is the signal</h3><p>One agent gives one guess. Several agents guess differently exactly where the ticket is unclear. Where every version behaves the same, Crux asks nothing.</p></div>
      <div class="card"><h3 class="h3">Real outputs, not opinions</h3><p>Each card shows the exact requests, what today's code does, and what each group of versions does. Status codes, bodies and side effects come from running the code.</p></div>
      <div class="card"><h3 class="h3">Nothing undecided ships</h3><p>Once one version is left, every change against today's code that nobody decided and the versions disagreed on needs your confirmation. Changes all versions agreed on are listed in the PR for review: agreement is not proof.</p></div>
      <div class="card"><h3 class="h3">Answers become tests</h3><p>Each answer is frozen as a test, run against every version: green on the survivor, red on the versions you ruled out.</p></div>
      <div class="card"><h3 class="h3">Modes, labelled</h3><p><b>Live</b>: versions written by Groq models. <b>Stand-in</b>: hand-written versions, with probing, questions, diff and tests run live. <b>Replay</b>: a recorded run, always marked as such.</p></div>
      <div class="card"><h3 class="h3">Limits</h3><p>Single-file Python HTTP services with injected time and captured side effects. Probes are not proof: a behaviour hit by 1 in 100 random probes is missed about 8% of the time at 250 probes.</p></div>
    </div></section>`;
}

/* ------------------------------------------------------------------ run view */
function closeStream() { if (S.es) { S.es.close(); S.es = null; } }

async function openRun(id) {
  $("#view").innerHTML = `<div class="wrap"><div class="mwait"><div><div class="orb"></div>Loading run…</div></div></div>`;
  let meta;
  try { meta = await api(`/api/runs/${id}`); }
  catch (e) {
    $("#view").innerHTML = `<div class="wrap"><div class="card state"><span class="pill"><span class="dot"></span>Not live</span><h1 class="h2">This run isn't running on the server</h1>
      <p class="muted">${esc(e.message)}</p><p><a class="btn" href="#/replay/${esc(id)}">Open its recording</a> <a class="btn ghost" href="#/">New run</a></p></div></div>`;
    return;
  }
  S.run = newRun(meta);
  S.matrixBuilt = false;
  buildRunShell(S.run);
  const es = new EventSource(`/api/runs/${id}/events`);
  S.es = es;
  es.onmessage = null;
  const handler = (m) => { const ev = JSON.parse(m.data); apply(S.run, ev); schedule(); };
  ["stage", "candidate", "plan", "calibration", "decisions", "matrix", "question", "decision", "triage", "alive", "behaviour_diff", "cluster", "tests", "note"]
    .forEach((t) => es.addEventListener(t, handler));
  es.onerror = () => { if (S.run && !WORKING.has(S.run.status) && S.run.status !== "asking" && S.run.status !== "confirming") closeStream(); };
}
let raf = 0;
function schedule() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; renderRun(S.run); }); }

function buildRunShell(run) {
  $("#view").innerHTML = `<div class="wrap">
    <div class="runbar">
      <div class="ticket"><div class="eyebrow">Ticket · ${esc(run.task_title)}</div><div class="q" title="${esc(run.ticket)}">${esc(run.ticket)}</div>
        <div class="meta" id="runmeta"></div></div>
      <div id="runact"></div>
    </div>
    <div class="rail" id="rail" aria-label="Progress"></div>
    <div class="board">
      <aside class="lanes" id="lanes" aria-label="Versions"></aside>
      <section class="card matrix" id="matrix" aria-label="Divergence matrix"></section>
      <aside class="side" id="side" aria-live="polite"></aside>
    </div></div>`;
}
function renderRun(run) {
  if (!$("#rail")) return;
  const replay = !!S.replay;
  $("#runmeta").innerHTML = `${statusPill(run.status)}
    ${run.mode === "live" ? `<span class="pill live"><span class="dot"></span>Live versions</span>` : `<span class="pill" title="Versions are hand-written stand-ins. Probing, questions, diff and tests are computed live."><span class="dot"></span>Stand-in versions · engine live</span>`}
    ${replay ? `<span class="pill amber"><span class="dot"></span>Replay</span>` : ""}
    <span class="eyebrow">${run.order.length} versions${run.calibration ? ` · ${run.probing ? run.probing.probes : ""} probes · ${run.calibration.seconds}s engine` : ""}</span>`;
  $("#runact").innerHTML = replay ? "" : (WORKING.has(run.status) || ["asking", "confirming"].includes(run.status)
    ? `<button class="btn small ghost" id="cancel">Cancel run</button>` : run.status === "converged" ? `<a class="go" href="#/report/${run.id}"><span>Open report</span><i>${ARROW}</i></a>` : "");
  const c = $("#cancel");
  if (c) c.onclick = async () => { try { await api(`/api/runs/${run.id}/cancel`, { method: "POST" }); } catch (e) { toast(e.message, true); } };
  renderRail(run); renderLanes(run); renderMatrix(run); renderSide(run);
}
function railIndex(s) { return RAIL.findIndex(([, ss]) => ss.includes(s)); }
function renderRail(run) {
  let now = railIndex(run.status);
  const end = ["regenerate", "failed", "cancelled"].includes(run.status);
  if (end) now = run.diff ? 3 : run.matrix ? 2 : run.calibration ? 1 : 0;
  $("#rail").innerHTML = RAIL.map(([n], i) => `<div class="${i < now || run.status === "converged" ? "done" : i === now && !end ? "now" : ""}">${n}</div>`).join("");
}
function renderLanes(run) {
  const el = $("#lanes");
  if (!run.order.length) { el.innerHTML = `<div class="lane gen"><div class="L">·</div><div class="m">Preparing versions…</div></div>`; return; }
  el.innerHTML = run.order.map((id) => {
    const c = run.candidates[id];
    let state = c.state, cls = "", tag = "";
    const out = run.matrix && !run.alive.includes(id) && state === "alive";
    if (state === "generating") { cls = "gen"; tag = `<span class="tag">writing…</span>`; }
    else if (state === "generated") tag = `<span class="tag">ready</span>`;
    else if (state === "contract_error") { cls = "q"; tag = `<span class="tag bad" title="${esc(c.problem || "")}">contract error</span>`; }
    else if (state === "unstable") { cls = "q"; tag = `<span class="tag bad" title="Differs from itself between two runs on: ${esc((c.reason || []).join(", "))}">unstable · quarantined</span>`; }
    else if (state === "broken") { cls = "q"; tag = `<span class="tag bad" title="${esc((c.reason || []).join(", "))}">broken · quarantined</span>`; }
    else if (run.final === id && run.status === "converged") { cls = "win"; tag = `<span class="tag win">final</span>`; }
    else if (out) { cls = "gone"; tag = `<span class="tag out">ruled out</span>`; }
    else tag = `<span class="tag alive">alive</span>`;
    const canCode = !S.replay && ["generated", "alive", "unstable", "broken", "contract_error"].includes(state);
    return `<div class="lane ${cls}" data-id="${esc(id)}">
      <div class="L">${esc(id)}</div>
      <div><div class="m">${esc(c.model || "")}</div><div class="st">${tag}</div>${c.seed ? `<div class="seed">seeded: ${esc(seedText(c.seed))}</div>` : ""}</div>
      ${canCode ? `<button class="btn small ghost codebtn" data-code="${esc(id)}" aria-label="View code of version ${esc(id)}" title="View code">${ICO.eye}</button>` : ""}
    </div>`;
  }).join("");
  $$("[data-code]", el).forEach((b) => b.onclick = () => showCode(run.id, b.dataset.code));
}
async function showCode(runId, cand) {
  try {
    const [code, base] = await Promise.all([fetch(`/api/runs/${runId}/code/${cand}`).then((r) => r.text()), fetch(`/api/runs/${runId}/code/main`).then((r) => r.text())]);
    modal(`<div class="mhead" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><div><div class="eyebrow">Version ${esc(cand)}</div><h3 class="h3" style="margin-top:6px">app.py</h3></div>
      <div class="tabs" style="margin:0 84px 0 0"><button class="on" data-v="new">Version ${esc(cand)}</button><button data-v="base">Today (main)</button></div></div>
      <div class="code" id="codebox">${esc(code)}</div>`);
    $$(".modal [data-v]").forEach((b) => b.onclick = () => { $$(".modal [data-v]").forEach((x) => x.classList.toggle("on", x === b)); $("#codebox").textContent = b.dataset.v === "new" ? code : base; });
  } catch (e) { toast(e.message, true); }
}
function modal(html) {
  const m = $("#modal");
  m.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><div class="card"><button class="btn small ghost" style="position:absolute;top:14px;right:14px" id="mclose" aria-label="Close">Close</button>${html}</div></div>`;
  const close = () => (m.innerHTML = "");
  $("#mclose").onclick = close;
  $(".modal").onclick = (e) => { if (e.target.classList.contains("modal")) close(); };
  $("#mclose").focus();
}

/* matrix: built once, then classes updated in place so eliminations animate */
function renderMatrix(run) {
  const el = $("#matrix");
  const mx = run.matrix;
  if (!mx) {
    S.matrixBuilt = false;
    const copy = STAGE_COPY[run.status] || "";
    const p = run.probing;
    if (["regenerate", "failed", "cancelled"].includes(run.status)) {
      el.innerHTML = `<div class="mwait"><div><div class="eyebrow">Divergence matrix</div><p style="margin-top:12px">${esc(copy)}</p></div></div>`;
      return;
    }
    el.innerHTML = `<div class="mwait"><div><div class="orb"></div><div class="eyebrow">${run.status === "generating" ? "Agents writing" : "Agent thinking"}</div>
      <p style="margin:10px 0 0;color:var(--text)">${esc(copy)}</p>
      ${p ? `<p class="mono" style="margin:6px 0 0">${p.probes} probes × ${p.versions} versions × ${p.reruns} runs</p>` : ""}
      ${run.plan ? `<p class="mono" style="margin:6px 0 0;font-size:12.5px">${run.plan.scenario_probes} scenario probes${run.plan.ticket_numbers.length ? ` · edges around ${run.plan.ticket_numbers.join(", ")}` : ""}${run.plan.time_windows_s.length ? ` · windows ${run.plan.time_windows_s.map(secs).join(", ")}` : ""}</p>` : ""}
      <div class="bar"><i></i></div></div></div>`;
    return;
  }
  const cols = mx.columns;
  if (!S.matrixBuilt) {
    const gt = `minmax(80px,130px) 44px repeat(${cols.length}, minmax(26px,1fr))`;
    const head = `<div></div><div class="ch today" title="Today's code: coloured when it behaves like one of the groups">TODAY</div>` + cols.map((c) => `<div class="ch" data-col="${esc(c)}">${esc(c)}</div>`).join("");
    const rows = mx.rows.map((r, i) => {
      const label = `<div class="rl" data-row="${i}" title="Probe #${r.p}: versions first differ at request ${r.len}">${esc(r.ep)} · ${r.len}</div>`;
      const today = `<div class="cell ${r.today === null || r.today === undefined ? "none" : `g${r.today % 4}`}" data-row="${i}" title="${r.today === null ? "Today's code matches none of the groups" : "Today's code behaves like this group"}"></div>`;
      const cells = cols.map((c) => r.g[c] === undefined ? `<div class="cell q" data-row="${i}" data-col="${esc(c)}" title="Quarantined"></div>`
        : `<div class="cell g${r.g[c] % 4}" data-row="${i}" data-col="${esc(c)}"></div>`).join("");
      return label + today + cells;
    }).join("");
    el.innerHTML = `<div class="mhead"><div><div class="eyebrow">Divergence matrix</div><h2 class="h3" style="margin-top:6px;font-size:17px">Where the versions disagree</h2></div>
      <div class="stats" id="mstats"></div></div>
      ${mx.rows.length ? `<div class="mgrid" style="grid-template-columns:${gt}">${head}${rows}</div>` :
        `<div class="mwait" style="min-height:220px"><div><div class="h2" style="font-size:34px">0 open decisions</div><p>Every stable version behaves the same on all ${mx.probes} probes. Crux has nothing to ask.</p></div></div>`}
      <div class="mlegend">${mx.rows.length ? `<span><i style="background:var(--g0)"></i>outcome group 1</span><span><i style="background:var(--g1)"></i>group 2</span><span><i style="background:var(--g2)"></i>group 3</span><span><i style="background:var(--g3)"></i>group 4</span>` : ""}
      <span><i class="cell q" style="height:12px"></i>quarantined</span><span>Rows: one probe each, at its first disagreement${mx.divergent_probes > mx.rows.length ? ` (showing ${mx.rows.length} of ${mx.divergent_probes})` : ""}</span></div>`;
    S.matrixBuilt = true;
  }
  /* in-place state */
  const alive = new Set(run.alive);
  const final = run.status === "converged";
  $$("[data-col]", el).forEach((n) => n.classList.toggle("col-gone", !alive.has(n.dataset.col) && run.initial.includes(n.dataset.col)));
  const q = run.question;
  const qKey = q ? JSON.stringify(q.groups.map((g) => [...g.candidates].sort()).sort()) : null;
  mx.rows.forEach((r, i) => {
    const vals = new Set(run.alive.filter((c) => r.g[c] !== undefined).map((c) => r.g[c]));
    const done = vals.size <= 1;
    let hot = false;
    if (qKey) {
      const groups = {};
      run.alive.forEach((c) => { if (r.g[c] !== undefined) (groups[r.g[c]] = groups[r.g[c]] || []).push(c); });
      hot = JSON.stringify(Object.values(groups).map((g) => g.sort()).sort()) === qKey;
    }
    $$(`[data-row="${i}"]`, el).forEach((n) => { n.classList.toggle("row-done", done); n.classList.toggle("row-hot", hot); });
  });
  const open = mx.rows.filter((r) => new Set(run.alive.filter((c) => r.g[c] !== undefined).map((c) => r.g[c])).size > 1).length;
  const st = $("#mstats");
  if (st) st.innerHTML = `<span><b>${mx.divergent_probes}</b>of ${mx.probes} probes diverge</span><span><b>${final ? 0 : open}</b>rows still split</span><span><b>${run.alive.length}</b>alive</span>`;
}

/* side panel */
function renderSide(run) {
  const el = $("#side");
  const replay = !!S.replay;
  let main = "";
  if (run.question && run.status === "asking") main = questionCard(run, run.question);
  else if (run.cluster && run.status === "confirming") main = clusterCard(run, run.cluster);
  else if (run.status === "converged") main = `<div class="card notch"><span class="notch-ico">${ICO.check}</span><span class="pill green"><span class="dot"></span>Converged</span>
      <h3 class="h2" style="font-size:34px;margin:14px 0 6px">Version ${esc(run.final)}</h3>
      <p class="muted" style="margin:0 0 14px">${run.decisions.filter((d) => ["DECIDED", "DEFAULTED"].includes(d.kind)).length} questions, ${run.decisions.filter((d) => d.kind === "CONFIRMED").length} confirmations. ${run.tests ? (run.tests.cases ? `${run.tests.cases} tests generated and run on every version.` : "No decisions were made, so there is nothing to freeze as tests. Check the review list in the report.") : ""}</p>
      ${replay ? `<p class="muted" style="font-size:13px">This is a recording. Start a live run to get the report, patch and PR bundle.</p>` : `<a class="go" href="#/report/${run.id}"><span>Open report</span><i>${ARROW}</i></a>`}</div>`;
  else if (run.status === "regenerate") main = regenCard(run);
  else if (run.status === "failed") main = `<div class="card"><span class="pill red"><span class="dot"></span>Failed</span><h3 class="h3" style="margin:14px 0 8px">The run could not finish</h3>
      <p class="muted" style="margin:0 0 14px;word-break:break-word">${esc(run.error || "Unknown error")}</p>
      ${replay ? "" : `<div class="qactions"><button class="btn" id="retry">Try again</button><a class="btn ghost" href="#/">New run</a></div>`}</div>`;
  else if (run.status === "cancelled") main = `<div class="card"><span class="pill"><span class="dot"></span>Cancelled</span><p class="muted">The run was stopped; nothing was produced.</p><a class="btn" href="#/">New run</a></div>`;
  else main = `<div class="card"><span class="pill amber work"><span class="dot"></span>${esc(run.status === "generating" ? "Agents writing" : "Agent thinking")}</span>
      <p style="margin:14px 0 0">${esc(STAGE_COPY[run.status] || "")}</p>
      ${run.proposed.length ? `<div style="margin-top:14px"><div class="eyebrow" style="margin-bottom:8px">Open decisions the model proposed (to be verified by execution)</div>${run.proposed.map((d) => `<div class="logi" style="margin-bottom:6px"><span class="kbd">${esc(d.id)}</span><div><div class="what">${esc(d.question)}</div><div class="why">${d.options.map(esc).join(" · ")}</div></div></div>`).join("")}</div>` : ""}</div>`;
  const log = run.decisions.length ? `<div class="card"><div class="eyebrow" style="margin-bottom:12px">Decision log</div><div class="log">${run.decisions.map((d) => {
      const chosen = d.chosen !== null && d.chosen !== undefined && d.groups ? outcome(d.groups[d.chosen].outcome).head : d.kind === "ELIMINATED_BUG" ? `ruled out ${d.eliminated.join(", ")}` : d.kind === "REJECTED" ? "rejected" : "none matched";
      return `<div class="logi"><span class="lab ${esc(d.kind)}">${esc(d.kind.replace("_", " "))}</span><div><div class="what">${esc(chosen)}</div><div class="why">${esc(d.label || "")}${d.note ? ` · “${esc(d.note)}”` : ""}</div></div></div>`;
    }).join("")}</div></div>` : "";
  const notes = run.notes.length ? `<div class="notes">${run.notes.map((n) => `<div>${esc(n)}</div>`).join("")}</div>` : "";
  el.innerHTML = main + log + notes;
  bindSide(run);
}
function tileHTML(g, i, today, picked) {
  const o = outcome(g.outcome);
  const same = JSON.stringify(g.outcome) === JSON.stringify(today);
  return `<button class="tile ${picked === i ? "pick" : ""}" data-choice="${i}" aria-keyshortcuts="${i + 1}">
    <span class="k" style="background:var(--g${i % 4})">${i + 1}</span>
    <span><span class="o">${esc(o.head)}</span>${o.detail ? `<span class="d" style="display:block">${esc(o.detail)}</span>` : ""}
    <span class="who" style="display:block">VERSION${g.candidates.length > 1 ? "S" : ""} ${esc(g.candidates.join(", "))}${same ? `<span class="tag same">same as today</span>` : ""}</span></span></button>`;
}
function questionCard(run, q) {
  const t = outcome(q.today);
  const picked = S.replay ? S.replay.pick : null;
  return `<div class="card qcard notch"><span class="notch-ico">${ICO.q}</span>
    <span class="pill amber"><span class="dot"></span>Open decision ${esc(q.number)}</span>
    <div class="label">${esc(q.label)}</div>
    ${timeline(q.witness)}
    <div class="today"><span class="tp">Today</span><span>${esc(t.head)}${t.detail ? ` <span class="muted">· ${esc(t.detail)}</span>` : ""}</span></div>
    <div class="eyebrow" style="margin-bottom:8px">What should the last request do?</div>
    <div class="tiles">${q.groups.map((g, i) => tileHTML(g, i, q.today, picked)).join("")}</div>
    <div class="qactions"><button class="btn" data-choice="either" aria-keyshortcuts="0">Either is fine</button><button class="btn" id="nonebtn" aria-keyshortcuts="n">None of these</button></div>
    <div id="nonebox" hidden><textarea class="note" id="nonenote" maxlength="500" placeholder="What should happen instead? (becomes a constraint for regeneration)"></textarea>
      <div class="qactions"><button class="btn primary" data-choice="none">Send: none match</button></div></div>
    <div class="keys"><span class="kbd">1</span>–<span class="kbd">${q.groups.length}</span> pick <span class="kbd">0</span> either <span class="kbd">N</span> none
      <span style="margin-left:auto">${q.alive.length} versions alive · an answer leaves ${esc(q.expected_survivors)} on average</span></div></div>`;
}
function clusterCard(run, c) {
  const t = outcome(c.today), a = outcome(c.after);
  const groups = {};
  for (const [v, o] of Object.entries(c.versions || {})) { const k = JSON.stringify(o); (groups[k] = groups[k] || { o, vs: [] }).vs.push(v); }
  return `<div class="card qcard notch"><span class="notch-ico">${ICO.eye}</span>
    <span class="pill amber"><span class="dot"></span>Nobody decided this</span>
    <div class="label">Version ${esc(c.final)} changes what happens here. Keep it?</div>
    ${timeline(c.witness)}
    <div class="today"><span class="tp">Today</span><span>${esc(t.head)}${t.detail ? ` <span class="muted">· ${esc(t.detail)}</span>` : ""}</span></div>
    <div class="today" style="border-color:rgba(245,185,65,.45)"><span class="tp" style="background:var(--amber);color:#111">After</span><span>${esc(a.head)}${a.detail ? ` <span class="muted">· ${esc(a.detail)}</span>` : ""}</span></div>
    <div class="eyebrow" style="margin:4px 0 8px">The versions disagreed on it</div>
    <div class="log" style="margin-bottom:6px">${Object.values(groups).map((g) => `<div class="logi"><span class="kbd">${esc(g.vs.join(", "))}</span><div><div class="what">${esc(outcome(g.o).head)}</div>${outcome(g.o).detail ? `<div class="why">${esc(outcome(g.o).detail)}</div>` : ""}</div></div>`).join("")}</div>
    <div class="qactions"><button class="btn primary" data-accept="1" aria-keyshortcuts="y">Keep it</button><button class="btn" id="rejbtn" aria-keyshortcuts="n">Reject</button></div>
    <div id="rejbox" hidden><textarea class="note" id="rejnote" maxlength="500" placeholder="What should happen instead?"></textarea><div class="qactions"><button class="btn primary" data-accept="0">Send: reject</button></div></div>
    <div class="keys"><span class="kbd">Y</span> keep <span class="kbd">N</span> reject <span style="margin-left:auto">${esc(c.probes)} probes hit this · ${esc(c.remaining)} left to confirm</span></div></div>`;
}
function regenCard(run) {
  const live = run.mode === "live" && S.config.live && !S.replay;
  const cons = run.decisions.filter((d) => ["REGENERATE", "REJECTED"].includes(d.kind));
  return `<div class="card"><span class="pill red"><span class="dot"></span>Regenerate</span>
    <h3 class="h3" style="margin:14px 0 8px">${esc(run.reason || "None of the versions match your intent.")}</h3>
    <p class="muted" style="margin:0 0 10px">Crux will not ship a version you ruled out. ${live ? "A new round of versions will be written with your answers as constraints." : "Stand-in versions are fixed, so regeneration needs live mode (GROQ_API_KEY)."}</p>
    ${cons.length ? `<div class="notes" style="margin-bottom:12px">${cons.map((d) => `<div>${esc(d.label || "")}${d.note ? ` · “${esc(d.note)}”` : ""}</div>`).join("")}</div>` : ""}
    ${S.replay ? "" : `<div class="qactions">${live ? `<button class="btn primary" id="regen">Regenerate versions</button>` : `<button class="btn" disabled title="Needs GROQ_API_KEY">Regenerate versions</button>`}<a class="btn ghost" href="#/">New run</a></div>`}</div>`;
}
function bindSide(run) {
  if (S.replay) return;
  $$("#side [data-choice]").forEach((b) => b.onclick = () => sendAnswer(run, b.dataset.choice));
  const nb = $("#nonebtn");
  if (nb) nb.onclick = () => { $("#nonebox").hidden = false; $("#nonenote").focus(); };
  const rb = $("#rejbtn");
  if (rb) rb.onclick = () => { $("#rejbox").hidden = false; $("#rejnote").focus(); };
  $$("#side [data-accept]").forEach((b) => b.onclick = () => sendConfirm(run, b.dataset.accept === "1"));
  const rg = $("#regen");
  if (rg) rg.onclick = async () => { rg.disabled = true; try { const r = await api(`/api/runs/${run.id}/regenerate`, { method: "POST" }); location.hash = `#/run/${r.id}`; } catch (e) { toast(e.message, true); rg.disabled = false; } };
  const rt = $("#retry");
  if (rt) rt.onclick = async () => { rt.disabled = true; try { const r = await api("/api/runs", { method: "POST", body: JSON.stringify({ task: run.task, ticket: run.ticket, mode: run.mode }) }); location.hash = `#/run/${r.id}`; } catch (e) { toast(e.message, true); rt.disabled = false; } };
}
async function sendAnswer(run, choice) {
  if (S.busy || !run.question) return;
  const q = run.question;
  const note = choice === "none" ? ($("#nonenote")?.value || "") : "";
  const c = /^\d+$/.test(choice) ? Number(choice) : choice;
  if (typeof c === "number" && (c < 0 || c >= q.groups.length)) return;
  S.busy = true;
  $$("#side .tile").forEach((t) => t.classList.toggle("pick", t.dataset.choice === String(c)));
  try { await api(`/api/runs/${run.id}/answer`, { method: "POST", body: JSON.stringify({ question_id: q.id, choice: c, note }) }); }
  catch (e) { toast(e.message, true); }
  finally { S.busy = false; }
}
async function sendConfirm(run, accept) {
  if (S.busy || !run.cluster) return;
  S.busy = true;
  try { await api(`/api/runs/${run.id}/confirm`, { method: "POST", body: JSON.stringify({ cluster_id: run.cluster.id, accept, note: accept ? "" : ($("#rejnote")?.value || "") }) }); }
  catch (e) { toast(e.message, true); }
  finally { S.busy = false; }
}
document.addEventListener("keydown", (e) => {
  if ($("#modal").innerHTML && e.key === "Escape") { $("#modal").innerHTML = ""; return; }
  const run = S.run;
  if (!run || S.replay || e.metaKey || e.ctrlKey || e.altKey) return;
  if (["TEXTAREA", "INPUT"].includes(document.activeElement?.tagName)) return;
  if (run.status === "asking" && run.question) {
    if (/^[1-9]$/.test(e.key) && Number(e.key) <= run.question.groups.length) { e.preventDefault(); sendAnswer(run, String(Number(e.key) - 1)); }
    else if (e.key === "0") { e.preventDefault(); sendAnswer(run, "either"); }
    else if (e.key.toLowerCase() === "n") { e.preventDefault(); $("#nonebtn")?.click(); }
  } else if (run.status === "confirming" && run.cluster) {
    if (e.key.toLowerCase() === "y") { e.preventDefault(); sendConfirm(run, true); }
    else if (e.key.toLowerCase() === "n") { e.preventDefault(); $("#rejbtn")?.click(); }
  }
});

/* ------------------------------------------------------------------ report */
async function openReport(id) {
  $("#view").innerHTML = `<div class="wrap"><div class="mwait"><div><div class="orb"></div>Loading report…</div></div></div>`;
  let rep, st;
  try { [rep, st] = await Promise.all([api(`/api/runs/${id}/report`), api(`/api/runs/${id}`)]); }
  catch (e) {
    $("#view").innerHTML = `<div class="wrap"><div class="card state"><span class="pill"><span class="dot"></span>No report</span><h1 class="h2">${esc(e.message)}</h1><p><a class="btn" href="#/run/${esc(id)}">Back to the run</a></p></div></div>`;
    return;
  }
  const r = rep.result, cfg = S.config;
  const qn = r.decisions.filter((d) => ["DECIDED", "DEFAULTED"].includes(d.kind)).length;
  const cn = r.decisions.filter((d) => d.kind === "CONFIRMED").length;
  const review = r.clusters.filter((c) => c.label === "CONSENSUS");
  const tests = Object.entries(r.tests.results);
  $("#view").innerHTML = `<div class="wrap">
    <div class="rhead"><div><div class="eyebrow">Report · ${esc(st.task_title)} · ${st.mode === "live" ? "live versions" : "stand-in versions, engine live"}</div>
      <h1 class="display" style="font-size:clamp(44px,6vw,84px);margin-top:12px">Converged on version ${esc(r.final)}</h1>
      <p class="muted" style="margin:10px 0 0;max-width:720px">${esc(st.ticket)}</p></div>
      <div><div class="ractions">
        <a class="btn primary" href="/api/runs/${esc(id)}/bundle" download>Download PR bundle</a>
        ${rep.pr_url ? `<a class="btn" href="${esc(rep.pr_url)}" target="_blank" rel="noopener">View PR</a>` : `<button class="btn" id="openpr" ${cfg.github ? "" : "disabled"}>Open GitHub PR</button>`}
        <button class="btn ghost" id="copypr">Copy PR body</button>
      </div>${cfg.github ? "" : `<p class="why-off" style="margin-left:auto">Open PR needs GITHUB_TOKEN and GITHUB_REPO on the server. The bundle holds the same patch, tests and PR body.</p>`}</div></div>
    <div class="stats4">
      <div class="card stat"><b>${qn}</b><span>questions asked</span></div>
      <div class="card stat"><b>${cn}</b><span>changes confirmed</span></div>
      <div class="card stat"><b>${r.probes}</b><span>probes per version</span></div>
      <div class="card stat"><b>${r.tests.cases}</b><span>tests generated</span></div>
    </div>
    <div class="rgrid">
      <div class="stack">
        <div class="card"><div class="eyebrow" style="margin-bottom:12px">Decision log</div>
          ${r.decisions.length ? "" : `<p class="muted" style="margin:0">No decisions were needed: the stable versions behaved the same on every probe.${review.length ? " Check the review list below." : ""}</p>`}
          <table class="tbl" ${r.decisions.length ? "" : "hidden"}><thead><tr><th>Kind</th><th>Input</th><th>Outcome kept</th></tr></thead><tbody>
          ${r.decisions.map((d) => `<tr><td><span class="lab ${esc(d.kind)}">${esc(d.kind.replace("_", " "))}</span></td><td>${esc(d.label || "")}${d.note ? `<div class="muted" style="font-size:12px">“${esc(d.note)}”</div>` : ""}</td>
            <td class="chg">${d.chosen !== null && d.chosen !== undefined && d.groups ? `${esc(outcome(d.groups[d.chosen].outcome).head)}<div class="muted" style="font-size:12px">${esc(outcome(d.groups[d.chosen].outcome).detail)}</div>` : d.kind === "ELIMINATED_BUG" ? `ruled out ${esc(d.eliminated.join(", "))}` : "—"}</td></tr>`).join("")}
          </tbody></table></div>
        <div class="card"><div class="eyebrow" style="margin-bottom:12px">Behaviour diff vs today's code</div>
          ${r.clusters.length ? `<table class="tbl"><thead><tr><th>Label</th><th>Change</th><th>Probes</th></tr></thead><tbody>
          ${r.clusters.map((c) => `<tr><td><span class="lab ${esc(c.label)}">${esc(c.label)}</span></td><td><div class="muted mono" style="font-size:12px;margin-bottom:4px">${esc(c.endpoint)}${exampleOf(c)}</div>${changeLine(c.change)}</td><td class="mono">${esc(c.probes)}</td></tr>`).join("")}
          </tbody></table>` : `<p class="muted">No behaviour change against today's code on any probe.</p>`}</div>
        <div class="card"><div class="eyebrow" style="margin-bottom:10px">Review: changes all versions made that nobody asked for</div>
          ${review.length ? review.map((c) => `<div style="margin-bottom:12px"><div class="what mono" style="font-size:13px">${esc(c.endpoint)}${exampleOf(c)}</div>${changeLine(c.change)}</div>`).join("") + `<p class="muted" style="font-size:13px;margin:0">Every version agreed, so Crux did not ask. Agreement is not proof the ticket meant it.</p>` : `<p class="muted" style="margin:0">None.</p>`}</div>
      </div>
      <div class="stack">
        <div class="card notch"><span class="notch-ico">${ICO.check}</span><div class="eyebrow" style="margin-bottom:14px">Generated tests, run on every version</div>
          <div class="tests">${tests.map(([n, t]) => {
            const tot = (t.passed || 0) + (t.failed || 0) || 1;
            return `<div class="trow"><span class="L">${esc(n === "main" ? "MAIN" : n)}</span><span class="tb" title="${t.passed} passed, ${t.failed} failed"><i class="p" style="width:${(100 * (t.passed || 0)) / tot}%"></i><i class="f" style="width:${(100 * (t.failed || 0)) / tot}%"></i></span>
              <span class="mono" style="text-align:right">${t.passed}✓ ${t.failed}✗${n === r.final ? " · final" : ""}</span></div>`;
          }).join("")}</div>
          ${tests.length ? `<p class="muted" style="font-size:12.5px;margin:14px 0 0">Green on the survivor and red on the versions you ruled out means the tests really pin your answers. Probes passed ≠ proof.</p>` : `<p class="muted" style="margin:0 46px 0 0">No tests: they freeze the author's answers, and no question was asked.</p>`}</div>
        <div class="card"><div class="tabs"><button class="on" data-tab="diff">Patch</button><button data-tab="tests">Tests file</button><button data-tab="pr">PR body</button></div>
          <div class="code" id="rcode"></div></div>
      </div>
    </div></div>`;
  const show = (t) => {
    $$("[data-tab]").forEach((b) => b.classList.toggle("on", b.dataset.tab === t));
    const box = $("#rcode");
    if (t === "diff") box.innerHTML = rep.diff.split("\n").map((l) => `<span class="${l.startsWith("@@") ? "hunk" : l.startsWith("+") ? "add" : l.startsWith("-") ? "del" : ""}">${esc(l)}</span>`).join("\n");
    else box.textContent = t === "tests" ? rep.tests_source : rep.pr_body;
  };
  $$("[data-tab]").forEach((b) => b.onclick = () => show(b.dataset.tab));
  show("diff");
  $("#copypr").onclick = async () => { try { await navigator.clipboard.writeText(rep.pr_body); toast("PR body copied."); } catch { toast("Clipboard is blocked here; use the PR body tab.", true); } };
  const op = $("#openpr");
  if (op && cfg.github) op.onclick = async () => { op.disabled = true; try { const x = await api(`/api/runs/${id}/pr`, { method: "POST" }); toast("PR opened."); window.open(x.url, "_blank", "noopener"); openReport(id); } catch (e) { toast(e.message, true); op.disabled = false; } };
}

/* ------------------------------------------------------------------ replay */
function stopReplay() { if (S.replay) { clearTimeout(S.replay.timer); S.replay = null; } }
async function openReplay(id) {
  let rec;
  try { rec = await api(`/api/replays/${id}`); }
  catch (e) { $("#view").innerHTML = `<div class="wrap"><div class="card state"><h1 class="h2">No recording</h1><p class="muted">${esc(e.message)}</p><a class="btn" href="#/runs">Runs &amp; replays</a></div></div>`; return; }
  S.replay = { rec, i: 0, speed: 1, paused: false, timer: 0, pick: null };
  S.run = newRun({ id, task: rec.task, task_title: rec.title, ticket: rec.ticket, mode: rec.mode, status: "queued" });
  S.matrixBuilt = false;
  buildRunShell(S.run);
  replayBar();
  stepReplay();
}
function replayBar() {
  const R = S.replay;
  if (!R) return;
  $("#replaybar").innerHTML = `<div class="replaybar">● Replay · recorded ${esc(R.rec.recorded)} · ${R.rec.mode === "live" ? "live versions" : "stand-in versions"} · not a live run
    <button class="btn small" id="rp-pause">${R.paused ? "Play" : "Pause"}</button><button class="btn small" id="rp-speed">${R.speed}×</button><a class="btn small" href="#/">Exit</a></div>`;
  $("#rp-pause").onclick = () => { R.paused = !R.paused; replayBar(); if (!R.paused) stepReplay(); };
  $("#rp-speed").onclick = () => { R.speed = R.speed === 1 ? 2 : R.speed === 2 ? 4 : 1; replayBar(); };
}
function stepReplay() {
  const R = S.replay;
  if (!R || R.paused) return;
  const evs = R.rec.events;
  if (R.i >= evs.length) return;
  const ev = evs[R.i];
  // show the recorded choice on the card before it is applied
  if (ev.type === "decision" && S.run.question && S.run.question.id === ev.data.id && R.pick === null && ev.data.chosen !== null) {
    R.pick = ev.data.chosen; renderRun(S.run);
    R.timer = setTimeout(stepReplay, 900 / R.speed); return;
  }
  R.pick = null;
  apply(S.run, ev);
  renderRun(S.run);
  R.i++;
  const next = evs[R.i];
  let wait = next ? Math.min(Math.max((next.t - ev.t) * 1000, 120), 1400) : 0;
  if (ev.type === "question" || ev.type === "cluster") wait = 3200;
  if (next) R.timer = setTimeout(stepReplay, wait / R.speed);
}

/* ------------------------------------------------------------------ boot */
(function grid() {
  const g = $("#grid");
  const n = 14;
  g.innerHTML = Array.from({ length: n }, (_, i) => `<i style="left:${8 + (84 * i) / (n - 1)}%"></i>`).join("");
})();
(async function boot() {
  try { S.config = await api("/api/config"); }
  catch (e) { $("#view").innerHTML = `<div class="wrap"><div class="card state"><h1 class="h2">Server unreachable</h1><p class="muted">${esc(e.message)}. Start it with <span class="mono">uvicorn server.app:app</span>.</p></div></div>`; return; }
  topRight();
  route();
})();
