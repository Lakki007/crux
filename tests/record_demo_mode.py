"""Record the runs the guided tour (/demo-mode/tour) plays back, from a running server.
Usage: python tests/record_demo_mode.py [base_url]      writes web/demo/recording.json
Every run uses the stand-in versions. The answers are scripted here; everything else is the engine's own output."""
import json, os, sys, time, httpx

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
URL = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8000"
c = httpx.Client(base_url=URL, timeout=60)
# run name -> (service, ticket, status the author wants the last request of each question to have; "none" = none of these)
PLAN = {"vague": ("reset", "vague", [429, 404]), "precise": ("reset", "precise", []), "none": ("reset", "vague", ["none"])}


def record(task, variant, answers):
    ticket = open(f"{ROOT}/demo/tasks/{task}/{variant}.txt").read().strip()
    rid = c.post("/api/runs", json={"task": task, "ticket": ticket, "mode": "standin"}).raise_for_status().json()["id"]
    answers = list(answers)
    while True:
        s = c.get(f"/api/runs/{rid}").json()
        if s["status"] == "asking" and s["question"]:
            q, want = s["question"], answers.pop(0)
            pick = want if want == "none" else next(i for i, g in enumerate(q["groups"]) if g["outcome"].get("status") == want)
            note = "Allow 5 requests per hour, not 3" if want == "none" else ""
            time.sleep(1)
            c.post(f"/api/runs/{rid}/answer", json={"question_id": q["id"], "choice": pick, "note": note}).raise_for_status()
        elif s["status"] == "confirming" and s["pending"]:
            time.sleep(1)
            c.post(f"/api/runs/{rid}/confirm", json={"cluster_id": s["pending"][0], "accept": True}).raise_for_status()
        elif s["status"] in ("converged", "regenerate"):
            break
        elif s["status"] in ("failed", "cancelled"):
            sys.exit(f"{task}/{variant}: {s['status']} {s.get('error')}")
        time.sleep(0.2)
    rec = {"state": c.get(f"/api/runs/{rid}").json(), "events": c.get(f"/api/replays/{rid}").json()["events"], "report": None, "code": {}}
    if s["status"] == "converged":
        rec["report"] = c.get(f"/api/runs/{rid}/report").raise_for_status().json()
    for v in [x["id"] for x in rec["state"]["candidates"]] + ["main"]:
        rec["code"][v] = c.get(f"/api/runs/{rid}/code/{v}").text
    return rec


if __name__ == "__main__":
    out = {"recorded": time.strftime("%Y-%m-%d %H:%M"), "runs": {k: record(*v) for k, v in PLAN.items()}}
    json.dump(out, open(f"{ROOT}/web/demo/recording.json", "w"), separators=(",", ":"))
    print({k: v["state"]["status"] for k, v in out["runs"].items()})
