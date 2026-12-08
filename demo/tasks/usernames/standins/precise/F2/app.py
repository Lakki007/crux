from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

def create_app(clock, effects):
    app = FastAPI()
    users = {"Alice": "pw1", "bob": "pw2"}

    canon = {}
    for u in users:
        canon[u.casefold()] = u

    @app.post("/signup")
    async def signup(req: Request):
        d = await req.json()
        name = d["username"]
        if name.casefold() in canon:
            return JSONResponse({"detail": "username taken"}, status_code=409)
        canon[name.casefold()] = name
        users[name] = d["password"]
        return JSONResponse({"username": name}, status_code=201)

    @app.post("/login")
    async def login(req: Request):
        d = await req.json()
        original = canon.get(d["username"].casefold())
        if not original or users[original] != d["password"]:
            return JSONResponse({"detail": "invalid credentials"}, status_code=401)
        return {"username": original}
    return app
