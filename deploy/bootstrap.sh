#!/usr/bin/env bash
# Run once on the Mac, from the Crux folder:   bash deploy/bootstrap.sh
# Creates the public GitHub repo if needed, sets up the home server's runner, pushes, and follows the first deploy.
# Needs: gh (logged in: gh auth login), git, and `ssh lakki@home-server` working over Tailscale.
set -euo pipefail
cd "$(dirname "$0")/.."
server="${CRUX_SERVER:-lakki@home-server}"

command -v gh >/dev/null || { echo "Install the GitHub CLI first: brew install gh, then gh auth login"; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "Log in first: gh auth login"; exit 1; }
owner="$(gh api user --jq .login)"

# Commits are authored by you only: use your GitHub identity if git has none yet.
if [ -z "$(git config user.name || true)" ] || [ -z "$(git config user.email || true)" ]; then
  gname="$(gh api user --jq '.name // .login')"
  gid="$(gh api user --jq .id)"
  git config --global user.name "$gname"
  git config --global user.email "$gid+$owner@users.noreply.github.com"
  echo "• git identity set to $gname <$gid+$owner@users.noreply.github.com>"
fi

[ -d .git ] || git init -q -b main
# Local-only files stay out of the repo via git's private exclude list (never committed itself).
if [ -f context/local-excludes ]; then
  while read -r f; do
    [ -n "$f" ] && { grep -qxF "$f" .git/info/exclude 2>/dev/null || echo "$f" >> .git/info/exclude; }
  done < context/local-excludes
fi
if ! git rev-parse HEAD >/dev/null 2>&1; then
  git add -A
  git commit -qm "Crux: initial import"
fi
git branch -M main
if ! git remote get-url origin >/dev/null 2>&1; then
  gh repo create "$owner/crux" --public --source . --remote origin \
    --description "Crux: a coding agent that asks only what the code can't decide"
fi
slug="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
# Public repo + self-hosted runner: never let a stranger's pull request run on the server without your approval.
if gh api -X PUT "repos/$slug/actions/permissions/fork-pr-contributor-approval" -f approval_policy=all_external_contributors >/dev/null 2>&1; then
  echo "• Workflows from outside contributors now need your approval before they run"
else
  echo "! Could not set the fork approval policy automatically. Set it by hand now:"
  echo "  https://github.com/$slug/settings/actions → 'Approval for running fork pull request workflows' → 'Require approval for all external contributors'"
  read -r -p "  Press Enter once it's set… " _
fi

echo "Checking the home server ($server)…"
if ! ssh -o ConnectTimeout=10 "$server" true; then
  echo "Can't reach $server. Open the Tailscale app on this Mac and make sure it's connected (tailscale status),"
  echo "or use the server's Tailscale IP:  CRUX_SERVER=lakki@100.78.0.28 bash deploy/bootstrap.sh"
  exit 1
fi

echo "Setting up the home server…"
token="$(gh api -X POST "repos/$slug/actions/runners/registration-token" --jq .token)"
# Send the setup script inside the ssh command itself (no scp: Tailscale SSH often rejects it).
payload="$(base64 < deploy/server-bootstrap.sh | tr -d '\n')"
# Report the server step's own result (not the clean-up's), and stop if it failed.
if ! ssh -t "$server" "echo $payload | base64 -d > /tmp/crux-bootstrap.sh && bash /tmp/crux-bootstrap.sh https://github.com/$slug $token; status=\$?; rm -f /tmp/crux-bootstrap.sh; exit \$status"; then
  echo "Server setup stopped with an error (see above). Fix it, then run this script again; finished steps are skipped."
  exit 1
fi

echo "Pushing (this starts the first deploy)…"
git push -u origin main
sleep 5
run_id="$(gh run list --workflow deploy.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
gh run watch "$run_id" --exit-status && echo "Done: https://crux.lakki.space"
