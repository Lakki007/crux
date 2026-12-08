from fastapi import FastAPI, Query
from fastapi.responses import JSONResponse

NOTES = [{"id": i, "text": f"note {i}"} for i in range(1, 24)]

def create_app(clock, effects):
    app = FastAPI()

    @app.get("/notes")
    def list_notes(page: int = Query(1, ge=1), size: int = Query(10, ge=1, le=50)):
        start = (page - 1) * size
        if page > 1 and start >= len(NOTES):
            return JSONResponse({"detail": "page out of range"}, status_code=404)
        return {"items": NOTES[start:start + size], "page": page, "size": size, "total": len(NOTES)}
    return app
