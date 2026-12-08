from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

def create_app(clock, effects):
    app = FastAPI()
    users = {"Alice": "pw1", "bob": "pw2"}

    def key(n):
        return n.strip().casefold()

    index = {key(u): u for u in users}

    @app.post("/signup")
    async def signup(req: Request):
        d = await req.json()
        if key(d["username"]) in index:
            return JSONResponse({"detail": "username taken"}, status_code=409)
        index[key(d["username"])] = d["username"]
        users[d["username"]] = d["password"]
        return JSONResponse({"username": d["username"]}, status_code=201)

    @app.post("/login")
    async def login(req: Request):
        d = await req.json()
        u = index.get(key(d["username"]))
        if u is None or users[u] != d["password"]:
            return JSONResponse({"detail": "invalid credentials"}, status_code=401)
        return {"username": d["username"]}
    return app
