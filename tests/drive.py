"""Drive a run through the HTTP API with a simulated author (answers from the task's reference implementation).
Used for verification and to record bundled replays. Usage: python tests/drive.py <task> <vague|precise> [--either] [base_url]"""
import json, os, sys, time, httpx
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from crux.engine import Crux
task, variant = sys.argv[1], sys.argv[2]
URL = next((a for a in sys.argv[3:] if a.startswith("http")), "http://127.0.0.1:8000")
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "demo", "tasks", task)
ticket = open(f"{ROOT}/{variant}.txt").read().strip()
spec = json.load(open(f"{ROOT}/probe_spec.json"))
ref = Crux(f"{ROOT}/base", {}, spec)
c = httpx.Client(base_url=URL, timeout=60)
rid = c.post("/api/runs", json={"task": task, "ticket": ticket}).raise_for_status().json()["id"]
print("run", rid)
def state():
    return c.get(f"/api/runs/{rid}").json()
t0 = time.time()
while True:
    s = state()
    if s["status"] == "asking" and s["question"]:
        q = s["question"]
        # simulated author: the reference implementation's outcome, filtered the same way (noise/cosmetic)
        ref.noise_patterns = set()
        want_raw = ref.run(f"{ROOT}/refs/intended", [q["witness"]])[0][-1]
        idx = next((i for i, g in enumerate(q["groups"]) if all(ref.view(want_raw).get(k) == v for k, v in g["outcome"].items())
                    and set(g["outcome"]) <= set(ref.view(want_raw))), "none")
        if "--either" in sys.argv and q["number"] == 2:
            idx = "either"
        print(f"  Q{q['number']} {q['label']} -> {idx}")
        time.sleep(1.5)
        c.post(f"/api/runs/{rid}/answer", json={"question_id": q["id"], "choice": idx}).raise_for_status()
    elif s["status"] == "confirming" and s["pending"]:
        print("  confirm", s["pending"][0], "-> keep")
        time.sleep(1.5)
        c.post(f"/api/runs/{rid}/confirm", json={"cluster_id": s["pending"][0], "accept": True}).raise_for_status()
    elif s["status"] in ("converged", "regenerate", "failed", "cancelled"):
        break
    time.sleep(0.3)
print("status", s["status"], s.get("error") or "", f"{time.time() - t0:.1f}s")
print(rid)
