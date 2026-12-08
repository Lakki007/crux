/* Guided tour, part 1: loaded before app.js. Answers the app's API calls from recording.json, so the tour shows the
   real UI on a real recorded run without starting anything on the server. Only /api/config reaches the server. */
"use strict";
const TOUR = { onAction: null, rec: null };
(() => {
  const realFetch = window.fetch.bind(window);
  const loaded = realFetch("/demo/recording.json").then((r) => r.json()).then((j) => (TOUR.rec = j));
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const KEYS = ["id", "task", "task_title", "ticket", "mode", "status", "created", "variant", "parent", "error", "events", "pr_url"];
  const summary = (r) => Object.fromEntries(KEYS.map((k) => [k, r.state[k]]));

  window.fetch = async (url, opts = {}) => {
    const path = String(url);
    if (!path.startsWith("/api/")) return realFetch(url, opts);
    const rec = await loaded;
    const runs = Object.values(rec.runs);
    const post = (opts.method || "GET") === "POST";
    const body = opts.body ? JSON.parse(opts.body) : {};
    if (path === "/api/config") {
      const r = await realFetch(url, opts);
      if (!r.ok) return r;
      return json({ ...(await r.json()), live: false, github: false, github_repo: null });   // the recording is stand-in mode
    }
    if (path === "/api/runs") return json(post ? summary(rec.runs.vague) : runs.map(summary).reverse());
    if (path === "/api/replays") return json(runs.filter((r) => r.report).map((r) => ({ id: r.state.id, title: r.state.task_title,
      task: r.state.task, ticket: r.state.ticket, mode: r.state.mode, recorded: r.state.created, source: "run" })).reverse());
    const m = path.match(/^\/api\/runs\/([a-f0-9]{10})(?:\/(\w+)(?:\/(\w+))?)?$/);
    const run = m && runs.find((r) => r.state.id === m[1]);
    if (!run) return json({ detail: "Not part of the guided tour." }, 404);
    if (post) { setTimeout(() => TOUR.onAction && TOUR.onAction(m[2], body), 0); return json({ ok: true }); }
    if (!m[2]) return json(run.state);
    if (m[2] === "report") return json(run.report);
    if (m[2] === "code") return new Response(run.code[m[3]]);
    return json({ detail: "Not part of the guided tour." }, 404);
  };
})();
