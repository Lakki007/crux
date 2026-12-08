"""Groq (OpenAI-compatible) client and the three places Crux uses an LLM.

  1. enumerate_decisions : list the open decisions a ticket leaves (v2 step 0). Proposals only:
                           a proposed decision that produces no behaviour difference is never asked.
  2. generate_candidate  : write one complete app.py, optionally seeded with a set of answers.
  3. triage              : flag outcome groups that clearly contradict the ticket (likely bugs).

Deterministic facts (statuses, outputs, partitions, tests) never come from the LLM.
CRUX_LLM_URL lets tests point this at a local mock server.
"""
import itertools, json, os, re, time

import httpx

URL = os.environ.get("CRUX_LLM_URL", "https://api.groq.com/openai/v1/chat/completions")
MODELS = [m.strip() for m in os.environ.get("CRUX_MODELS", "openai/gpt-oss-120b,qwen/qwen3.8-27b").split(",") if m.strip()]


class LLMError(RuntimeError):
    pass


def key():
    return os.environ.get("GROQ_API_KEY", "").strip()


def available():
    return bool(key())


def chat(model, messages, temperature=0.7, max_tokens=6000, json_mode=False, timeout=90):
    if not key():
        raise LLMError("GROQ_API_KEY is not set")
    body = {"model": model, "messages": messages, "temperature": temperature, "max_tokens": max_tokens}
    if json_mode:
        body["response_format"] = {"type": "json_object"}
    if "gpt-oss" in model:
        body["reasoning_effort"] = "low"
    last = None
    for attempt in range(4):
        try:
            r = httpx.post(URL, json=body, timeout=timeout,
                           headers={"Authorization": f"Bearer {key()}", "Content-Type": "application/json"})
        except httpx.HTTPError as e:
            last = f"network error: {type(e).__name__}"
            time.sleep(1.5 * (attempt + 1))
            continue
        if r.status_code == 200:
            try:
                return r.json()["choices"][0]["message"]["content"] or ""
            except Exception:
                raise LLMError(f"{model}: unexpected response shape")
        if r.status_code == 401:
            raise LLMError("Groq rejected the API key (401)")
        if r.status_code == 400 and ("reasoning_effort" in body or "response_format" in body):
            body.pop("reasoning_effort", None)              # some models reject these optional fields
            if "reasoning_effort" not in body and attempt:
                body.pop("response_format", None)
            last = f"HTTP 400 {r.text[:160]}"
            continue
        if r.status_code in (408, 429, 500, 502, 503, 504):
            last = f"HTTP {r.status_code}"
            time.sleep(2 ** attempt)
            continue
        raise LLMError(f"{model}: HTTP {r.status_code} {r.text[:200]}")
    raise LLMError(f"{model}: gave up after retries ({last})")


def _json(text):
    text = re.sub(r"<think>.*?</think>", "", text, flags=re.S)
    m = re.search(r"\{.*\}|\[.*\]", text, re.S)
    if not m:
        raise LLMError("model did not return JSON")
    return json.loads(m.group(0))


# ---------------------------------------------------------------- 1. decision enumeration
def enumerate_decisions(ticket, base_code, model=None):
    prompt = (
        "A developer must implement this ticket in the service below.\n"
        f"Ticket: {ticket}\n\nCurrent app.py:\n```python\n{base_code}\n```\n\n"
        "List the decisions the ticket leaves OPEN that would change observable behaviour "
        "(HTTP status, response body, side effects such as emails, timing). Ignore code style and wording of messages. "
        "Return JSON: {\"decisions\": [{\"question\": str, \"options\": [str, str, (str)]}]} with at most 4 decisions "
        "and 2 or 3 short options each. If the ticket is fully specified, return {\"decisions\": []}.")
    out = _json(chat(model or MODELS[0], [{"role": "user", "content": prompt}], 0.3, 1500, json_mode=True))
    items = out.get("decisions", out) if isinstance(out, dict) else out
    clean = []
    for i, d in enumerate(items if isinstance(items, list) else []):
        q, opts = str(d.get("question", "")).strip(), [str(o).strip() for o in d.get("options", []) if str(o).strip()]
        if q and 2 <= len(opts):
            clean.append({"id": f"d{i + 1}", "question": q[:200], "options": [o[:120] for o in opts[:3]]})
    return clean[:4]


def seed_assignments(decisions, k):
    """Candidate 0 decides freely; candidates 1..k-1 get different option combinations, spread so every option appears
    early. Combinations repeat only when there are fewer of them than candidates."""
    if not decisions:
        return [None] * k
    spread = [tuple((i + j) % len(d["options"]) for j, d in enumerate(decisions)) for i in range(k - 1)]
    combos = list(dict.fromkeys(spread + list(itertools.product(*(range(len(d["options"])) for d in decisions)))))
    return [None] + [{d["id"]: d["options"][o] for d, o in zip(decisions, combos[i % len(combos)])} for i in range(k - 1)]


# ---------------------------------------------------------------- 2. candidate generation
SYSTEM = """You are a senior Python engineer implementing a ticket in a small FastAPI service.
Return the COMPLETE new contents of app.py in one ```python block and nothing else.
Hard contract: keep `def create_app(clock, effects)` returning the FastAPI app; use clock() for time
(never time.time() or datetime.now()); keep all state inside create_app; record every side effect by
appending a dict to `effects` exactly as the current code does; keep existing endpoints working.
Where the ticket leaves a detail open, make the choice you think best; do not ask questions."""


def extract_code(text):
    text = re.sub(r"<think>.*?</think>", "", text, flags=re.S)
    blocks = re.findall(r"```(?:python|py)?\s*\n(.*?)```", text, re.S)
    return (max(blocks, key=len) if blocks else text).strip() + "\n"


def check_contract(code):
    try:
        compile(code, "app.py", "exec")
    except SyntaxError as e:
        return f"SyntaxError line {e.lineno}: {e.msg}"
    if not re.search(r"def\s+create_app\s*\(\s*clock\s*,\s*effects", code):
        return "missing `def create_app(clock, effects)`"
    return None


def generate_candidate(ticket, base_code, model, seed=None, decisions=None, constraints=None, temperature=0.9):
    user = f"Ticket: {ticket}\n\nCurrent app.py:\n```python\n{base_code}\n```"
    if seed and decisions:
        lines = [f"- {d['question']} -> {seed[d['id']]}" for d in decisions if d["id"] in seed]
        user += "\n\nImplement the ticket with these choices for its open details:\n" + "\n".join(lines)
    if constraints:
        user += "\n\nThe ticket author has already ruled on these points; respect them:\n" + "\n".join(f"- {c}" for c in constraints)
    msgs = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": user}]
    code = extract_code(chat(model, msgs, temperature))
    problem = check_contract(code)
    if problem:                                               # one repair retry, then the engine quarantines it
        msgs += [{"role": "assistant", "content": f"```python\n{code}```"},
                 {"role": "user", "content": f"That file violates the contract: {problem}. Return the full corrected app.py."}]
        code = extract_code(chat(model, msgs, 0.2))
    return code, check_contract(code)


# ---------------------------------------------------------------- 3. bug-vs-choice triage
def triage(ticket, question, model=None):
    groups = [{"group": i + 1, "versions": g["candidates"], "outcome": g["outcome"]} for i, g in enumerate(question["groups"])]
    prompt = (
        f"Ticket: {ticket}\n\nAll versions received this exact request sequence:\n{json.dumps(question['witness'])}\n"
        f"Today's code returns: {json.dumps(question['today'])}\n"
        f"The versions split into these outcome groups (last request only):\n{json.dumps(groups)}\n\n"
        "For each group decide whether its outcome CLEARLY CONTRADICTS an explicit statement in the ticket "
        "(a bug), as opposed to being one reasonable reading of something the ticket leaves open (a choice). "
        "Only flag a bug when the ticket text explicitly rules the outcome out. When unsure, it is a choice.\n"
        "Return JSON: {\"groups\": [{\"group\": int, \"bug\": bool, \"reason\": str}]}")
    out = _json(chat(model or MODELS[0], [{"role": "user", "content": prompt}], 0.0, 1200, json_mode=True))
    verdict = {int(g.get("group", 0)): g for g in out.get("groups", []) if isinstance(g, dict)}
    return [{"bug": bool(verdict.get(i + 1, {}).get("bug")), "reason": str(verdict.get(i + 1, {}).get("reason", ""))[:200]}
            for i in range(len(question["groups"]))]
