import secrets, uuid
from collections import defaultdict, deque
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

USERS = {"a@x.com", "b@x.com"}

def create_app(clock, effects):
    app = FastAPI()

    @app.post("/auth/reset")
    async def reset(req: Request):
        email = (await req.json())["email"]
        if email not in USERS:
            return JSONResponse({"detail": "no such user"}, status_code=404)
        effects.append({"type": "email", "to": email, "token": secrets.token_hex(8)})
        return {"status": "sent", "request_id": uuid.uuid4().hex}
    return app
