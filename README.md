# Crux: asks only what the code can't decide

Team Laktron · AGENTIC X 2.0

Crux takes a ticket, gets several independent versions of the change, runs hundreds of request sequences
against every version and against today's code, and asks the author **only** where the versions really
behave differently. Each answer rules versions out and becomes a test. The result is a PR bundle with the patch,
a Decision Log, a behaviour diff against `main`, and tests that pass on the survivor and fail on the versions ruled out.

## 1. Setup and run (about 2 minutes)

```bash
cd crux-app
python3 -m pip install -r requirements.txt          # Python 3.11+; add --break-system-packages on Debian-style systems
./run.sh                                            # = python3 -m uvicorn server.app:app --port 8000
# open http://127.0.0.1:8000
```

Optional environment variables:

| Variable | Effect |
|---|---|
| `GROQ_API_KEY` | Turns on **LIVE** mode: versions are written by Groq models, and you can type any ticket |
| `CRUX_MODELS` | Models to alternate between (default `openai/gpt-oss-120b,qwen/qwen3.6-27b`) |
| `GITHUB_TOKEN`, `GITHUB_REPO=owner/name`, `GITHUB_BASE=main`, `GITHUB_APP_PATH=app.py` | Turns on **Open GitHub PR** |
| `CRUX_RUNS_DIR` | Where runs are stored (default `./runs`) |
| `CRUX_MAX_ACTIVE` | Maximum concurrent runs (default 2) |

**Run with one worker only** (`--workers 1`). Live sessions are held in memory. After a restart, past runs can
still be replayed but can't be continued.

## 2. Modes: what's real, and how each is labelled

| Mode | Versions come from | What runs live | Where it's labelled |
|---|---|---|---|
| **LIVE** | Groq models, seeded from an AI-written list of open decisions | Everything | Green "Live" pill |
| **STAND-IN** (no key) | Hand-written versions in `demo/tasks/*/standins/` | Probe planning, the sandboxed runs, noise calibration, questions, convergence rule, behaviour diff, test generation, and running the tests on every version | "Stand-in versions · engine live" on every run screen and in the PR body |
| **REPLAY** | A recorded event stream (`demo/replays/` or any past run) | Nothing; events are played back | Striped amber banner on every frame: "Replay … not a live run" |

Stand-in mode only accepts each service's two bundled tickets, because the stand-ins were written for them. Typing
a custom ticket without a key is refused, with an explanation; Crux never pretends to generate. In LIVE mode the
AI does three jobs: it proposes the open decisions (only those that produce a real behaviour difference get
asked), it writes the versions, and it triages groups that clearly contradict the ticket as bugs. Statuses,
outputs, groupings, labels and tests always come from running code, never from AI-written text.

## 3. Sample inputs

Pick a service and a preset on the home page:

| Service | Vague ticket (expect questions) | Precise ticket (expect 0 questions) |
|---|---|---|
| Password reset `POST /auth/reset` | "Add rate limiting to password reset so attackers can't spam reset emails." | "Rate-limit POST /auth/reset: at most 3 requests per email address per rolling hour…" |
| Notes list `GET /notes` | "Add pagination to GET /notes." | Full pagination spec (page/size, clamp 50, 422s) |
| Sign-up and login | "Make usernames case-insensitive." | Full casefold spec |

**Signature demo (password reset, vague):**
1. Question 1: 4 requests for b@x.com over 11 minutes: block (A, D), send (B), or silently drop (C)?
2. Question 2: one request for an unknown email: keep 404 (A) or answer 200 (D)?
3. Confirmation nobody asked for: unknown emails also get rate-limited (404 → 429).
4. 3 tests: pass 3/3 on A; B, C, D and `main` each fail at least 1. E was quarantined for being random, so its score varies from run to run.

**Precise ticket:** 0 questions. Note that the report's **Review** list still shows "unknown email 404 → 429":
all three stand-ins made that change even though the ticket says unknown emails keep 404. Crux doesn't ask
about changes every version agrees on; it lists them for review, because agreement is not proof.

## 4. Verification actually run (7 Dec 2026, this workspace, 2 CPU cores)

| Check | Command | Result |
|---|---|---|
| Regression suite (13 tests) | `python3 -m pytest -q tests/test_crux.py` | 13 passed (8 Dec, ~40 s on a Mac) |
| Full HTTP journey, 3 services | `python3 tests/drive.py reset vague` (also `usernames`, `pagination`) | All converged to the reference intent: reset 2 questions + 1 confirmation; usernames 1 question; pagination 1 question + 3 confirmations (re-measured 8 Dec) |
| Precise tickets | regression suite | 0 questions on all three services |
| Intent matches no version | regression suite (`refs/limit5`) | REGENERATE, not a silent pick |
| "Either is fine" | regression suite + HTTP | DEFAULTED, keeps today's behaviour |
| Hanging or syntax-error version | regression suite | Quarantined as BROKEN, run continues |
| Live mode | Mock Groq server (`tests/mock_groq.py`) via `CRUX_LLM_URL` | Decisions listed, seeded versions, broken output repaired by the retry, triage called, questions asked |
| Rejected key | Mock with wrong key | Run fails with "Groq rejected the API key (401)", no hang |
| Malformed or unsupported input | HTTP | 400 or 422 with a readable reason (unknown service, short ticket, custom ticket without key, live without key, bad choice, stale question id) |
| Concurrency limit / cancel | HTTP | 3rd concurrent run gets 429; a cancelled run stays cancelled and refuses answers |
| Exported bundle | unzip + `pytest tests/` | Tests run standalone and pass on the bundled `app.py` |
| UI | Playwright + Chrome, 1440×900 and 390×844 | Whole journey by keyboard (1 / 1 / Y), report, replay, mobile; 0 console errors; no horizontal overflow |

**Not verified here:** real Groq calls (no key in this workspace), and the GitHub PR endpoint (no token).
Both are implemented. Run them once with real credentials before the event.

## 5. Reset

```bash
pkill -f "uvicorn server.app"     # stop the server
rm -rf runs/                      # forget all runs (bundled replays in demo/replays/ stay)
./run.sh
```

To refresh the bundled replay from a fresh run (server running):

```bash
RID=$(python3 tests/drive.py reset vague | tail -1)
python3 -c "import json,sys;r=sys.argv[1];m=json.load(open(f'runs/{r}/run.json'));json.dump({'title':m['task_title'],'task':m['task'],'ticket':m['ticket'],'mode':m['mode'],'recorded':m['created'],'events':[json.loads(l) for l in open(f'runs/{r}/events.jsonl')]},open('demo/replays/reset-vague.json','w'))" $RID
```

## 6. Deployment

Live at **https://crux.lakki.space** (password-protected). Every push to `main` is built, tested inside the new
image, and deployed by a self-hosted runner with health checks and automatic rollback. See `deploy/DEPLOY.md`.

General notes:

- Single process, no database: `uvicorn server.app:app --host 0.0.0.0 --port 8000 --workers 1`.
  Fonts are self-hosted, and the server makes no outbound calls except Groq and GitHub when they're configured,
  so **stand-in mode and replay work fully offline** at the venue.
- Keep `GROQ_API_KEY` and `GITHUB_TOKEN` in the environment only. They are never passed to the version sandboxes,
  which run with a scrubbed environment.
- Put it behind a reverse proxy with response buffering off for `/api/runs/*/events` (Server-Sent Events).

## 7. Security (best effort, not a hardened sandbox)

Each version runs in `python -I` subprocesses with:
- a scrubbed environment (no keys);
- CPU, memory and file-size rlimits, and a timeout;
- outbound sockets disabled before the candidate code loads;
- a fresh module for every probe.

A malicious version could still escape. Docker, gVisor or similar is the next step before running untrusted
code outside a demo.

## 8. Known limitations

- Single-file Python HTTP services that follow the `create_app(clock, effects)` contract; the 3 bundled services only.
- Probes are not proof. A behaviour hit by 1 in 100 random probes is missed about 8% of the time at 250 probes.
- If every version makes the same wrong assumption, Crux can't see it; such changes appear in the Review list.
- Regeneration needs live mode, and it is a single new round with your answers as constraints.
- The H1/H2 experiment with real AI-written versions (`experiment/`) still needs to be run with your key.

## 9. Files

```
crux/engine.py     divergence engine (calibration, splits, question choice, witness shrinking, behaviour diff)
crux/runner.py     sandboxed probe runner (in-process ASGI, network off)
crux/planner.py    probe planner: ticket numbers -> edge values, time windows -> clock jumps, stateful bursts
crux/session.py    interactive state machine: ask / either / none / confirm / tests
crux/report.py     self-contained test emission, test runs on every version, PR body, bundle
crux/llm.py        Groq: decision listing, seeded generation (+1 repair retry), bug triage
server/app.py      FastAPI API + SSE + static UI
web/               UI (Anton, Space Grotesk, Inter only; self-hosted)
demo/tasks/        3 services: base, tickets, probe specs, stand-ins, reference intents
demo/replays/      recorded run used by REPLAY
web/demo/          demo mode: the guide at /demo-mode and the guided tour at /demo-mode/tour (real UI, recorded run)
tests/             regression suite, HTTP driver (simulated author), mock Groq, demo-mode checks and recorder
experiment/        H1/H2 experiment kit (unchanged from Phase 2B)
```
