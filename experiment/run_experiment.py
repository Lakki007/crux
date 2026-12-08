"""Evaluate H1 (signal) and H2 (value) on generated candidates.

    python run_experiment.py            # uses runs/ produced by gen_candidates.py
    python run_experiment.py --mock     # pipeline self-test with synthetic candidates (no API needed)

Per (task, variant, arm):
  stable          candidates that are deterministic on strict fields
  splits          distinct first-divergence partitions among stable candidates   (H1 signal)
  questions       intent questions asked, oracle = reference implementation of the FULL ticket
  confirmations   post-convergence confirmations of UNREVIEWED behaviour changes
  crux_match      1 if Crux's final candidate == reference on every probe (contract view), else 0
                  (status 'regenerate' counts as 0 here but is an honest outcome, never a silent wrong pick)
  single_match    mean over stable candidates of (candidate == reference)  -> 'pick one agent PR' baseline
"""
import json, os, shutil, sys
ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(ROOT))
from crux.engine import Crux

TASKS = ["reset", "pagination", "usernames"]


def equivalent(e, a_dir, b_dir, probes):
    A, B = e.run(a_dir, probes), e.run(b_dir, probes)
    return all(e.sig(x) == e.sig(y) for sa, sb in zip(A, B) for x, y in zip(sa, sb))


def evaluate(task, variant, arm, cand_root):
    tdir = os.path.join(ROOT, "tasks", task)
    spec = json.load(open(os.path.join(tdir, "probe_spec.json")))
    ref = os.path.join(tdir, "reference")
    cands = {c: os.path.join(cand_root, c) for c in sorted(os.listdir(cand_root)) if os.path.exists(os.path.join(cand_root, c, "app.py"))}
    e = Crux(os.path.join(tdir, "base"), cands, spec)

    def oracle(q):
        want = e.sig(e.run(ref, [q["witness"]])[0][-1])
        for i, g in enumerate(q["groups"]):
            if json.dumps(g["outcome"], sort_keys=True, default=str) == want:
                return i
        return None

    def confirm(c, final):
        w = c["witness"]
        return e.sig(e.run(ref, [w])[0][-1]) == e.sig(e.run(e.cands[final], [w])[0][-1])

    r = e.session(oracle, confirm=confirm)
    probes = e.gen_probes()
    stable = r["initial_candidates"]
    first = e.splits(stable, probes) if len(stable) > 1 else {}
    singles = [equivalent(e, e.cands[n], ref, probes) for n in stable]
    errors = sum(1 for n in cands for s in e.run(cands[n], probes[:20]) for st in s if "error" in st)
    return {"task": task, "variant": variant, "arm": arm, "candidates": len(cands), "stable": len(stable),
            "unstable": list(r["calibration"]["unstable_candidates"]), "error_steps_first20": errors,
            "splits": len(first), "questions": sum(1 for d in r["decisions"] if d.get("kind") != "confirmation"),
            "confirmations": len(r.get("confirmations", [])), "status": r["status"],
            "crux_match": int(r["status"] == "converged" and bool(r.get("final")) and equivalent(e, e.cands[r["final"]], ref, probes)),
            "single_match": round(sum(singles) / len(singles), 2) if singles else 0.0,
            "cosmetic_only_probes": r["cosmetic_only_probes"],
            "example_question": (r["decisions"][0]["witness"], [g["outcome"] for g in r["decisions"][0]["groups"]]) if r["decisions"] else None}


def make_mock():
    """Synthetic candidates: reference, base and simple variants -> checks plumbing, NOT the hypothesis."""
    for task in TASKS:
        for variant in ["vague", "full"]:
            d = os.path.join(ROOT, "runs_mock", task, variant, "plain")
            shutil.rmtree(d, ignore_errors=True)
            srcs = ["reference", "reference", "base"] if variant == "vague" else ["reference", "reference"]
            for i, s in enumerate(srcs):
                os.makedirs(os.path.join(d, f"c{i}"))
                shutil.copy(os.path.join(ROOT, "tasks", task, s, "app.py"), os.path.join(d, f"c{i}", "app.py"))


def main():
    mock = "--mock" in sys.argv
    if mock:
        make_mock()
    runs = os.path.join(ROOT, "runs_mock" if mock else "runs")
    rows = []
    for task in TASKS:
        for variant in ["vague", "full"]:
            for arm in ["plain", "seeded"]:
                d = os.path.join(runs, task, variant, arm)
                if os.path.isdir(d):
                    rows.append(evaluate(task, variant, arm, d))
                    print({k: v for k, v in rows[-1].items() if k != "example_question"})
    json.dump(rows, open(os.path.join(ROOT, "results_mock.json" if mock else "results.json"), "w"), indent=1, default=str)

    def mean(xs):
        return round(sum(xs) / len(xs), 2) if xs else None
    print("\n=== SUMMARY ===")
    for arm in ["plain", "seeded"]:
        v = [r for r in rows if r["arm"] == arm and r["variant"] == "vague"]
        f = [r for r in rows if r["arm"] == arm and r["variant"] == "full"]
        if not v:
            continue
        print(f"[{arm}] H1 splits vague={mean([r['splits'] for r in v])} full={mean([r['splits'] for r in f])} | "
              f"H2 vague crux_match={mean([r['crux_match'] for r in v])} vs single_match={mean([r['single_match'] for r in v])} | "
              f"burden q+c={mean([r['questions'] + r['confirmations'] for r in v])}")


if __name__ == "__main__":
    main()
