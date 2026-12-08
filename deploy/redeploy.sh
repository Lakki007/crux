#!/usr/bin/env bash
# Build, test and deploy Crux on the home server, the way `app deploy` would, with rollback.
# Runs from a checkout of the repo (the GitHub runner does this on every push). Manual use:
#   cd <checkout> && bash deploy/redeploy.sh [version]
# Pause deploys (e.g. on demo day):   touch ~/apps/crux.pause     Resume:  rm ~/apps/crux.pause
set -euo pipefail
cd "$(dirname "$0")/.."

name=crux
domain=lakki.space
host="$name.$domain"
apps="$HOME/apps"
port=8000
image="app-$name"
version="${1:-$(git rev-parse --short HEAD 2>/dev/null || echo manual)}"
wait_minutes="${CRUX_WAIT_MINUTES:-10}"
traefik="${CRUX_TRAEFIK_URL:-http://127.0.0.1:8081}"
read -r -a build_flags <<< "${CRUX_BUILD_FLAGS:-}"   # extra `docker build` flags (only needed for testing)

say()  { echo "$*"; }
fail() { echo "::error::$*"; exit 1; }

# Ask through Traefik, the same path a visitor's request takes after Cloudflare.
health() { curl -fsS --max-time 4 -H "Host: $host" "$traefik/api/health" 2>/dev/null || true; }
active_runs() { health | sed -n 's/.*"active_runs":\([0-9]*\).*/\1/p'; }

start() {   # same flags as `app deploy`, plus resource limits
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker run -d --name "$name" --network web --restart unless-stopped \
    --env-file "$apps/$name.env" -e PORT="$port" \
    -v "$name-data:/data" \
    --memory 4g --pids-limit 512 --security-opt no-new-privileges \
    -l traefik.enable=true \
    -l "traefik.http.routers.$name.rule=Host(\`$host\`)" \
    -l "traefik.http.routers.$name.entrypoints=web" \
    -l "traefik.http.services.$name.loadbalancer.server.port=$port" \
    "$1" >/dev/null
}

healthy() {
  for _ in $(seq 1 30); do
    if health | grep '"ok":true' >/dev/null; then return 0; fi
    sleep 2
  done
  return 1
}

if [ -f "$apps/$name.pause" ]; then
  echo "::notice::Deploys are paused ($apps/$name.pause exists). Nothing was changed."
  exit 0
fi
[ -f "$apps/$name.env" ] || fail "$apps/$name.env is missing: run deploy/server-bootstrap.sh first."

say "1/5 Building $image:$version"
docker build -q "${build_flags[@]}" --build-arg CRUX_VERSION="$version" -t "$image:$version" . >/dev/null \
  || fail "docker build failed"

say "2/5 Running the test suite inside the new image (no network)"
docker run --rm --network none "$image:$version" python -m pytest -q -p no:cacheprovider tests/test_crux.py \
  || fail "tests failed: the live site was not touched"

say "3/5 Waiting until nobody is mid-run (up to $wait_minutes min)"
for i in $(seq 1 $((wait_minutes * 6))); do
  n="$(active_runs)"
  if [ -z "$n" ] || [ "$n" = 0 ]; then break; fi
  [ $((i % 6)) = 1 ] && say "    $n run(s) in progress; waiting"
  [ "$i" = $((wait_minutes * 6)) ] && fail "still $n run(s) in progress after $wait_minutes min; re-run this job when the site is idle"
  sleep 10
done

say "4/5 Swapping the container"
prev=""
if docker inspect "$name" >/dev/null 2>&1; then
  prev="$(docker inspect -f '{{.Image}}' "$name")"
  docker tag "$prev" "$image:previous"
fi
docker tag "$image:$version" "$image:latest"
start "$image:latest"

say "5/5 Checking https://$host through Traefik"
if healthy; then
  say "✓ Live at https://$host (version $version)"
else
  echo "::error::the new version did not become healthy. Last logs:"
  docker logs --tail 30 "$name" || true
  if [ -n "$prev" ]; then
    docker tag "$image:previous" "$image:latest"
    start "$image:latest"
    if healthy; then say "↩ Rolled back to the previous version; the site is up."; else say "✗ Rollback is not healthy either: check 'app logs crux'."; fi
  fi
  exit 1
fi

# keep the three newest version tags, drop the rest
# (grep finds nothing on early deploys and exits 1; `|| true` keeps pipefail from failing a good deploy)
{ docker images "$image" --format '{{.Tag}}' | grep -vxE 'latest|previous' || true; } | tail -n +4 | while read -r t; do
  docker rmi "$image:$t" >/dev/null 2>&1 || true
done
docker image prune -f >/dev/null 2>&1 || true
