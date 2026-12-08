"""Crux probe runner. Executes inside an isolated subprocess, one per code version.

Contract for every candidate/base directory:
    app.py defines  create_app(clock, effects) -> ASGI app
      clock()   -> current simulated time in seconds (float)
      effects   -> list; the app appends side-effect records (e.g. {"type": "email", "to": ...})

Usage: python -I runner.py <candidate_dir> <probes.json> <out.json>
probes.json: list of sequences; a sequence is a list of steps
  {"dt": seconds_to_advance, "method": "POST", "path": "/x", "json": {...}|null,
   "params": {...}|null, "headers": {...}|null}
Output: list (per sequence) of list (per step) of observations
  {"status": int, "body": <json or text>, "effects": [...new effects...]} or {"error": "ExcType"}

Hardening (best effort, not a security boundary):
  * the parent starts this process with a scrubbed environment and CPU/memory limits (see sandbox_preexec)
  * outbound sockets are disabled before candidate code is loaded
  * every sequence gets a freshly executed module, so module-level state cannot leak between probes
Requests go through httpx's in-process ASGI transport on one event loop (no threads per request).
"""
import asyncio, importlib.util, json, socket, sys, uuid


def _block_network():
    real = socket.socket

    class NoNetSocket(real):
        def connect(self, *a, **k):
            raise PermissionError("network disabled in Crux sandbox")

        def connect_ex(self, *a, **k):
            raise PermissionError("network disabled in Crux sandbox")

    socket.socket = NoNetSocket
    socket.create_connection = lambda *a, **k: (_ for _ in ()).throw(PermissionError("network disabled in Crux sandbox"))


def sandbox_preexec(cpu_seconds=60, mem_bytes=1_500_000_000):
    """preexec_fn for subprocess.Popen: CPU and address-space limits for untrusted candidate code."""
    def _apply():
        try:
            import resource
            resource.setrlimit(resource.RLIMIT_CPU, (cpu_seconds, cpu_seconds))
            resource.setrlimit(resource.RLIMIT_AS, (mem_bytes, mem_bytes))
            resource.setrlimit(resource.RLIMIT_FSIZE, (20_000_000, 20_000_000))
        except Exception:
            pass
    return _apply


def load_create_app(cand_dir):
    spec = importlib.util.spec_from_file_location(f"cand_{uuid.uuid4().hex}", f"{cand_dir}/app.py")
    mod = importlib.util.module_from_spec(spec)
    sys.path.insert(0, cand_dir)
    try:
        spec.loader.exec_module(mod)          # fresh module per sequence: no state leaks between probes
    finally:
        sys.path.pop(0)
    return mod.create_app


async def run_sequence_async(cand_dir, seq):
    import httpx
    now = [1_000_000.0]
    effects = []
    try:
        app = load_create_app(cand_dir)(lambda: now[0], effects)
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    except Exception as e:                    # candidate does not even load: one observation for the whole sequence
        return [{"error": f"load:{type(e).__name__}"} for _ in seq]
    out = []
    async with httpx.AsyncClient(transport=transport, base_url="http://crux.local") as client:
        for st in seq:
            now[0] += st.get("dt", 0)
            before = len(effects)
            try:
                params = {k: v for k, v in (st.get("params") or {}).items() if v is not None} or None
                r = await asyncio.wait_for(client.request(
                    st["method"], st["path"], json=st.get("json"), params=params,
                    headers={k: str(v) for k, v in (st.get("headers") or {}).items()} or None), timeout=5)
                try:
                    body = r.json()
                except Exception:
                    body = r.text
                out.append({"status": r.status_code, "body": body, "effects": [dict(e) for e in effects[before:]]})
            except asyncio.TimeoutError:
                out.append({"error": "Timeout"})
            except Exception as e:
                out.append({"error": type(e).__name__})
    return out


def run_sequence(cand_dir, seq):
    """Synchronous helper (used by generated tests and by tooling)."""
    return asyncio.run(run_sequence_async(cand_dir, seq))


async def _run_all(cand, probes):
    return [await run_sequence_async(cand, s) for s in probes]


if __name__ == "__main__":
    cand, probes_path, out_path = sys.argv[1:4]
    probes = json.load(open(probes_path))
    _block_network()
    res = asyncio.run(_run_all(cand, probes))
    json.dump(res, open(out_path, "w"), default=str)
