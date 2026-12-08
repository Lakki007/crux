/* Demo mode guide: shows the chapter named in the address (/demo-mode/<page>), remembers what was read, runs the small widgets. */
"use strict";
(() => {
  const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const CH = [["start", "Start here", "How to use this guide", "2 min"], ["basics", "Words you need", "Services, requests, tickets, tests. No coding background needed", "6 min"],
    ["problem", "The problem", "What goes wrong when an AI gets a vague ticket", "5 min"], ["solution", "Our solution", "The idea, step by step, on one example", "7 min"],
    ["tour", "Guided tour", "Walk through the real app, button by button", "20 min"], ["screens", "Every page and button", "Look up what anything does", "8 min"],
    ["engine", "Inside the engine", "How Crux finds disagreements and picks questions", "12 min"], ["ai", "Where AI is used", "Live, stand-in and replay; what the AI may and may not do", "5 min"],
    ["services", "The three services", "Each ticket, each version, and what to expect", "6 min"], ["code", "Code and deployment", "Files, API, data, and how it reaches the internet", "8 min"],
    ["limits", "Limits and what's proven", "What to claim, and what not to", "5 min"], ["check", "Check yourself", "12 questions to see if it stuck", "6 min"]];
  const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };
  const href = (id) => (id === "start" ? "/demo-mode" : `/demo-mode/${id}`);
  const read = (id) => !!store.get(`crux-read-${id}`);
  const isLocal = (id) => id !== "tour";                          // the tour is its own page
  let cur = null;

  function render(top = true) {
    const slug = location.pathname.replace(/^\/demo-mode\/?/, "").replace(/\/$/, "") || "start";
    cur = CH.some(([id]) => id === slug && isLocal(id)) ? slug : "start";
    if (cur !== slug) history.replaceState(null, "", href("start"));
    const i = CH.findIndex(([id]) => id === cur), prev = CH[i - 1], next = CH[i + 1];
    $$("[data-ch]").forEach((s) => (s.hidden = s.dataset.ch !== cur));
    document.title = `${CH[i][1]} · Crux demo mode`;
    $("#nav").innerHTML = CH.map(([id, t], n) => `<li><a href="${href(id)}" class="${id === cur ? "on" : ""} ${read(id) ? "read" : ""}" ${id === cur ? `aria-current="page"` : ""}><span>${n + 1}</span><span>${t}</span><span class="tick" aria-label="${read(id) ? "read" : ""}">✓</span></a></li>`).join("");
    $("#menu").firstElementChild.textContent = `${i + 1}. ${CH[i][1]}`;
    $(".gd-nav").classList.remove("open");
    $("#foot").innerHTML = `${prev ? `<a class="btn" href="${href(prev[0])}">Back: ${prev[1]}</a>` : "<span></span>"}${next ? `<a class="btn primary" data-done href="${href(next[0])}">Next: ${next[1]}</a>` : `<a class="btn primary" href="/">Open the real app</a>`}`;
    if (top) scrollTo(0, 0);
  }
  $("#toc").innerHTML = CH.slice(1).map(([id, t, d, m], n) => `<a class="tocard" href="${href(id)}"><i>${n + 2}</i><span><b>${t}</b>${d}</span><em>${m}</em></a>`).join("");
  $("#menu").onclick = () => $(".gd-nav").classList.toggle("open");
  document.addEventListener("click", (e) => {
    const a = e.target.closest("a");
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || a.target || a.origin !== location.origin) return;
    if (a.hasAttribute("data-done")) store.set(`crux-read-${cur}`, "1");
    if (!/^\/demo-mode(\/(?!tour)[a-z]+)?$/.test(a.pathname) || a.hash) return;
    e.preventDefault();
    history.pushState(null, "", a.pathname);
    render();
    $("#main").focus({ preventScroll: true });
  });
  window.addEventListener("popstate", () => render(false));

  /* ---- widget: which question is best? */
  const groups = [0, 1, 2, 0], N = groups.length;
  function survivors() {
    const n = {};
    groups.forEach((g) => (n[g] = (n[g] || 0) + 1));
    const sizes = Object.values(n), e = sizes.reduce((s, x) => s + x * x, 0) / N;
    $("#sv").innerHTML = groups.map((g, i) => `<button style="background:var(--g${g})" data-i="${i}" aria-label="Version ${"ABCD"[i]}, group ${g + 1}">${"ABCD"[i]}</button>`).join("");
    $("#svout").textContent = sizes.length === 1 ? "All four behave the same. There is nothing to ask."
      : `(${sizes.map((x) => `${x}²`).join(" + ")}) ÷ ${N} = ${e} versions left on average`;
    $$("#sv button").forEach((b) => b.onclick = () => { const i = Number(b.dataset.i); groups[i] = (groups[i] + 1) % 4; survivors(); $(`#sv [data-i="${i}"]`).focus(); });
  }
  survivors();
  /* ---- widget: chance of missing a rare behaviour */
  function miss() {
    const p = Number($("#mp").value), q = Number($("#mq").value), m = 100 * Math.pow(1 - q / 100, p);
    $("#mpv").textContent = p; $("#mqv").textContent = q;
    $("#mout").textContent = `Chance that no probe hits it: ${m < 0.1 ? "under 0.1" : m.toFixed(1)}%`;
  }
  $("#mp").oninput = $("#mq").oninput = miss;
  miss();

  /* ---- quiz: [question, answers (first is right), why] */
  const QUIZ = [
    ["What problem does Crux solve?", ["Tickets leave things unsaid, and a coding agent fills the gaps with guesses nobody sees", "AI-written code runs too slowly", "Programmers write too few tests"], "The code can be good and the tests can pass, and it can still not be what the author meant."],
    ["When does Crux ask a question?", ["When stable versions behave differently on the same requests", "Whenever the AI thinks the ticket is unclear", "Always once per ticket"], "Disagreement that was measured by running code is the trigger, not an opinion about the wording."],
    ["Why does every probe run twice on each version?", ["To learn which fields are random noise and to catch versions that disagree with themselves", "In case the first run crashes", "To average the timings"], "Tokens and IDs become noise to ignore. A version whose status code or emails change between runs is quarantined."],
    ["In the matrix, what do two colours in one row mean?", ["Those versions behaved differently on that probe", "One version is right and the other is wrong", "One version was slower"], "Colours only group versions inside one row. They say nothing about which is right."],
    ["You press \"Either is fine\". What happens?", ["Crux keeps the versions matching today's behaviour if there are any, and logs DEFAULTED", "The question is skipped and all versions stay", "A random version is chosen"], "If no version matches today, the largest group is kept. It is logged as a default, not as your decision."],
    ["Only version A is left, and then Crux shows \"Nobody decided this\". Why?", ["A changes something the versions disagreed on and no answer covered", "A crashed", "It is repeating the last question"], "This is the convergence rule. In the password example it is unknown emails going from 404 to 429."],
    ["All versions make the same wrong assumption. What does Crux do?", ["It doesn't ask, but lists the change in Review as CONSENSUS", "It detects the mistake and asks", "It regenerates the versions"], "Agreement is not proof. The precise password-reset ticket shows exactly this."],
    ["In stand-in mode, what is hand-written?", ["Only the versions of the code", "The versions and the questions", "Everything; nothing really runs"], "Probing, noise, questions, the behaviour diff and the tests are all computed live."],
    ["What is AI not allowed to do in live mode?", ["Decide the outputs, groups or labels shown on a question card", "Write the versions", "Suggest which decisions might be open"], "Everything on a card comes from running the code. The AI proposes, writes, and flags likely bugs."],
    ["Why run the generated tests on versions that were ruled out?", ["To show the tests can fail, so they really pin down your answers", "To give those versions a second chance", "To measure speed"], "A test that passes on every version protects nothing."],
    ["The server restarts. What happens to a finished run?", ["It can be replayed, but its report and bundle no longer open", "Nothing changes", "It is deleted"], "Sessions live in memory; the recorded events live on disk. Download the bundle if you need to keep it."],
    ["Which sentence is safe to say?", ["\"Crux never ships a guess the versions disagree on.\"", "\"Crux never ships a guess.\"", "\"Crux is the first tool ever to do this.\""], "The shorter claim is false, because versions can share a wrong guess. And we haven't checked everything ever made."],
  ];
  let score = 0, done = 0;
  $("#quiz").innerHTML = QUIZ.map(([q, a], i) => {
    const order = a.map((_, j) => (j + i) % a.length);            // fixed shuffle, so the right answer moves around
    return `<div class="quiz" data-q="${i}"><h2>${i + 1}. ${q}</h2>${order.map((j) => `<button data-a="${j}">${a[j]}</button>`).join("")}<p role="status"></p></div>`;
  }).join("");
  $$("#quiz button").forEach((b) => b.onclick = () => {
    const box = b.closest(".quiz"), ok = b.dataset.a === "0";
    $$("button", box).forEach((x) => { x.disabled = true; if (x.dataset.a === "0") x.classList.add("right"); });
    if (!ok) b.classList.add("wrong");
    $("p", box).textContent = `${ok ? "Right." : "Not quite."} ${QUIZ[box.dataset.q][2]}`;
    score += ok; done += 1;
    $("#score").textContent = done < QUIZ.length ? `${score} right out of ${done} answered` : `Finished: ${score} of ${QUIZ.length} right.${score < QUIZ.length ? " Reread the chapters behind the ones you missed." : ""}`;
    if (done === QUIZ.length) { store.set("crux-read-check", "1"); render(false); }
  });

  const step = store.get("crux-tour-step");
  if (step && step !== "welcome" && step !== "done" && /^[a-z0-9-]+$/.test(step)) $("#resume").innerHTML = `<a class="btn" href="/demo-mode/tour/${step}">Resume the tour where you left it</a>`;
  render(false);
})();
