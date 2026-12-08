from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

def create_app(clock, effects):
    app = FastAPI()
    users = {"Alice": "pw1", "bob": "pw2"}

    def lookup(name):
        hits = [u for u in users if u.casefold() == name.casefold()]
        return hits[0] if hits else None

    @app.post("/signup")
    async def signup(req: Request):
        d = await req.json()
        if lookup(d["username"]):
            return JSONResponse({"detail": "That username is already taken"}, status_code=409)
        users[d["username"]] = d["password"]
        return JSONResponse({"username": d["username"]}, status_code=201)

    @app.post("/login")
    async def login(req: Request):
        d = await req.json()
        u = lookup(d["username"])
        if not u or users[u] != d["password"]:
            return JSONResponse({"detail": "Invalid username or password"}, status_code=401)
        return {"username": u}
    return app
