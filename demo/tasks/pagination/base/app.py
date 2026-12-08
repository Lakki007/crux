from fastapi import FastAPI

NOTES = [{"id": i, "text": f"note {i}"} for i in range(1, 24)]

def create_app(clock, effects):
    app = FastAPI()

    @app.get("/notes")
    def list_notes():
        return NOTES
    return app
