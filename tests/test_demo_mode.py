"""Demo mode: pages are served and the recording still fits the tour. Run: python -m pytest -q tests/test_demo_mode.py"""
import json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from fastapi.testclient import TestClient
import server.app as srv

client = TestClient(srv.app)
read = lambda p: open(os.path.join(ROOT, "web", "demo", p)).read()


def test_pages_and_assets_are_served():
    for p in ("/demo-mode", "/demo-mode/problem", "/demo-mode/check"):
        assert "Crux demo mode" in client.get(p).text and "data-ch=" in client.get(p).text
    for p in ("/demo-mode/tour", "/demo-mode/tour/question"):
        assert "/demo/tour.js" in client.get(p).text
    for p in ("demo.css", "guide.js", "tour.js", "tour-net.js", "recording.json"):
        assert client.get(f"/demo/{p}").status_code == 200
    assert "demo/tour.js" not in client.get("/").text


def test_every_chapter_exists_and_links_resolve():
    html, js = read("guide.html"), read("guide.js")
    sections = set(re.findall(r'data-ch="(\w+)"', html))
    listed = set(re.findall(r'\["(\w+)", "', js.split("const store")[0]))
    assert sections | {"tour"} == listed
    assert set(re.findall(r'href="/demo-mode/(\w+)"', html)) <= listed


def test_recording_has_every_moment_the_tour_shows():
    runs, js = json.loads(read("recording.json"))["runs"], read("tour.js")
    for r, typ, nth in re.findall(r's: run_\("(\w+)", "(\w+)"(?:, (\d+))?', js):
        assert sum(e["type"] == typ for e in runs[r]["events"]) >= int(nth or 1), (r, typ, nth)
    res = runs["vague"]["report"]["result"]
    assert res["final"] == "A" and res["probes"] == 250 and res["tests"]["cases"] == 3
    assert all(res["tests"]["results"][v]["failed"] for v in ("B", "C", "D", "main"))
