import secrets, uuid
from collections import defaultdict
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

USERS = {"a@x.com", "b@x.com"}

def create_app(clock, effects):
    app = FastAPI()
    sent = defaultdict(list)

    @app.post("/auth/reset")
    async def reset(req: Request):
        email = (await req.json())["email"]
        if email not in USERS:
            return JSONResponse({"detail": "no such user"}, status_code=404)
        sent[email] = [t for t in sent[email] if clock() - t < 3600]
        if len(sent[email]) >= 3:
            return JSONResponse({"detail": "Too many requests"}, status_code=429)
        sent[email].append(clock())
        effects.append({"type": "email", "to": email, "token": secrets.token_hex(8)})
        return {"status": "sent", "request_id": uuid.uuid4().hex}
    return app
