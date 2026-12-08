from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

def create_app(clock, effects):
    app = FastAPI()
    users = {"Alice": "pw1", "bob": "pw2"}

    store = {k.lower(): v for k, v in users.items()}

    @app.post("/signup")
    async def signup(req: Request):
        d = await req.json()
        name = d["username"].lower()
        if name in store:
            return JSONResponse({"detail": "username taken"}, status_code=409)
        store[name] = d["password"]
        return JSONResponse({"username": name}, status_code=201)

    @app.post("/login")
    async def login(req: Request):
        d = await req.json()
        name = d["username"].lower()
        if store.get(name) != d["password"]:
            return JSONResponse({"detail": "invalid credentials"}, status_code=401)
        return {"username": name}
    return app
