from fastapi import FastAPI, Query
from fastapi.responses import JSONResponse

NOTES = [{"id": i, "text": f"note {i}"} for i in range(1, 24)]

def create_app(clock, effects):
    app = FastAPI()

    @app.get("/notes")
    def list_notes(page: int = Query(1, ge=1), size: int = Query(20, ge=1, le=100)):
        start = (page - 1) * size
        items = NOTES[start:start + size]
        return {"items": items, "page": page, "size": size, "total": len(NOTES)}
    return app
