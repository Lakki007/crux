from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

def create_app(clock, effects):
    app = FastAPI()
    users = {"Alice": "pw1", "bob": "pw2"}

    def find(name):
        for u in users:
            if u.casefold() == name.casefold():
                return u
        return None

    @app.post("/signup")
    async def signup(req: Request):
        d = await req.json()
        if find(d["username"]) is not None:
            return JSONResponse({"detail": "username taken"}, status_code=409)
        users[d["username"]] = d["password"]
        return JSONResponse({"username": d["username"]}, status_code=201)

    @app.post("/login")
    async def login(req: Request):
        d = await req.json()
        u = find(d["username"])
        if u is None or users[u] != d["password"]:
            return JSONResponse({"detail": "invalid credentials"}, status_code=401)
        return {"username": u}
    return app
