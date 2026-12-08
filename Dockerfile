# Crux: single-process image. Build: docker build -t crux .   Run: docker run -p 8000:8000 crux
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 CRUX_RUNS_DIR=/data/runs PORT=8000
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY crux ./crux
COPY server ./server
COPY web ./web
COPY demo ./demo
COPY tests ./tests
ARG CRUX_VERSION=dev
ENV CRUX_VERSION=${CRUX_VERSION}
RUN useradd --create-home --uid 10001 crux && mkdir -p /data/runs && chown -R crux /data
USER crux
EXPOSE 8000
HEALTHCHECK --interval=20s --timeout=5s --start-period=15s --retries=3 \
  CMD python -c "import os,urllib.request,sys; sys.exit(0 if urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"PORT\",\"8000\")}/api/health', timeout=4).status == 200 else 1)"
# one worker: live sessions are held in memory. PORT is set by the home server's `app` tool (default 8000).
CMD ["sh", "-c", "exec python -m uvicorn server.app:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1"]
