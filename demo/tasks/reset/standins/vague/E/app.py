import secrets, uuid
from collections import defaultdict, deque
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

USERS = {"a@x.com", "b@x.com"}

def create_app(clock, effects):
    app = FastAPI()
    import random
    LIMIT = random.choice([3, 4])
    log = defaultdict(list)

    @app.post("/auth/reset")
    async def reset(req: Request):
        email = (await req.json())["email"]
        ip = req.headers.get("x-forwarded-for", "?")
        k = email
        log[k] = [t for t in log[k] if clock() - t < 3600] + [clock()]
        if len(log[k]) > LIMIT:
            return JSONResponse({"detail": "Too many requests"}, status_code=429)
        if email not in USERS:
            return JSONResponse({"detail": "no such user"}, status_code=404)
        effects.append({"type": "email", "to": email, "token": secrets.token_hex(8)})
        return {"status": "sent", "request_id": uuid.uuid4().hex}
    return app
