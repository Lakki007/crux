from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

def create_app(clock, effects):
    app = FastAPI()
    users = {"Alice": "pw1", "bob": "pw2"}

    @app.post("/signup")
    async def signup(req: Request):
        d = await req.json()
        if d["username"].lower() in {u.lower() for u in users}:
            return JSONResponse({"detail": "username taken"}, status_code=409)
        users[d["username"]] = d["password"]
        return JSONResponse({"username": d["username"]}, status_code=201)

    @app.post("/login")
    async def login(req: Request):
        d = await req.json()
        if users.get(d["username"]) != d["password"]:
            return JSONResponse({"detail": "invalid credentials"}, status_code=401)
        return {"username": d["username"]}
    return app
