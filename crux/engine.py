"""Crux divergence engine.

Pipeline:
  probes  -> run base x2 and every candidate x2 (isolated subprocesses)
          -> noise model (paths that differ across reruns of identical code)
          -> stability check (a candidate whose STRICT paths differ across its own reruns is quarantined)
          -> first-divergence partitions over alive candidates
          -> choose the question that minimises expected surviving candidates  E = sum(n_i^2)/N
          -> shrink the witness (greedy delta-debugging, partition must be preserved)
          -> ask -> eliminate (or flag REGENERATE when no candidate matches) -> repeat
  final   -> behaviour diff vs base, clustered; every cluster labelled DECIDED / CONSENSUS / UNREVIEWED
          -> answers emitted as replayable regression tests
"""
import fnmatch, hashlib, json, os, random, re, subprocess, sys, tempfile
from collections import defaultdict

RUNNER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "runner.py")
from crux.runner import sandbox_preexec


# ---------------------------------------------------------------- observation helpers
def flatten(x, prefix=""):
    out = {}
    if isinstance(x, dict):
        for k, v in x.items():
            out.update(flatten(v, f"{prefix}.{k}" if prefix else str(k)))
    elif isinstance(x, list):
        if not x:
            out[prefix] = []
        for i, v in enumerate(x):
            out.update(flatten(v, f"{prefix}.{i}"))
    else:
        out[prefix] = x
    return out


def wild(path):  # list indices -> '*' so a mask learned on effects.0.token also covers effects.3.token
    return re.sub(r"\.\d+(?=\.|$)", ".*", path)


def matches(path, patterns):
    w = wild(path)
    return any(fnmatch.fnmatch(w, p) or fnmatch.fnmatch(path, p) for p in patterns)


# ---------------------------------------------------------------- engine
class Crux:
    def __init__(self, base_dir, candidates, spec, timeout=120):
        self.base_dir = os.path.abspath(base_dir)
        self.cands = {k: os.path.abspath(v) for k, v in candidates.items()}
        self.spec, self.timeout = spec, timeout
        self.cosmetic = spec.get("cosmetic", [])
        self.strict = spec.get("strict", ["status", "effects", "effects.*.type", "effects.*.to", "error"])
        self.noise = set()
        self.noise_patterns = set()
        self.cache = {}
        self.log = []

    # ---- execution (isolated subprocess per code version; results cached by content hash)
    def run(self, code_dir, seqs, rep=0):
        code_dir = os.path.abspath(code_dir)
        todo = [s for s in seqs if self._key(code_dir, s, rep) not in self.cache]
        if todo:
            with tempfile.TemporaryDirectory() as td:
                p, o = os.path.join(td, "p.json"), os.path.join(td, "o.json")
                json.dump(todo, open(p, "w"))
                env = {"PATH": "/usr/local/bin:/usr/bin:/bin", "LANG": "C.UTF-8", "HOME": td}
                crash = None
                try:
                    cp = subprocess.run([sys.executable, "-I", RUNNER, code_dir, p, o], timeout=self.timeout,
                                        cwd=td, capture_output=True, env=env, preexec_fn=sandbox_preexec())
                    if cp.returncode != 0 or not os.path.exists(o):
                        crash = f"crash:exit{cp.returncode}"
                except subprocess.TimeoutExpired:
                    crash = "crash:Timeout"
                if crash:                                   # the whole version failed: record it, never raise
                    for s in todo:
                        self.cache[self._key(code_dir, s, rep)] = [{"error": crash} for _ in s]
                else:
                    for s, r in zip(todo, json.load(open(o))):
                        self.cache[self._key(code_dir, s, rep)] = r
        return [self.cache[self._key(code_dir, s, rep)] for s in seqs]

    def prefetch(self, jobs):
        """Run several (code_dir, seqs, rep) jobs in parallel subprocesses; results land in the cache."""
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(max_workers=max(2, (os.cpu_count() or 2))) as ex:
            list(ex.map(lambda j: self.run(*j), jobs))

    @staticmethod
    def _key(d, s, rep):
        return (d, rep, hashlib.sha1(json.dumps(s, sort_keys=True).encode()).hexdigest())

    # ---- probes
    def gen_probes(self):
        sp, rnd = self.spec, random.Random(self.spec.get("seed", 7))
        eps = sp["endpoints"]
        weights = [e.get("weight", 1) for e in eps]

        def draw(tmpl):
            if tmpl is None:
                return None
            out = {}
            for k, v in tmpl.items():
                val = rnd.choice(v["choice"]) if isinstance(v, dict) and "choice" in v else v
                if val is not None:
                    out[k] = val
            return out

        seqs = [list(s) for s in sp.get("scenarios", [])]            # explicit / LLM-proposed scenarios first
        for _ in range(sp.get("n", 300)):
            seq = []
            for _ in range(rnd.randint(1, sp.get("max_len", 6))):
                e = rnd.choices(eps, weights)[0]
                seq.append({"dt": rnd.choice(sp.get("dt_choices", [1])), "method": e["method"], "path": e["path"],
                            "json": draw(e.get("json")), "params": draw(e.get("params")),
                            "headers": draw(e.get("headers"))})
            seqs.append(seq)
        return seqs

    # ---- signatures
    def view(self, step_obs, include_cosmetic=False):
        f = flatten(step_obs)
        return {k: v for k, v in f.items()
                if k not in self.noise and not matches(k, self.noise_patterns)
                and (include_cosmetic or not matches(k, self.cosmetic))}

    def sig(self, step_obs):
        return json.dumps(self.view(step_obs), sort_keys=True, default=str)

    # ---- noise model + stability
    def calibrate(self, probes):
        self.noise_patterns = set()
        diff_paths = defaultdict(set)                                  # code_dir -> paths differing across reruns
        self.prefetch([(d, probes, r) for d in [self.base_dir] + list(self.cands.values()) for r in (0, 1)])
        for d in [self.base_dir] + list(self.cands.values()):
            r0, r1 = self.run(d, probes, 0), self.run(d, probes, 1)
            for a, b in zip(r0, r1):
                for sa, sb in zip(a, b):
                    fa, fb = flatten(sa), flatten(sb)
                    for k in set(fa) | set(fb):
                        if fa.get(k) != fb.get(k):
                            diff_paths[d].add(k)
        unstable = {}
        for name, d in self.cands.items():                             # broken: cannot even load (contract violated)
            r0 = self.run(d, probes[:5], 0)
            if any(str(st.get("error", "")).startswith(("load:", "crash:")) for seq in r0 for st in seq):
                unstable[name] = ["BROKEN: " + next(st["error"] for seq in r0 for st in seq if "error" in st)]
        for name, d in self.cands.items():
            if name in unstable:
                continue
            bad = sorted(p for p in diff_paths[d] if matches(p, self.strict))
            if bad:
                unstable[name] = bad
        stable_dirs = [self.base_dir] + [d for n, d in self.cands.items() if n not in unstable]
        for d in stable_dirs:                                          # noise is learned ONLY from stable code
            for p in diff_paths[d]:
                if not matches(p, self.strict):
                    self.noise_patterns.add(wild(p))
        return {"noise_patterns": sorted(self.noise_patterns), "unstable_candidates": unstable}

    # ---- divergence
    def splits(self, alive, probes):
        self.prefetch([(self.cands[n], probes, 0) for n in alive])
        obs = {n: self.run(self.cands[n], probes) for n in alive}
        found = defaultdict(list)
        for pi, seq in enumerate(probes):
            for i in range(len(seq)):
                g = defaultdict(list)
                for n in alive:
                    g[self.sig(obs[n][pi][i])].append(n)
                if len(g) > 1:
                    key = tuple(sorted(tuple(sorted(v)) for v in g.values()))
                    found[key].append(seq[: i + 1])
                    break
        return found

    def partition_at_end(self, alive, seq):
        g = defaultdict(list)
        for n in alive:
            g[self.sig(self.run(self.cands[n], [seq])[0][-1])].append(n)
        return tuple(sorted(tuple(sorted(v)) for v in g.values()))

    def shrink(self, alive, seq, key):
        """Greedy delta debugging: drop earlier steps while the final-step partition is unchanged."""
        changed = True
        while changed and len(seq) > 1:
            changed = False
            variants = []
            for j in range(len(seq) - 1):
                v = [dict(s) for k, s in enumerate(seq) if k != j]
                v[0] = dict(v[0])
                variants.append(v)
            self.prefetch([(self.cands[n], variants, 0) for n in alive])   # batch-run variants in parallel
            for v in variants:
                if self.partition_at_end(alive, v) == key:
                    seq, changed = v, True
                    break
        return seq

    @staticmethod
    def expected_survivors(key):
        N = sum(len(g) for g in key)
        return sum(len(g) ** 2 for g in key) / N

    def next_question(self, alive, probes):
        found = self.splits(alive, probes)
        if not found:
            return None, found
        key = min(found, key=lambda k: (self.expected_survivors(k), -len(found[k]), min(len(s) for s in found[k])))
        witness = self.shrink(alive, min(found[key], key=len), key)
        outcomes = []
        for group in key:
            last = self.run(self.cands[group[0]], [witness])[0][-1]
            outcomes.append({"candidates": list(group), "outcome": self.view(last)})
        base_last = self.run(self.base_dir, [witness])[0][-1]
        return {"witness": witness, "groups": outcomes, "today": self.view(base_last),
                "witness_count": len(found[key]), "expected_survivors": round(self.expected_survivors(key), 2),
                "other_splits": {" | ".join("".join(g) for g in k): len(v) for k, v in found.items() if k != key}}, found

    # ---- full session
    def session(self, oracle, max_questions=10, confirm=None):
        probes = self.gen_probes()
        cal = self.calibrate(probes)
        alive = sorted(n for n in self.cands if n not in cal["unstable_candidates"])
        initial = list(alive)
        decisions, status = [], "converged"
        for _ in range(max_questions):
            q, _ = self.next_question(alive, probes)
            if q is None:
                break
            choice = oracle(q)                                         # index into q["groups"] or None
            if choice is None:
                status = "regenerate"                                  # no candidate matches the author's intent
                decisions.append({**q, "chosen": None})
                alive = []
                break
            decisions.append({**q, "chosen": choice})
            alive = q["groups"][choice]["candidates"]
        result = {"calibration": cal, "probes": len(probes), "initial_candidates": initial,
                  "cosmetic_only_probes": self.cosmetic_only(initial, probes),
                  "decisions": decisions, "status": status, "survivors": alive}
        if alive:
            result["final"] = alive[0]
            bd = self.behaviour_diff(alive[0], initial, decisions, probes)
            result["behaviour_diff"] = bd
            result["confirmations"] = []
            for c in bd:
                if c["label"] != "UNREVIEWED" or confirm is None:
                    continue
                ok = confirm(c, alive[0])                              # "the final version will do X here; today Y. OK?"
                result["confirmations"].append({"endpoint": c["endpoint"], "change": c["change"], "accepted": ok})
                c["label"] = "CONFIRMED" if ok else "REJECTED"
                if ok:                                                 # confirmed changes are frozen as tests too
                    last = self.run(self.cands[alive[0]], [c["witness"]])[0][-1]
                    decisions.append({"witness": c["witness"], "groups": [{"candidates": [alive[0]], "outcome": self.view(last)}],
                                      "chosen": 0, "kind": "confirmation"})
                else:
                    result["status"] = "regenerate"
            if result["status"] == "regenerate":
                result["survivors"] = []
        return result

    def cosmetic_only(self, names, probes):
        """Probes where candidates differ ONLY in fields the policy marks cosmetic (reported, never asked)."""
        if len(names) < 2:
            return 0
        obs = {n: self.run(self.cands[n], probes) for n in names}
        cnt = 0
        for pi, seq in enumerate(probes):
            strict_same = all(len({self.sig(obs[n][pi][i]) for n in names}) == 1 for i in range(len(seq)))
            full_same = all(len({json.dumps(self.view(obs[n][pi][i], True), sort_keys=True, default=str) for n in names}) == 1
                            for i in range(len(seq)))
            cnt += strict_same and not full_same
        return cnt

    # ---- behaviour diff vs base
    def delta(self, base_step, cand_step, req=None):
        """STRUCTURAL change key. Status transitions stay concrete (200->429 matters). Side effects keep path and
        added / removed / changed. The body counts by top-level field, so a page of 3 items and a page of 10 items
        are the same kind of change."""
        b, c = self.view(base_step), self.view(cand_step)
        items = set()
        for k in set(b) | set(c):
            if b.get(k) == c.get(k):
                continue
            if k in ("status", "error"):
                items.add((k, json.dumps(b.get(k)), json.dumps(c.get(k))))
            elif k.startswith("body."):
                items.add((".".join(wild(k).split(".")[:2]), "differs", ""))
            elif k == "body":                                          # an empty list or a plain value
                items.add(("body.*", "differs", ""))
            else:
                kind = "added" if k not in b else "removed" if k not in c else "changed"
                items.add((wild(k), kind, ""))
        return tuple(sorted(items))

    def example_change(self, base_step, cand_step):
        b, c = self.view(base_step), self.view(cand_step)
        def rank(k):                                                   # status, errors and side effects first
            return (0 if k in ("status", "error") else 1 if k.startswith("effects") else 2, k)
        return [{"path": k, "before": b.get(k), "after": c.get(k)} for k in sorted(set(b) | set(c), key=rank) if b.get(k) != c.get(k)][:8]

    def dissent(self, final, initial, obs):
        """Which versions behave differently from `final` at one step, and how (structurally)."""
        return {n: self.delta(obs[final], obs[n]) for n in initial if self.sig(obs[n]) != self.sig(obs[final])}

    def behaviour_diff(self, final, initial, decisions, probes):
        """Changes vs today's code, clustered by what changed AND by how the other versions disagreed about it.
        CONSENSUS: every stable version did the same on every probe in the cluster.
        DECIDED / DEFAULTED / CONFIRMED: the author ruled on this change, and each version that disagrees here
        disagrees in the same way as on the witness the author saw. Anything else is UNREVIEWED and must be confirmed."""
        runs = {n: self.run(self.cands[n], probes) for n in {final, *initial}}
        bo = self.run(self.base_dir, probes)
        clusters = {}
        for pi, seq in enumerate(probes):
            for i in range(len(seq)):
                d = self.delta(bo[pi][i], runs[final][pi][i], seq[i])
                if d:
                    dis = self.dissent(final, initial, {n: r[pi][i] for n, r in runs.items()})
                    c = clusters.setdefault((seq[i]["method"], seq[i]["path"], d, tuple(sorted(dis.items()))), {"witness": seq[: i + 1], "count": 0})
                    if i + 1 < len(c["witness"]):
                        c["witness"] = seq[: i + 1]
                    c["count"] += 1
                    break
        # one question is enough for disagreements that another cluster of the same change already contains
        for key in sorted(clusters, key=lambda k: len(k[3])):
            big = next((k for k in clusters if key[3] and k[:3] == key[:3] and set(key[3]) < set(k[3])), None)
            if big:
                clusters[big]["count"] += clusters.pop(key)["count"]
        ruled = []                                                     # what the author saw: (change, how each version disagreed, kind)
        for dc in decisions:
            if dc.get("chosen") is None:
                continue
            w = dc["witness"]
            last = {n: self.run(self.cands[n], [w])[0][-1] for n in {final, *initial}}
            d = self.delta(self.run(self.base_dir, [w])[0][-1], last[final], w[-1])
            ruled.append(((w[-1]["method"], w[-1]["path"], d), set(self.dissent(final, initial, last).items()), dc.get("kind", "DECIDED")))
        out = []
        for (m, p, d, dis), v in sorted(clusters.items(), key=lambda kv: -kv[1]["count"]):
            same = [(seen, kind) for change, seen, kind in ruled if change == (m, p, d)]
            if not dis:
                label = "CONSENSUS" if len(initial) >= 2 else "DECIDED" if same else "UNREVIEWED"
            elif set(dis) <= set().union(*(seen for seen, _ in same)):
                kinds = {kind for seen, kind in same if seen & set(dis)}
                label = "DEFAULTED" if "DEFAULTED" in kinds else "DECIDED"
            else:
                label = "UNREVIEWED"
            w = v["witness"]
            ex = self.example_change(self.run(self.base_dir, [w])[0][-1], self.run(self.cands[final], [w])[0][-1])
            out.append({"endpoint": f"{m} {p}", "structure": [list(x) for x in d], "change": ex, "dissent": [n for n, _ in dis],
                        "probes": v["count"], "witness": w, "label": label})
        return out

    # ---- answers -> regression tests
    def emit_tests(self, result, path):
        cases = []
        for i, d in enumerate(result["decisions"]):
            if d.get("chosen") is None:
                continue
            cases.append({"id": f"decision_{i+1}", "witness": d["witness"], "expect": d["groups"][d["chosen"]]["outcome"]})
        src = f'''# Generated by Crux: each test freezes one decision the ticket author made.
import json, pytest, sys, os
sys.path.insert(0, os.environ.get("CRUX_HOME", {os.path.dirname(os.path.dirname(os.path.abspath(__file__)))!r}))
from crux.runner import run_sequence
from crux.engine import flatten
CASES = json.loads({json.dumps(json.dumps(cases))})
APP_DIR = os.environ.get("CRUX_APP_DIR", ".")

@pytest.mark.parametrize("case", CASES, ids=[c["id"] for c in CASES])
def test_decision(case):
    last = flatten(run_sequence(APP_DIR, case["witness"])[-1])
    for k, v in case["expect"].items():
        assert last.get(k) == v, f"{{k}}: expected {{v!r}}, got {{last.get(k)!r}}"
'''
        open(path, "w").write(src)
        return len(cases)
