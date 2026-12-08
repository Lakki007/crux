"""Generate K independent candidate implementations per (task, ticket variant, arm) with Groq.

    export GROQ_API_KEY=...            # never commit it
    python gen_candidates.py           # writes runs/<task>/<variant>/<arm>/c<i>/app.py + runs/log.jsonl

Arms
  plain   : K samples (temperature 0.9) split across the models in CRUX_MODELS
  seeded  : first ask one model to list distinct reasonable interpretations of the ticket,
            then give candidate i interpretation i (decorrelates candidates without telling them the answer)
Variants: vague / full (same task, same base code).
"""
import json, os, re, sys, time, urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
TASKS = ["reset", "pagination", "usernames"]
MODELS = os.environ.get("CRUX_MODELS", "openai/gpt-oss-120b,qwen/qwen3.8-27b").split(",")
K = int(os.environ.get("CRUX_K", "4"))
URL = "https://api.groq.com/openai/v1/chat/completions"
KEY = os.environ.get("GROQ_API_KEY")

SYSTEM = """You are a senior Python engineer implementing a ticket in a small FastAPI service.
Return the COMPLETE new contents of app.py in one ```python block and nothing else.
Hard contract: keep `def create_app(clock, effects)` returning the FastAPI app; use clock() for time
(never time.time()); keep all state inside create_app; keep existing endpoints working.
Where the ticket leaves a detail open, make the choice you think best; do not ask questions."""


def chat(model, messages, temperature):
    body = {"model": model, "messages": messages, "temperature": temperature, "max_tokens": 6000}
    if "gpt-oss" in model:
        body["reasoning_effort"] = "low"
    for attempt in range(6):
        try:
            req = urllib.request.Request(URL, data=json.dumps(body).encode(),
                                         headers={"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=120) as r:
                j = json.load(r)
            return j["choices"][0]["message"]["content"], j.get("usage", {})
        except urllib.error.HTTPError as e:
            msg = e.read().decode()[:300]
            if e.code == 400 and "reasoning_effort" in body:
                body.pop("reasoning_effort"); continue
            if e.code in (429, 500, 502, 503):
                time.sleep(2 ** attempt * 3); continue
            raise RuntimeError(f"{model}: HTTP {e.code} {msg}")
    raise RuntimeError(f"{model}: retries exhausted")


def extract(code_text):
    m = re.findall(r"```(?:python)?\n(.*?)```", code_text, re.S)
    return max(m, key=len) if m else code_text


def interpretations(ticket, base_code, k):
    prompt = (f"Ticket: {ticket}\n\nCurrent app.py:\n```python\n{base_code}\n```\n\n"
              f"List exactly {k} materially different, reasonable interpretations of how this ticket could be implemented "
              f"(differences in observable behaviour, not code style). Return a JSON list of {k} strings only.")
    txt, _ = chat(MODELS[0], [{"role": "user", "content": prompt}], 0.7)
    try:
        return json.loads(re.search(r"\[.*\]", txt, re.S).group(0))[:k]
    except Exception:
        return [None] * k


def main():
    if not KEY:
        sys.exit("Set GROQ_API_KEY first.")
    log = open(os.path.join(ROOT, "runs", "log.jsonl"), "a")
    for task in TASKS:
        tdir = os.path.join(ROOT, "tasks", task)
        base_code = open(os.path.join(tdir, "base", "app.py")).read()
        for variant in ["vague", "full"]:
            ticket = open(os.path.join(tdir, f"{variant}.txt")).read().strip()
            for arm in ["plain", "seeded"]:
                seeds = interpretations(ticket, base_code, K) if arm == "seeded" else [None] * K
                for i in range(K):
                    out = os.path.join(ROOT, "runs", task, variant, arm, f"c{i}")
                    if os.path.exists(os.path.join(out, "app.py")):
                        continue                                    # resumable
                    os.makedirs(out, exist_ok=True)
                    model = MODELS[i % len(MODELS)]
                    user = f"Ticket: {ticket}\n\nCurrent app.py:\n```python\n{base_code}\n```"
                    if seeds[i]:
                        user += f"\n\nImplement this interpretation of the ticket: {seeds[i]}"
                    t0 = time.time()
                    try:
                        txt, usage = chat(model, [{"role": "system", "content": SYSTEM}, {"role": "user", "content": user}], 0.9)
                        open(os.path.join(out, "app.py"), "w").write(extract(txt))
                        err = None
                    except Exception as e:
                        open(os.path.join(out, "app.py"), "w").write(f"raise RuntimeError({str(e)[:200]!r})\n")
                        usage, err = {}, str(e)
                    log.write(json.dumps({"task": task, "variant": variant, "arm": arm, "i": i, "model": model,
                                          "seed": seeds[i], "usage": usage, "seconds": round(time.time() - t0, 1), "error": err}) + "\n")
                    log.flush()
                    print(task, variant, arm, i, model, "ok" if not err else err[:80])


if __name__ == "__main__":
    os.makedirs(os.path.join(ROOT, "runs"), exist_ok=True)
    main()
