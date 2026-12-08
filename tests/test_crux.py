"""Regression checks for the defects that would invalidate Crux's claims. Run: python -m pytest -q tests/test_crux.py"""
import json, os, sys, tempfile, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import pytest
from fastapi.testclient import TestClient

from crux.engine import Crux
from crux.planner import plan, ticket_numbers, ticket_windows
from crux.session import RunSession
from crux import report

T = os.path.join(ROOT, "demo", "tasks")


def task(name, variant):
    d = os.path.join(T, name)
    cands = {n: os.path.join(d, "standins", variant, n) for n in sorted(os.listdir(os.path.join(d, "standins", variant)))}
    return d, cands, json.load(open(os.path.join(d, "probe_spec.json"))), open(os.path.join(d, f"{variant}.txt")).read()


def drive(s, ref_dir, either_on=None):
    """Simulated author: answers from a reference implementation (never visible to the engine)."""
    while True:
        while s.busy:
            time.sleep(0.05)
        if s.status == "asking":
            q = s.question
            want = s.engine.view(s.engine.run(ref_dir, [q["witness"]])[0][-1])
            idx = next((i for i, g in enumerate(q["groups"]) if g["outcome"] == want), "none")
            if either_on and q["number"] == either_on:
                idx = "either"
            s.answer(q["id"], idx)
        elif s.status == "confirming":
            c = next(c for c in s.clusters if c["id"] == s.pending[0])
            fin = s.engine.view(s.engine.run(s.engine.cands[s.alive[0]], [c["witness"]])[0][-1])
            s.confirm(c["id"], s.engine.view(s.engine.run(ref_dir, [c["witness"]])[0][-1]) == fin)
        else:
            return s


def session(name, variant, ref="intended", either_on=None):
    d, cands, spec, ticket = task(name, variant)
    ev = []
    s = RunSession(tempfile.mkdtemp(), os.path.join(d, "base"), cands, spec, ticket, lambda t, x: ev.append((t, x)))
    s.start(background=False)
    return drive(s, os.path.join(d, "refs", ref), either_on), ev


def test_vague_reset_converges_to_intent_with_unasked_change_confirmed():
    s, ev = session("reset", "vague")
    assert s.status == "converged" and s.alive[0] == "A"
    kinds = [d["kind"] for d in s.decisions]
    assert kinds.count("DECIDED") == 2 and kinds.count("CONFIRMED") == 1      # the 404 -> 429 surprise is surfaced
    res = s.result["tests"]["results"]
    assert res["A"]["failed"] == 0 and res["A"]["passed"] == 3
    assert all(res[n]["failed"] >= 1 for n in ("B", "C", "D", "main"))         # tests discriminate


def test_unstable_version_quarantined_and_cannot_teach_noise():
    s, ev = session("reset", "vague")
    states = {x["id"]: x["state"] for t, x in ev if t == "candidate"}
    assert states["E"] == "unstable"
    assert "status" not in s.engine.noise_patterns and "effects.*.to" not in s.engine.noise_patterns


def test_no_matching_version_regenerates_instead_of_silent_pick():
    s, _ = session("reset", "vague", ref="limit5")
    assert s.status == "regenerate"


def test_precise_tickets_ask_nothing():
    for name in ("reset", "pagination", "usernames"):
        s, _ = session(name, "precise")
        assert s.status == "converged", name
        assert not [d for d in s.decisions if d["kind"] in ("DECIDED", "DEFAULTED")], name


def test_unanimous_change_is_listed_for_review_not_hidden():
    s, _ = session("reset", "precise")
    assert any(c["label"] == "CONSENSUS" and any(x["after"] == 429 for x in c["change"]) for c in s.clusters)
    md = report.pr_body({"mode": "standin", "ticket": "t", "task_title": "x", "task": "reset",
                         "candidates": [], "result": s.result})
    assert "Review: changes all versions made that nobody asked for" in md and "_None._" not in md.split("Review:")[1].split("###")[0]


def test_either_is_fine_keeps_todays_behaviour_and_is_logged_as_default():
    s, _ = session("reset", "vague", either_on=2)
    d = next(d for d in s.decisions if d["kind"] == "DEFAULTED")
    assert d["groups"][d["chosen"]]["outcome"] == d["today"]


def test_single_version_never_counts_as_consensus():
    d, cands, spec, _ = task("reset", "vague")
    e = Crux(os.path.join(d, "base"), {"A": cands["A"]}, spec)
    probes = e.gen_probes()[:60]
    e.calibrate(probes)
    assert all(c["label"] != "CONSENSUS" for c in e.behaviour_diff("A", ["A"], [], probes))


def test_crashing_or_hanging_version_is_broken_not_an_exception(tmp_path):
    d, cands, spec, _ = task("reset", "vague")
    hang = tmp_path / "H"; hang.mkdir()
    (hang / "app.py").write_text("while True:\n    pass\n")
    bad = tmp_path / "S"; bad.mkdir()
    (bad / "app.py").write_text("def create_app(:\n")
    e = Crux(os.path.join(d, "base"), {"A": cands["A"], "H": str(hang), "S": str(bad)}, spec, timeout=8)
    cal = e.calibrate(e.gen_probes()[:10])
    assert set(cal["unstable_candidates"]) == {"H", "S"}
    assert all(str(v[0]).startswith("BROKEN") for v in cal["unstable_candidates"].values())


def test_planner_reads_limits_and_windows():
    assert 3 in ticket_numbers("at most 3 requests per rolling hour") and 3600 in ticket_windows("per rolling hour")
    assert 3600 in ticket_windows("within any rolling 60-minute window")
    d, _, spec, ticket = task("reset", "precise")
    sp, summ = plan(spec, ticket)
    assert summ["scenario_probes"] > 0 and 3599 in sp["dt_choices"] and 3601 in sp["dt_choices"]


@pytest.fixture()
def client(monkeypatch, tmp_path):
    monkeypatch.setenv("CRUX_RUNS_DIR", str(tmp_path))
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    import importlib, server.app as srv
    importlib.reload(srv)
    return TestClient(srv.app)


def test_api_rejects_what_it_cannot_honestly_do(client):
    assert client.post("/api/runs", json={"task": "reset", "ticket": "Add a per-IP limit please"}).status_code == 400
    assert "GROQ_API_KEY" in client.post("/api/runs", json={"task": "reset", "ticket": "Add a per-IP limit please", "mode": "live"}).json()["detail"]
    assert client.post("/api/runs", json={"task": "nope", "ticket": "Add rate limiting"}).status_code == 400
    assert client.post("/api/runs", json={"task": "reset", "ticket": "x"}).status_code == 422
    assert client.get("/api/runs/zzzz").status_code == 404
    assert client.get("/api/config").json()["live"] is False
