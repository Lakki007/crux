from fastapi import FastAPI, Query
from fastapi.responses import JSONResponse

NOTES = [{"id": i, "text": f"note {i}"} for i in range(1, 24)]

def create_app(clock, effects):
    app = FastAPI()

    @app.get("/notes")
    def list_notes(page: int = 1, size: int = 10):
        # keep the response a plain list so existing clients do not break
        page, size = max(page, 1), max(size, 1)
        start = (page - 1) * size
        return NOTES[start:start + size]
    return app
