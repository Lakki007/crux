from fastapi import FastAPI, Query
from fastapi.responses import JSONResponse

NOTES = [{"id": i, "text": f"note {i}"} for i in range(1, 24)]

def create_app(clock, effects):
    app = FastAPI()

    def window(page, size):
        lo = (page - 1) * size
        return NOTES[lo:lo + size]

    @app.get("/notes")
    def list_notes(page: int = Query(1, ge=1), size: int = Query(10, ge=1)):
        size = 50 if size > 50 else size
        return {"total": len(NOTES), "size": size, "page": page, "items": window(page, size)}
    return app
