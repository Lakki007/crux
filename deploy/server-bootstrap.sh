#!/usr/bin/env bash
# One-time setup on the home server (Ubuntu in WSL). Called by deploy/bootstrap.sh from the Mac:
#   bash server-bootstrap.sh <repo-url> <runner-registration-token>
# Safe to run again: finished steps are skipped.
set -euo pipefail
repo_url="${1:?repo url}"; token="${2:?runner token}"
name=crux
apps="$HOME/apps"
runner="$HOME/runners/$name"
mkdir -p "$apps"

docker network inspect web >/dev/null 2>&1 || { echo "Docker network 'web' is missing (see the home server notes)."; exit 1; }
id -nG | grep -w docker >/dev/null || { echo "User $USER must be in the docker group."; exit 1; }
docker ps --format '{{.Names}}' | grep -x traefik >/dev/null || echo "! Traefik is not running: crux.lakki.space will not route until it is."

# 1. App config, compatible with the `app` tool (app logs/env/restart/list crux)
printf 'repo=%q\nport=%q\n' "$repo_url" 8000 > "$apps/$name.conf"
echo "• ~/apps/$name.conf written"

# 2. Settings, with a password lock generated on first setup
if [ -f "$apps/$name.env" ]; then
  echo "• ~/apps/$name.env already exists (kept)"
else
  pw="$(head -c 18 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 16)"
  umask 077
  cat > "$apps/$name.env" <<ENV
# Crux settings. Edit with: app env crux   then re-run the deploy (gh workflow run deploy.yml) to apply
# Password for the whole site (browser asks for it). Empty = open to anyone with the URL.
CRUX_BASIC_AUTH=lakki:$pw
# Live generation with Groq (empty = stand-in mode)
GROQ_API_KEY=
# Optional "Open GitHub PR" button
GITHUB_TOKEN=
GITHUB_REPO=
ENV
  echo "• ~/apps/$name.env created. Site login: user 'lakki', password '$pw' (stored in that file)"
fi

# 3. GitHub Actions runner for this repo, as a service
if [ -f "$runner/.runner" ]; then
  echo "• GitHub runner already configured ($runner)"
else
  # GitHub redirects /releases/latest to /releases/tag/vX.Y.Z; read the version from where it lands.
  latest_url="$(curl -fsSL -o /dev/null -w '%{url_effective}' https://github.com/actions/runner/releases/latest)"
  version="${latest_url##*/v}"
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Could not work out the latest runner version (GitHub answered: $latest_url)."; exit 1; }
  mkdir -p "$runner"
  cd "$runner"
  curl -fsSL -o runner.tar.gz "https://github.com/actions/runner/releases/download/v$version/actions-runner-linux-x64-$version.tar.gz"
  tar xzf runner.tar.gz && rm runner.tar.gz
  if ! ldconfig -p | grep libicu >/dev/null; then sudo ./bin/installdependencies.sh; fi
  ./config.sh --unattended --url "$repo_url" --token "$token" --name "home-server-$name" --labels "$name" --work _work --replace
  sudo ./svc.sh install "$USER"
  sudo ./svc.sh start
  echo "• GitHub runner installed and started (v$version)"
fi
echo "Server ready."
