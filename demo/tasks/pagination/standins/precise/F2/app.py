from fastapi import FastAPI, Query
from fastapi.responses import JSONResponse

NOTES = [{"id": i, "text": f"note {i}"} for i in range(1, 24)]

def create_app(clock, effects):
    app = FastAPI()

    MAX = 50

    @app.get("/notes")
    def list_notes(page: int = Query(default=1, ge=1), size: int = Query(default=10, ge=1)):
        eff = size if size <= MAX else MAX
        offset = eff * (page - 1)
        chunk = [n for i, n in enumerate(NOTES) if offset <= i < offset + eff]
        return {"items": chunk, "page": page, "size": eff, "total": len(NOTES)}
    return app
