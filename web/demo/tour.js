/* Guided tour, part 2: loaded after app.js. Each step names a screen state, a part of it to highlight, and what to say.
   Steps are addressable: /demo-mode/tour/<id>. Uses app.js's own views, reducer and handlers. */
"use strict";
(() => {
  /* ---------------------------------------------------------------- screen states */
  const home_ = (preset) => ({ v: "home", preset });
  const run_ = (r, type, nth = 1, extra = {}) => ({ v: "run", r, type, nth, ...extra });   // everything up to the nth event of a type
  const report_ = (r) => ({ v: "report", r });
  const pickOne = { on: "answer", want: (b) => b.choice === 0, keys: /^[0-9n]$/i, allow: "#side .tiles, #side [data-choice='either']" };
  const testsLine = (v) => { const t = TOUR.rec.runs.vague.report.result.tests.results[v]; return `${t.passed} passed, ${t.failed} failed`; };

  const STEPS = [
    /* ---- new run */
    { id: "welcome", sec: "New run page", s: home_("vague"), t: "This is the real app",
      b: `<p>You are looking at Crux's own interface, playing back a run we recorded from the real engine. I'll point at each part, say what it is, and say what happens behind it.</p>
          <p>Nothing here starts a run on the server, so you can't break anything.</p>
          <p>Use <b>Next</b> and <b>Back</b>, or the <kbd>→</kbd> <kbd>←</kbd> keys. Sometimes I'll ask you to press the real button.</p>` },
    { id: "menu", sec: "New run page", s: home_("vague"), sel: ".navpill", alt: ".brand", t: "The menu: three pages",
      b: `<ul><li><b>New run</b>: this page. Pick a ticket and start Crux.</li><li><b>Runs &amp; replays</b>: every past run, and recordings you can watch.</li><li><b>How it works</b>: a one-page summary for visitors.</li></ul><p>Two more pages have no menu entry: the <b>run page</b>, which opens when you start a run, and the <b>report</b>, which opens when it finishes.</p>` },
    { id: "mode", sec: "New run page", s: home_("vague"), sel: "#topright .pill", t: "The mode badge",
      b: `<p>This tells you who writes the versions of the code.</p><ul><li><b>Stand-in mode</b>: we wrote the versions by hand, in advance. Everything after that (testing them, finding differences, asking, checking) really runs.</li><li><b>Live · Groq</b>: AI models write the versions on the spot.</li></ul>`,
      k: `The server is in live mode when it has a <code>GROQ_API_KEY</code>. The badge comes from <code>GET /api/config</code>.` },
    { id: "service", sec: "New run page", s: home_("vague"), sel: ".composer .row:nth-child(1)", t: "Service: the code being changed",
      b: `<p>A service is a small program that answers requests. Crux ships with three. The text on the right says what the selected one does today.</p><p>We'll use <b>Password reset</b>: you send it an email address. If the account exists, it sends a reset email. If not, it answers 404 (not found).</p>`,
      k: `Each service is a folder in <code>demo/tasks/</code> holding today's code, two tickets, and the kinds of requests worth trying.` },
    { id: "preset", sec: "New run page", s: home_("vague"), sel: ".composer .row:nth-child(2)", t: "Ticket: vague, precise, or your own",
      b: `<ul><li><b>Vague ticket</b>: leaves things unsaid. Expect questions.</li><li><b>Precise ticket</b>: spells everything out. Expect no questions.</li><li><b>Write my own</b>: clears the box so you can type any change. This needs live mode, because nobody has hand-written versions for a ticket you just invented.</li></ul>` },
    { id: "ticket", sec: "New run page", s: home_("vague"), sel: "#ticket", t: "Read this ticket like a programmer",
      b: `<p>It sounds clear. Now try to build it:</p><ul><li>Limit per email address, or per computer (IP)?</li><li>When the limit is hit: show an error, or pretend it worked?</li><li>What about emails that have no account?</li></ul><p>The ticket answers none of these. A normal coding agent picks an answer for each and doesn't tell you.</p>` },
    { id: "hint", sec: "New run page", s: home_("vague"), sel: "#hint", t: "The hint: what Run will do",
      b: `<p>This line always says where the versions will come from. If you type a custom ticket without live mode, it explains why, and the Run button switches off. Crux refuses to pretend.</p>` },
    { id: "start", sec: "New run page", s: home_("vague"), sel: "#runbtn", t: "Start the run",
      b: `<p>This sends the service and the ticket to the server and opens the run page.</p>`,
      k: `<code>POST /api/runs</code> creates a run with a 10-character id and starts it in the background. At most 2 runs can be working at once; a third gets a "wait for one to finish" message.`,
      act: "Press Run Crux", do: { hash: /^#\/run\// } },

    /* ---- run page */
    { id: "run-header", sec: "Run page", s: run_("vague", "candidate", 5), sel: ".runbar .ticket", t: "The run page: what is running",
      b: `<p>The ticket, then badges for the current status, where the versions came from, and how many there are. After testing, the number of probes and the engine's time appear here too.</p>`,
      k: `The page listens to a live stream from the server (<code>GET /api/runs/{id}/events</code>). The engine publishes each thing it computes as an event, and the page draws it. That's why the numbers on screen are never made up by the page.` },
    { id: "rail", sec: "Run page", s: run_("vague", "candidate", 5), sel: "#rail", t: "Six stages",
      b: `<ol><li><b>Generate</b>: get several versions of the change.</li><li><b>Probe</b>: try hundreds of request sequences on all of them.</li><li><b>Ask</b>: show you where they disagree.</li><li><b>Confirm</b>: check side-changes nobody chose.</li><li><b>Test</b>: turn your answers into tests.</li><li><b>Report</b>: the finished package.</li></ol><p>Amber is the current stage; green is done.</p>` },
    { id: "lanes", sec: "Run page", s: run_("vague", "candidate", 5), sel: "#lanes", t: "The versions, A to E",
      b: `<p>Five complete implementations of the same ticket. Each reads the vague parts differently:</p><ul><li><b>A</b>: limits per email, answers "too many requests".</li><li><b>B</b>: limits per IP address instead.</li><li><b>C</b>: limits per email, but pretends the email was sent.</li><li><b>D</b>: like A, but also hides whether an account exists.</li><li><b>E</b>: picks its limit at random (3 or 4). Deliberately bad.</li></ul><p>Crux isn't told any of this. It has to find out by running them.</p>` },
    { id: "probing", sec: "Run page", s: run_("vague", "stage", 2), sel: "#matrix", t: "Probing: the experiment",
      b: `<p>A <b>probe</b> is a short script of requests, such as "ask for a reset 4 times, 1 minute apart".</p><p>Crux runs 250 probes on 5 versions plus today's code, <b>twice</b> each: 250 × 6 × 2 = 3,000 probe runs.</p><p>Time is simulated, so "wait an hour" takes no time at all.</p>`,
      k: `<code>planner.py</code> builds 36 planned probes (repeated requests, clock jumps) and the engine adds 214 random ones. <code>runner.py</code> runs each version in its own separate process with no network and no keys.` },
    { id: "noise", sec: "Run page", s: run_("vague", "matrix"), sel: "#lanes .lane[data-id='E']", t: "Why everything runs twice",
      b: `<p>Version E gave different answers to the <i>same</i> requests in its two runs. Code that disagrees with itself can't be compared with anything, so it's <b>quarantined</b>: kept on screen, but out of the vote.</p><p>Running twice also shows what is harmless noise. The secret token in each email and the request ID are random every time, so Crux learns to ignore exactly those two fields.</p>`,
      k: `Harmless fields become noise patterns (here <code>body.request_id</code> and <code>effects.*.token</code>). If a <i>critical</i> field changes, such as the status code or whether an email was sent, the version is unstable. A version that crashes or won't load is marked <b>broken</b>.` },
    { id: "eye", sec: "Run page", s: run_("vague", "matrix"), sel: "#lanes [data-code='A']", t: "The eye button: read the code",
      b: `<p>Every version has one. It opens that version's actual file.</p>`, act: "Press the eye on version A", do: { click: true } },
    { id: "code", sec: "Run page", s: run_("vague", "matrix", 1, { code: "A" }), sel: ".modal .card", t: "The code window",
      b: `<p>Two tabs: <b>Version A</b> is the new code, and <b>Today (main)</b> is the code as it is now. Try switching between them.</p><p>Look for <code>k = email</code>: that one line is A's silent decision to limit per email. Version B has <code>k = ip</code> there.</p><p><b>Close</b>, the <kbd>Esc</kbd> key, or a click outside closes the window in the real app.</p>`, allow: ".modal .tabs, .modal .code" },
    { id: "matrix", sec: "Run page", s: run_("vague", "matrix"), sel: "#matrix", t: "The divergence matrix",
      b: `<p>The most important picture in the app. <b>Each row is one probe. Each column is a version.</b></p><p>In a row, same colour means same behaviour. Two colours in a row means those versions did different things when given identical requests.</p><p>Where all versions agree there is no row: nothing to ask.</p>`,
      k: `Colours only have meaning inside one row: blue is "the first group in this row", not "correct". At most 40 rows are drawn, picked so every pattern of disagreement shows up.` },
    { id: "matrix-stats", sec: "Run page", s: run_("vague", "matrix"), sel: "#mstats", t: "Three counters",
      b: `<ul><li><b>204 of 250 probes diverge</b>: on 204 probes, at least two versions behaved differently.</li><li><b>Rows still split</b>: rows on screen where the remaining versions still disagree. This should fall to 0.</li><li><b>Alive</b>: versions still in the running. E is already out, so 4.</li></ul><p>204 differences doesn't mean 204 questions. They come from only 3 patterns of disagreement, and you'll answer 2 questions.</p>` },
    { id: "today", sec: "Run page", s: run_("vague", "matrix"), sel: ".mgrid .ch.today", t: "The TODAY column",
      b: `<p>What the current code does with the same probe. If its colour matches a version's, that version keeps today's behaviour there. Grey means today's code does something none of the versions do.</p><p>Row names such as <code>POST /auth/reset · 4</code> mean "the versions first differ at the 4th request".</p>` },
    { id: "cancel", sec: "Run page", s: run_("vague", "question"), sel: "#cancel", t: "Cancel run",
      b: `<p>Stops the run for good. Nothing is produced, and a cancelled run can't be resumed. It's here the whole time Crux is working or waiting for you.</p><p>If you leave a run waiting on a question, cancel it: the server counts it as active, and new deployments wait for active runs.</p>` },

    /* ---- questions */
    { id: "question", sec: "Answering", s: run_("vague", "question"), sel: "#side .qcard", t: "A question card",
      b: `<p>Crux found a real disagreement and needs a human. It isn't asking an abstract "per IP or per email?". It shows a situation and asks <b>what should happen here</b>.</p><p>The rows this question would settle are outlined in amber in the matrix.</p>`,
      k: `Of the 3 patterns, Crux asks the one expected to leave the fewest versions. This one splits A,D / B / C: (2² + 1² + 1²) ÷ 4 = 1.5 versions left on average, the "an answer leaves 1.5 on average" at the bottom. The other two patterns would leave 2.5.` },
    { id: "timeline", sec: "Answering", s: run_("vague", "question"), sel: "#side .timeline", t: "The evidence: exact requests",
      b: `<p>Read it as a story. Someone asks to reset b@x.com three times from one address. A second after the third request, a 4th arrives from a <b>different IP address</b>.</p><p>That change of IP is the clever part: it's what separates "limit per email" from "limit per IP".</p>`,
      k: `The original probe may be longer. Crux removes requests one at a time for as long as the versions still split the same way, so you read the shortest story it can find.` },
    { id: "tiles", sec: "Answering", s: run_("vague", "question"), sel: "#side .tiles", t: "The answers: real outputs",
      b: `<ol><li><b>429 Too many requests, nothing sent</b>: A and D block it.</li><li><b>200 OK, email sent</b>: B lets it through, because the IP is new. Marked "same as today".</li><li><b>200 OK, nothing sent</b>: C says "sent" but quietly drops it.</li></ol><p>The dashed <b>Today</b> line above shows what the current code does. None of this text is written by AI: it's what the code returned.</p>` },
    { id: "either-none", sec: "Answering", s: run_("vague", "question"), sel: "#side .qactions", t: "Two other answers",
      b: `<ul><li><b>Either is fine</b> (<kbd>0</kbd>): you don't mind. Crux keeps the versions that match today's behaviour, or the biggest group if none do, and logs it as a default, not as your decision.</li><li><b>None of these</b> (<kbd>N</kbd>): every version is wrong. A box opens for you to say what should happen, and a second button, <b>Send: none match</b>, sends it. The run then stops instead of shipping something you didn't want.</li></ul>` },
    { id: "answer-1", sec: "Answering", s: run_("vague", "question"), sel: "#side .tiles", t: "Your turn: answer question 1",
      b: `<p>We want attackers blocked, whatever IP address they use. That's option 1.</p>`, act: "Click option 1, or press the 1 key", do: pickOne,
      wrong: { 1: "Option 2 would keep only version B: limit per IP. An attacker who switches IP could keep spamming the same person. A valid answer in the real app, but this recording follows option 1.", 2: "Option 3 would keep only version C, which silently drops the request. Some teams prefer that. This recording follows option 1.", either: "\"Either is fine\" would keep version B here, because it matches today's behaviour. This recording follows option 1." } },
    { id: "eliminated", sec: "Answering", s: run_("vague", "alive", 1), sel: "#lanes", t: "One answer, two versions gone",
      b: `<p>B and C didn't do what you chose, so they're <b>ruled out</b> and fade here and in the matrix. A and D are left.</p><p>Your answer is already written in the <b>Decision log</b> on the right, with the label DECIDED.</p>` },
    { id: "answer-2", sec: "Answering", s: run_("vague", "question", 2), sel: "#side .qcard", t: "Question 2: an unknown email",
      b: `<p>One request, for an email with no account. A keeps today's 404. D answers "sent" so that strangers can't find out who has an account.</p><p>Both are reasonable, which is exactly why a person should choose. We'll keep today's behaviour.</p>`, act: "Click option 1, or press 1", do: pickOne,
      wrong: { 1: "Option 2 would make D the winner: more private, but a change from today. This recording follows option 1.", either: "\"Either is fine\" picks the version matching today, which is A here as well, but logs it as DEFAULTED. This recording follows option 1." } },
    { id: "confirm", sec: "Answering", s: run_("vague", "cluster"), sel: "#side .qcard", t: "\"Nobody decided this\"",
      b: `<p>Only A is left, but Crux isn't done. It compares A with today's code and finds a change you were never asked about: after 3 tries, an <b>unknown</b> email now gets 429 instead of 404.</p><p>The original versions disagreed on this case, and no answer covered it. So Crux won't let it through silently. This is the <b>convergence rule</b>.</p>`,
      k: `<b>After</b> is what the final version does. The list below it shows what every version did here. "19 probes hit this" is how many probes ran into the same kind of change.` },
    { id: "confirm-yes", sec: "Answering", s: run_("vague", "cluster"), sel: "#side .qactions", t: "Keep it, or reject it",
      b: `<ul><li><b>Keep it</b> (<kbd>Y</kbd>): the change is intended. It's logged as CONFIRMED and becomes a test.</li><li><b>Reject</b> (<kbd>N</kbd>): asks what should happen instead, and <b>Send: reject</b> sends it. The run stops, because the only version left does something you don't want.</li></ul><p>Limiting unknown emails too is fine with us.</p>`, act: "Click Keep it, or press Y",
      do: { on: "confirm", want: (b) => b.accept, keys: /^y$/i, allow: "#side [data-accept='1']" } },
    { id: "testing", sec: "Answering", s: run_("vague", "stage", 7), sel: "#side .card", t: "Answers become tests",
      b: `<p>Crux writes one automatic test per decision: 2 answers + 1 confirmation = 3 tests. Then it runs them on <b>every</b> version and on today's code. On the real page this takes a moment or two.</p><p>If someone breaks one of these decisions a year from now, its test fails.</p>` },
    { id: "converged", sec: "Answering", s: run_("vague", "stage", 8), sel: "#side .card", t: "Converged on version A",
      b: `<p><b>Converged</b> means one behaviour is left and every change the versions disagreed on has been decided by a person.</p>`, act: "Press Open report", do: { hash: /^#\/report\//, allow: "#side .go" } },

    /* ---- report */
    { id: "report", sec: "Report page", s: report_("vague"), sel: ".rhead > div:first-child", t: "The report",
      b: `<p>Everything a reviewer needs. The small line at the top repeats the service and the mode, so a stand-in run can't be mistaken for a live one.</p>` },
    { id: "report-actions", sec: "Report page", s: report_("vague"), sel: ".rhead .ractions", t: "Three ways to take it away",
      b: `<ul><li><b>Download PR bundle</b>: a zip with the new <code>app.py</code>, <code>patch.diff</code>, the tests, the pull request text (<code>PR.md</code>) and <code>decision_log.json</code>.</li><li><b>Open GitHub PR</b>: makes a branch, commits the code and tests, and opens a pull request. Greyed out unless the server has a GitHub token. Afterwards it becomes <b>View PR</b>.</li><li><b>Copy PR body</b>: copies the description text, to paste anywhere.</li></ul>`,
      k: `Opening a real GitHub PR is built but hasn't been tried with a real token. The bundle is the tested route.` },
    { id: "report-stats", sec: "Report page", s: report_("vague"), sel: ".stats4", t: "The run in four numbers",
      b: `<p>2 questions, 1 confirmation, 250 probes on each version, 3 tests. In plain words: three clicks from a person settled every disagreement the probes found.</p>` },
    { id: "report-log", sec: "Report page", s: report_("vague"), sel: ".rgrid .stack:first-child .card:nth-child(1)", t: "Decision log",
      b: `<p>Who decided what. The labels that can appear in a finished run:</p><ul><li><b>DECIDED</b>: you picked an outcome.</li><li><b>DEFAULTED</b>: you said either is fine.</li><li><b>CONFIRMED</b>: you approved a change nobody had asked about.</li><li><b>ELIMINATED BUG</b>: live mode only; the AI found that a version contradicts the ticket.</li></ul>` },
    { id: "report-diff", sec: "Report page", s: report_("vague"), sel: ".rgrid .stack:first-child .card:nth-child(2)", t: "Behaviour diff vs today's code",
      b: `<p>A normal diff shows which <i>lines</i> changed. This shows which <i>behaviour</i> changed: for example, status 200 → 429, and the email going from sent to not sent.</p><p>Each change has a label saying how it was approved, and how many probes ran into it.</p>` },
    { id: "report-review", sec: "Report page", s: report_("vague"), sel: ".rgrid .stack:first-child .card:nth-child(3)", t: "The Review list",
      b: `<p>Changes that <b>every</b> version made and that you were never asked about. Here it says "None". Remember this box: it matters on the precise ticket in a moment.</p>` },
    { id: "report-tests", sec: "Report page", s: report_("vague"), sel: ".rgrid .stack:last-child .card:nth-child(1)", t: "Do the tests prove anything?",
      b: () => `<p>A test that passes on everything is useless. So Crux runs the 3 tests on every version: A passes all 3, while B, C, D and MAIN (today's code) each fail at least one.</p><p>E is the random one. In this recording: ${testsLine("E")}. In another run it can score differently, even 3 out of 3, because its limit is picked by chance. Don't promise anyone a fixed result for E.</p>` },
    { id: "report-code", sec: "Report page", s: report_("vague"), sel: ".rgrid .stack:last-child .card:nth-child(2)", t: "Patch, Tests file, PR body",
      b: `<p>Three tabs you can click now:</p><ul><li><b>Patch</b>: the code change. Green lines are added, red ones removed.</li><li><b>Tests file</b>: the generated tests. They run on their own, without Crux.</li><li><b>PR body</b>: the description a reviewer reads on GitHub.</li></ul>`, allow: "[data-tab], #rcode" },

    /* ---- precise ticket */
    { id: "precise", sec: "Other endings", s: home_("precise"), sel: ".composer", t: "Now the precise ticket",
      b: `<p>Same service, but this ticket gives the limit, the window, the error code, and what happens to unknown emails.</p><p>If Crux only asks when it must, it should ask nothing here.</p>` },
    { id: "zero", sec: "Other endings", s: run_("precise", "stage", 5), sel: "#matrix", t: "0 open decisions",
      b: `<p>Three versions, 250 probes, no difference in behaviour that counts. No matrix rows and no questions: it went straight to the end.</p>`,
      k: `The ticket's numbers also shape the probes. Because it says 3 requests per hour, the planner tries 2, 3 and 4 requests, and waits of 3,599 and 3,601 seconds. Differences in message wording only are ignored.` },
    { id: "agreement", sec: "Other endings", s: report_("precise"), sel: ".rgrid .stack:first-child .card:nth-child(3)", t: "Agreement is not proof",
      b: `<p>Look at <b>404 → 429</b>. The ticket says unknown emails <i>keep</i> getting 404, yet all three versions start blocking them. They made the same mistake.</p><p>Crux can't notice a mistake every version shares. What it can do is list every unanimous change here, labelled CONSENSUS, so a reviewer sees it.</p><p>This is Crux's main honest limit. Know it well.</p>` },
    { id: "regenerate", sec: "Other endings", s: run_("none", "stage", 4), sel: "#side .card", t: "When you say \"None of these\"",
      b: `<p>In this recording the author wanted a limit of 5, and no version did that. Crux doesn't pick the closest one. It stops in the red state <b>Regenerate</b> and shows the note the author typed.</p><ul><li><b>Regenerate versions</b>: in live mode, starts a new run where the AI gets your answers and note as rules. Greyed out in stand-in mode, because hand-written versions are fixed.</li><li><b>New run</b>: back to the start.</li></ul>`,
      k: `Two other endings look similar. <b>Failed</b> shows the error, with a Try again button. <b>Cancelled</b> means someone pressed Cancel.` },

    /* ---- other pages */
    { id: "runs", sec: "Other pages", s: { v: "runs" }, sel: "#rl", t: "Runs & replays: past runs",
      b: `<p>The last 30 runs, newest first: time, ticket, service and mode, and status. Click one to open it.</p><p>Green is converged, red is regenerate or failed, amber is waiting for an answer. <b>Interrupted</b> means the server restarted in the middle.</p>`,
      k: `Live sessions are kept in memory. After a server restart an old run can only be watched as a recording, and its report and bundle no longer open. Download the bundle if you need to keep it.` },
    { id: "replays", sec: "Other pages", s: { v: "runs" }, sel: "#rp", t: "Replays",
      b: `<p>Any converged run can be played back like a video. The real app also has one built-in recording, which the home page offers as <b>Watch a recorded run</b>. It's the backup if something fails during a demo.</p><p>During a replay, a striped amber bar always says it isn't live, with <b>Pause</b>/<b>Play</b>, a speed button (1×, 2×, 4×) and <b>Exit</b>. You can watch, but not answer.</p>` },
    { id: "how", sec: "Other pages", s: { v: "how" }, sel: ".how", t: "How it works",
      b: `<p>Six short cards for a visitor with one minute. There's nothing to press. You now know more than this page says.</p>` },
    { id: "done", sec: "Other pages", s: home_("vague"), t: "You've seen every page",
      b: `<p>Next, do it for real. Open the actual app, run the vague password-reset ticket, and answer <kbd>1</kbd>, <kbd>1</kbd>, <kbd>Y</kbd>.</p><p>Then continue the guide to learn what each button does in detail and how the engine works.</p>
          <p class="coach-links"><a class="btn small" href="/" target="_blank" rel="noopener">Open the real app</a> <a class="btn small primary" href="/demo-mode/screens">Continue the guide</a></p>` },
  ];

  /* ---------------------------------------------------------------- showing a state */
  let cur = -1, shown = null, token = 0, lastRect = "";
  const root = $("#coach-root");

  function eventsUpTo(sc) {
    const evs = TOUR.rec.runs[sc.r].events;
    let seen = 0;
    const i = evs.findIndex((e) => e.type === sc.type && ++seen === sc.nth);
    if (i < 0) throw new Error(`recording "${sc.r}" has no ${sc.type} #${sc.nth}`);
    return i + 1;
  }
  async function show(sc, force) {
    if (!force && JSON.stringify(sc) === JSON.stringify(shown)) return;
    const prev = shown;
    shown = sc;
    $("#toast").innerHTML = "";
    $("#modal").innerHTML = "";
    document.body.classList.toggle("run-mode", sc.v === "run" || sc.v === "report");
    $$(".navpill a").forEach((a) => a.classList.toggle("on", a.dataset.nav === sc.v));
    if (sc.v === "home") { S.run = null; home.task = "reset"; home.preset = sc.preset; viewHome(); }
    else if (sc.v === "runs") { S.run = null; await viewRuns(); }
    else if (sc.v === "how") { S.run = null; viewHow(); }
    else if (sc.v === "report") { S.run = null; await openReport(TOUR.rec.runs[sc.r].state.id); }
    else {
      const rec = TOUR.rec.runs[sc.r], n = eventsUpTo(sc);
      let from = prev && prev.v === "run" && prev.r === sc.r && S.run ? eventsUpTo(prev) : Infinity;
      if (force || from > n) {                                    // going back, or a different run: rebuild from the start
        const { id, task, task_title, ticket, mode } = rec.state;
        S.run = newRun({ id, task, task_title, ticket, mode });
        S.matrixBuilt = false;
        buildRunShell(S.run);
        from = 0;
      }
      rec.events.slice(from, n).forEach((ev) => apply(S.run, ev));
      renderRun(S.run);
      if (sc.code) await showCode(rec.state.id, sc.code);
    }
  }

  /* ---------------------------------------------------------------- the coach */
  const step = () => STEPS[cur];
  const find = (st) => [st.sel, st.alt].map((s) => s && $(s)).find((el) => el && el.getClientRects().length) || null;
  const txt = (x) => (typeof x === "function" ? x() : x);

  async function go(i, how = "push", force = false) {
    if (i < 0 || i >= STEPS.length) return;
    const my = ++token, st = STEPS[i];
    cur = i;
    const url = `/demo-mode/tour/${st.id}`;
    if (how === "push" && location.pathname !== url) history.pushState(null, "", url);
    else if (how !== "none") history.replaceState(null, "", url);
    await show(st.s, force);
    if (my !== token) return;
    try { localStorage.setItem("crux-tour-step", st.id); if (i === STEPS.length - 1) localStorage.setItem("crux-read-tour", "1"); } catch { /* private mode */ }
    draw();
    const el = find(st);
    if (el) {
      const r = el.getBoundingClientRect(), room = innerHeight - 130;
      const sheet = innerWidth < 760 ? innerHeight * 0.46 : 0;
      if (st.s.code) { /* the code window is fixed */ }
      else if (getComputedStyle(el.closest(".top") || el).position === "sticky" && el.closest(".top")) scrollTo({ top: 0 });
      else scrollTo({ top: Math.max(0, scrollY + r.top - 130 - Math.max(0, (room - sheet - r.height) / 2)) });
    } else scrollTo({ top: 0 });
    place(true);
  }
  function draw(feedback = "") {
    const st = step(), last = cur === STEPS.length - 1;
    const secs_ = [...new Set(STEPS.map((x) => x.sec))];
    root.innerHTML = `<div class="spot" aria-hidden="true"></div>
      <section class="coach" role="dialog" aria-label="Guided tour">
        <div class="coach-top"><span class="eyebrow">${esc(st.sec)} · ${cur + 1} of ${STEPS.length}</span>
          <button class="coach-x" data-c="list" aria-expanded="false">All steps</button></div>
        <div class="coach-prog"><i style="width:${(100 * (cur + 1)) / STEPS.length}%"></i></div>
        <nav class="coach-list" hidden>${secs_.map((s) => `<div class="eyebrow">${esc(s)}</div>${STEPS.map((x, i) => x.sec === s ? `<button data-go="${i}" class="${i === cur ? "on" : ""}">${i + 1}. ${esc(x.t)}</button>` : "").join("")}`).join("")}</nav>
        <div class="coach-body" aria-live="polite"><h2>${esc(st.t)}</h2>${txt(st.b)}
          ${st.k ? `<div class="behind"><span>Behind the scenes</span>${txt(st.k)}</div>` : ""}
          ${feedback ? `<div class="feedback">${esc(feedback)}</div>` : ""}
          ${st.act ? `<div class="yourturn">Your turn: ${esc(st.act)}</div>` : ""}</div>
        <div class="coach-foot"><a href="/demo-mode">Exit tour</a><span></span>
          <button class="btn small" data-c="back" ${cur ? "" : "disabled"}>Back</button>
          ${last ? "" : `<button class="btn small ${st.act ? "" : "primary"}" data-c="next">${st.act ? "Do it for me" : "Next"}</button>`}</div>
      </section>`;
    $("[data-c=back]", root).onclick = () => go(cur - 1);
    const nx = $("[data-c=next]", root);
    if (nx) { nx.onclick = () => go(cur + 1); nx.focus({ preventScroll: true }); }
    $("[data-c=list]", root).onclick = (e) => {
      const l = $(".coach-list", root), b = $(".coach-body", root);
      l.hidden = !l.hidden; b.hidden = !l.hidden;
      e.target.textContent = l.hidden ? "All steps" : "Close list";
      e.target.setAttribute("aria-expanded", String(!l.hidden));
      place(true);
    };
    $$("[data-go]", root).forEach((b) => b.onclick = () => go(Number(b.dataset.go)));
    lastRect = "";
  }
  /* put the highlight on the target, and the panel where it covers the target least */
  function place(force) {
    if (cur < 0) return;
    const spot = $(".spot", root), coach = $(".coach", root), el = find(step());
    if (!spot || !coach) return;
    const r = el ? el.getBoundingClientRect() : null;
    const key = r ? [r.left, r.top, r.width, r.height, innerWidth, innerHeight, coach.offsetHeight].map(Math.round).join() : `none${innerWidth}x${innerHeight}`;
    if (!force && key === lastRect) return;
    lastRect = key;
    const W = innerWidth, H = innerHeight, pad = 8, gap = 18;
    if (r) Object.assign(spot.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + 2 * pad}px`, height: `${r.height + 2 * pad}px` });
    spot.classList.toggle("off", !r);
    if (W < 760) { coach.style.left = coach.style.top = ""; return; }      // phones: a sheet at the bottom (CSS)
    const w = coach.offsetWidth, h = coach.offsetHeight, cx = (v) => Math.min(Math.max(v, 16), W - w - 16), cy = (v) => Math.min(Math.max(v, 16), H - h - 16);
    if (!r) { coach.style.left = `${(W - w) / 2}px`; coach.style.top = `${cy((H - h) / 2)}px`; return; }
    const spots = [[r.right + pad + gap, r.top], [r.left - pad - gap - w, r.top], [r.left, r.bottom + pad + gap], [r.left, r.top - pad - gap - h], [W - w - 16, H - h - 16], [16, H - h - 16]]
      .map(([x, y]) => [cx(x), cy(y)]);
    const overlap = ([x, y]) => Math.max(0, Math.min(x + w, r.right + pad) - Math.max(x, r.left - pad)) * Math.max(0, Math.min(y + h, r.bottom + pad) - Math.max(y, r.top - pad));
    const best = spots.reduce((a, b) => (overlap(b) < overlap(a) ? b : a));
    coach.style.left = `${best[0]}px`;
    coach.style.top = `${best[1]}px`;
  }

  /* ---------------------------------------------------------------- what the visitor may touch */
  TOUR.onAction = (name, body) => {
    const st = step();
    if (!st.do || st.do.on !== name) return;
    if (st.do.want(body)) return go(cur + 1);
    const why = (st.wrong && st.wrong[body.choice]) || "This recording follows a different answer.";
    renderRun(S.run);
    draw(why);
    place(true);
  };
  function allowed(target) {
    if (root.contains(target)) return true;
    const st = step(), sel = (st.do && st.do.allow) || st.allow || (st.do ? st.sel : null);
    return !!sel && !!target.closest(sel);
  }
  for (const type of ["click", "mousedown", "pointerdown"]) {
    document.addEventListener(type, (e) => {
      if (cur < 0 || !(e.target instanceof Element) || allowed(e.target)) return;
      e.preventDefault(); e.stopPropagation();
    }, true);
  }
  document.addEventListener("click", (e) => {
    if (cur >= 0 && step().do && step().do.click && e.target.closest(step().sel)) { e.preventDefault(); e.stopPropagation(); go(cur + 1); }
  }, true);
  window.addEventListener("keydown", (e) => {
    if (cur < 0 || e.metaKey || e.ctrlKey || e.altKey) return;
    const st = step();
    if (e.key === "ArrowRight") { e.preventDefault(); e.stopPropagation(); return go(cur + 1); }
    if (e.key === "ArrowLeft") { e.preventDefault(); e.stopPropagation(); return go(cur - 1); }
    if (["Tab", "Enter", " ", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", "Shift"].includes(e.key)
      && !["TEXTAREA", "INPUT"].includes(document.activeElement?.tagName)) return;
    if (e.key === "Tab") return;
    if (st.do && st.do.keys && st.do.keys.test(e.key)) {
      if (/^n$/i.test(e.key)) { e.stopPropagation(); draw("\"None of these\" would stop the run. You'll see that ending later in the tour. This recording follows option 1."); place(true); }
      return;
    }
    e.preventDefault(); e.stopPropagation();
  }, true);
  window.removeEventListener("hashchange", route);                // the tour decides what is on screen, not the # address
  window.addEventListener("hashchange", () => {
    const st = step();
    if (st && st.do && st.do.hash && st.do.hash.test(location.hash)) go(cur + 1, "replace");
  });
  const fromPath = () => STEPS.findIndex((s) => location.pathname === `/demo-mode/tour/${s.id}`);
  window.addEventListener("popstate", () => { const i = fromPath(); if (i >= 0 && i !== cur) go(i, "none"); });
  window.addEventListener("resize", () => place(true));
  window.addEventListener("scroll", () => place(true), { passive: true });
  setInterval(place, 250);                                        // content that arrives late moves the target

  /* ---------------------------------------------------------------- start once app.js has booted */
  (function wait(n) {
    if (S.config && TOUR.rec) {
      $("#tourbar").innerHTML = `<div class="replaybar">● Guided tour · replay recorded ${esc(TOUR.rec.recorded)} · stand-in versions · not a live run</div>`;
      return go(Math.max(0, fromPath()), "replace", true);
    }
    if (n) setTimeout(() => wait(n - 1), 100);
  })(150);
})();
