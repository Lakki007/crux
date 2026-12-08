"""Mock of Groq's OpenAI-compatible chat endpoint, for testing LIVE mode without a key.
Generation calls return the reset stand-ins in turn; the 3rd call returns broken code to exercise the repair retry."""
import itertools, json, os
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "demo", "tasks", "reset", "standins", "vague")
CODE = {n: open(os.path.join(ROOT, n, "app.py")).read() for n in "ABCD"}
seq = itertools.count()
app = FastAPI()
LOG = []

def reply(text):
    return {"choices": [{"message": {"content": text}}], "usage": {}}

@app.post("/openai/v1/chat/completions")
async def chat(req: Request):
    body = await req.json()
    if req.headers.get("authorization") != "Bearer test-key":
        return JSONResponse({"error": "bad key"}, status_code=401)
    text = body["messages"][-1]["content"]
    LOG.append(text[:60])
    if os.environ.get("MOCK_FAIL") == "1":
        return JSONResponse({"error": "overloaded"}, status_code=503)
    if "List the decisions" in text:
        return reply(json.dumps({"decisions": [
            {"question": "Limit per email or per IP?", "options": ["per email", "per IP"]},
            {"question": "What does a blocked request return?", "options": ["429 error", "silent 200"]}]}))
    if "CLEARLY CONTRADICTS" in text:
        return reply(json.dumps({"groups": [{"group": 1, "bug": False, "reason": "choice"}]}))
    if "violates the contract" in text:
        return reply("```python\n" + CODE["C"] + "```")
    i = next(seq) % 4
    if i == 2:
        return reply("```python\ndef broken(:\n    pass\n```")
    return reply("Here you go:\n```python\n" + CODE["ABDD"[i]] + "```")
