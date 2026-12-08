#!/usr/bin/env bash
# Start Crux on http://127.0.0.1:8000 (one worker: sessions live in memory)
cd "$(dirname "$0")"
exec python3 -m uvicorn server.app:app --host "${HOST:-127.0.0.1}" --port "${PORT:-8000}" --workers 1
