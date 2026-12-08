"""Interactive Crux session: the state machine the API drives.

States: planning -> probing -> asking <-> (answer) -> confirming <-> (confirm) -> testing -> converged
        any state -> regenerate | failed

Every state change is published through `emit(type, data)` so the UI (and the replay recorder) see
exactly what the engine computed. Nothing in here knows the author's intent: answers come only from
`answer()` / `confirm()` calls.
"""
import json, os, threading, time, traceback, uuid
from collections import Counter, defaultdict

from crux.engine import Crux
from crux.planner import plan
from crux import report

MAX_MATRIX_ROWS = 40


def describe_witness(witness):
    """Deterministic one-line label for a question card (no LLM involved)."""
    n = len(witness)
    eps = Counter(f'{s["method"]} {s["path"]}' for s in witness)
    span = sum(s.get("dt", 0) for s in witness[1:])
    fields = defaultdict(list)
    for s in witness:
        for part in ("json", "params"):
            for k, v in (s.get(part) or {}).items():
                if v not in fields[k]:
                    fields[k].append(v)
    bits = [f"{n} request{'s' if n > 1 else ''}"]
    if len(eps) == 1:
        bits.append(f"to {next(iter(eps))}")
    fv = [f"{k} {', '.join(str(x) for x in v[:2])}" for k, v in list(fields.items())[:2]]
    if fv:
        bits.append("with " + "; ".join(fv))
    if span >= 1 and n > 1:
        bits.append(f"over {fmt_seconds(span)}")
    return " ".join(bits)


def fmt_seconds(s):
    s = int(s)
    if s < 60:
        return f"{s} s"
    if s < 3600:
        return f"{round(s / 60)} min" if s % 60 else f"{s // 60} min"
    h, m = divmod(s, 3600)
    return f"{h} h {round(m / 60)} min" if m else f"{h} h"


class RunSession:
    def __init__(self, run_dir, base_dir, cands, spec, ticket, emit, cand_meta=None, triage=None):
        self.run_dir, self.base_dir, self.cands = run_dir, base_dir, dict(cands)
        self.spec, self.ticket, self.emit = spec, ticket, emit
        self.cand_meta = cand_meta or {}
        self.triage = triage
        self.lock = threading.Lock()
        self.busy = False
        self.status = "planning"
        self.question = None
        self.decisions = []
        self.clusters = []
        self.pending = []
        self.alive, self.initial = [], []
        self.engine = None
        self.probes = []
        self.result = None
        self.constraints = []
        self.error = None

    # ------------------------------------------------------------------ helpers
    def _set(self, status, **extra):
        self.status = status
        self.emit("stage", {"status": status, **extra})

    def _work(self, fn, *a):
        def wrapped():
            try:
                fn(*a)
            except Exception as e:                       # never leave a run stuck in a busy state
                self.error = f"{type(e).__name__}: {e}"
                traceback.print_exc()
                self._set("failed", error=self.error)
            finally:
                self.busy = False
        self.busy = True
        threading.Thread(target=wrapped, daemon=True).start()

    # ------------------------------------------------------------------ start
    def start(self, background=True):
        if background:
            self._work(self._start)
        else:
            self._start()

    def _start(self):
        self._set("planning")
        spec2, summary = plan(self.spec, self.ticket)
        self.emit("plan", summary)
        self.engine = Crux(self.base_dir, self.cands, spec2, timeout=120)
        self.probes = self.engine.gen_probes()
        self._set("probing", probes=len(self.probes), versions=len(self.cands) + 1, reruns=2)
        t0 = time.time()
        cal = self.engine.calibrate(self.probes)
        for name in self.cands:
            bad = cal["unstable_candidates"].get(name)
            state = "alive" if not bad else ("broken" if str(bad[0]).startswith("BROKEN") else "unstable")
            self.emit("candidate", {"id": name, "state": state, "reason": bad, **self.cand_meta.get(name, {})})
        self.alive = sorted(n for n in self.cands if n not in cal["unstable_candidates"])
        self.initial = list(self.alive)
        self.emit("calibration", {"noise_patterns": cal["noise_patterns"], "seconds": round(time.time() - t0, 1),
                                  "cosmetic_only_probes": self.engine.cosmetic_only(self.initial, self.probes)})
        if not self.alive:
            self.constraints.append("Every generated version was broken or unstable.")
            self._set("regenerate", reason="No usable versions: every version failed to load or was nondeterministic.")
            return
        self.emit("matrix", self._matrix())
        self._advance()

    def _matrix(self):
        e, alive = self.engine, self.initial
        e.prefetch([(e.cands[n], self.probes, 0) for n in alive] + [(e.base_dir, self.probes, 0)])
        obs = {n: e.run(e.cands[n], self.probes) for n in alive}
        base = e.run(e.base_dir, self.probes)
        by_key = defaultdict(list)
        for pi, seq in enumerate(self.probes):
            for i in range(len(seq)):
                sigs = {n: e.sig(obs[n][pi][i]) for n in alive}
                if len(set(sigs.values())) > 1:
                    order = []
                    for n in alive:
                        if sigs[n] not in order:
                            order.append(sigs[n])
                    today = e.sig(base[pi][i])
                    g = {n: order.index(sigs[n]) for n in alive}
                    key = tuple(sorted(g.items()))
                    by_key[key].append({"p": pi, "step": i, "len": i + 1,
                                        "ep": f'{seq[i]["method"]} {seq[i]["path"]}', "g": g,
                                        "today": order.index(today) if today in order else None})
                    break
        rows, keys = [], sorted(by_key, key=lambda k: -len(by_key[k]))
        while len(rows) < MAX_MATRIX_ROWS and any(by_key[k] for k in keys):
            for k in keys:
                if by_key[k] and len(rows) < MAX_MATRIX_ROWS:
                    rows.append(by_key[k].pop(0))
        rows.sort(key=lambda r: tuple(sorted(r["g"].items())))
        total = sum(1 for _ in rows) + sum(len(v) for v in by_key.values())
        return {"columns": list(self.cands), "alive": alive, "rows": rows, "divergent_probes": total,
                "probes": len(self.probes), "partitions": len(keys)}

    # ------------------------------------------------------------------ questions
    def _advance(self):
        while True:
            q, found = self.engine.next_question(self.alive, self.probes)
            if q is None:
                self._converge()
                return
            q = {**q, "id": uuid.uuid4().hex[:8], "label": describe_witness(q["witness"]),
                 "number": 1 + sum(1 for d in self.decisions if d["kind"] in ("DECIDED", "DEFAULTED")),
                 "alive": list(self.alive), "open_splits": len(found)}
            if self.triage:
                self._set("triaging")
                verdicts = self.triage(self.ticket, q)
                flagged = [i for i, v in enumerate(verdicts or []) if v.get("bug")]
                if flagged and len(flagged) < len(q["groups"]):
                    gone = [c for i in flagged for c in q["groups"][i]["candidates"]]
                    self.alive = [n for n in self.alive if n not in gone]
                    d = {"id": q["id"], "kind": "ELIMINATED_BUG", "label": q["label"], "witness": q["witness"],
                         "today": q["today"], "groups": q["groups"], "chosen": None, "eliminated": gone,
                         "reasons": {", ".join(q["groups"][i]["candidates"]): verdicts[i].get("reason", "") for i in flagged}}
                    self.decisions.append(d)
                    self.emit("triage", d)
                    self.emit("alive", {"alive": self.alive, "eliminated": gone, "why": "likely bug"})
                    continue
                if flagged and len(flagged) == len(q["groups"]):
                    self.constraints.append("Every outcome group contradicted the ticket (likely bugs).")
                    self._set("regenerate", reason="Every remaining version looks buggy against the ticket.")
                    return
            self.question = q
            self._set("asking", question=q["id"])
            self.emit("question", q)
            return

    def answer(self, qid, choice, note=""):
        with self.lock:
            if self.busy:
                raise ValueError("busy")
            if self.status != "asking" or not self.question or self.question["id"] != qid:
                raise LookupError("no such open question")
            q = self.question
            if choice == "none":
                self.decisions.append({**self._dq(q), "kind": "REGENERATE", "chosen": None, "note": note})
                self.constraints.append(f"For {q['label']}: none of the outcomes matched intent. {note}".strip())
                self.alive = []
                self.question = None
                self.emit("decision", self.decisions[-1])             # so the author's note is shown, logged and replayable
                self.emit("alive", {"alive": [], "eliminated": q["alive"], "why": "none of these"})
                self._set("regenerate", reason="The author's intent matched none of the versions.")
                return
            if choice == "either":
                idx = next((i for i, g in enumerate(q["groups"]) if g["outcome"] == q["today"]), None)
                if idx is None:
                    idx = max(range(len(q["groups"])), key=lambda i: (len(q["groups"][i]["candidates"]), -i))
                kind = "DEFAULTED"
            else:
                if not isinstance(choice, int) or not 0 <= choice < len(q["groups"]):
                    raise ValueError("choice out of range")
                idx, kind = choice, "DECIDED"
            keep = q["groups"][idx]["candidates"]
            gone = [n for n in self.alive if n not in keep]
            self.alive = list(keep)
            self.decisions.append({**self._dq(q), "kind": kind, "chosen": idx, "note": note, "eliminated": gone})
            self.question = None
            self.emit("decision", self.decisions[-1])
            self.emit("alive", {"alive": self.alive, "eliminated": gone, "why": kind})
            self._work(self._advance)

    @staticmethod
    def _dq(q):
        return {k: q[k] for k in ("id", "label", "witness", "today", "groups", "number")}

    # ------------------------------------------------------------------ convergence rule
    def _converge(self):
        self._set("diffing")
        final = self.alive[0]
        bd = self.engine.behaviour_diff(final, self.initial, self.decisions, self.probes)
        for i, c in enumerate(bd):
            c["id"] = f"c{i + 1}"
        self.clusters = bd
        self.pending = [c["id"] for c in bd if c["label"] == "UNREVIEWED"]
        self.emit("behaviour_diff", {"final": final, "equivalent": self.alive, "clusters": bd})
        self._next_cluster()

    def _next_cluster(self):
        if self.pending:
            c = next(c for c in self.clusters if c["id"] == self.pending[0])
            final = self.alive[0]
            others = {}
            for n in self.initial:
                o = self.engine.view(self.engine.run(self.engine.cands[n], [c["witness"]])[0][-1])
                others[n] = o
            self._set("confirming", cluster=c["id"])
            self.emit("cluster", {**c, "label_text": describe_witness(c["witness"]), "final": final,
                                  "today": self.engine.view(self.engine.run(self.engine.base_dir, [c["witness"]])[0][-1]),
                                  "after": others[final], "versions": others, "remaining": len(self.pending)})
            return
        self._work(self._finish)

    def confirm(self, cluster_id, accept, note=""):
        with self.lock:
            if self.busy:
                raise ValueError("busy")
            if self.status != "confirming" or not self.pending or self.pending[0] != cluster_id:
                raise LookupError("no such pending confirmation")
            c = next(c for c in self.clusters if c["id"] == cluster_id)
            self.pending.pop(0)
            final = self.alive[0]
            if accept:
                c["label"] = "CONFIRMED"
                last = self.engine.view(self.engine.run(self.engine.cands[final], [c["witness"]])[0][-1])
                self.decisions.append({"id": cluster_id, "kind": "CONFIRMED", "label": describe_witness(c["witness"]),
                                       "witness": c["witness"], "today": self.engine.view(self.engine.run(self.engine.base_dir, [c["witness"]])[0][-1]),
                                       "groups": [{"candidates": [final], "outcome": last}], "chosen": 0, "note": note})
                self.emit("decision", self.decisions[-1])
                self._next_cluster()
            else:
                c["label"] = "REJECTED"
                self.decisions.append({"id": cluster_id, "kind": "REJECTED", "label": describe_witness(c["witness"]),
                                       "witness": c["witness"], "chosen": None, "note": note, "change": c["change"]})
                self.constraints.append(f"Rejected: {describe_witness(c['witness'])} -> {c['change']}. {note}".strip())
                self.emit("decision", self.decisions[-1])
                self._set("regenerate", reason="The author rejected a behaviour change nobody had decided.")

    # ------------------------------------------------------------------ tests + report
    def _finish(self):
        self._set("testing")
        final = self.alive[0]
        tests_dir = os.path.join(self.run_dir, "tests")
        os.makedirs(tests_dir, exist_ok=True)
        tpath = os.path.join(tests_dir, "test_crux_decisions.py")
        n_cases = report.write_tests(tpath, self.decisions, sorted(self.engine.noise_patterns), self.engine.cosmetic)
        targets = {n: self.cands[n] for n in self.cands} | {"main": self.base_dir}
        results = report.run_tests_parallel(tpath, targets) if n_cases else {}
        self.emit("tests", {"cases": n_cases, "results": results, "final": final})
        self.result = {"final": final, "initial": self.initial, "decisions": self.decisions,
                       "clusters": self.clusters, "tests": {"cases": n_cases, "results": results},
                       "probes": len(self.probes), "noise_patterns": sorted(self.engine.noise_patterns)}
        self._set("converged", final=final)
