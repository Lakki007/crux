# Deploying Crux to the home server

Crux goes live at **https://crux.lakki.space** on the existing setup: the `web` network, Traefik with the
`*.lakki.space` route, and Cloudflare Tunnel. **Every `git push` to `main` redeploys it automatically:**

1. GitHub queues the `deploy` workflow on the home server's own runner (label `crux`).
2. The server builds the image and runs the 13-test suite inside it, with no network. If a test fails, the site isn't touched.
3. It waits until nobody is mid-run (up to 10 min), so a deploy never kills a live session.
4. It swaps the `crux` container (same flags as `app deploy`) and checks `/api/health` through Traefik.
5. If the new version isn't healthy within 60 s, it rolls back to the previous one.

No Cloudflare change is needed; the wildcard route covers `crux.lakki.space`.

## One-time setup (from the Mac, in VS Code's terminal)

```bash
mkdir -p ~/code && cd ~/code && unzip ~/Downloads/crux.zip && cd crux
gh auth status || gh auth login          # GitHub CLI, logged in as Lakki007
ssh lakki@home-server 'docker ps --format "{{.Names}}"'   # must list traefik and cloudflared
bash deploy/bootstrap.sh
```

`bootstrap.sh` does the following, and is safe to re-run:
- creates the **public** repo `Lakki007/crux`, with you as the only commit author;
- sets "Require approval for all external contributors" for fork pull-request workflows;
- installs a GitHub runner on the server at `~/runners/crux` as a service;
- writes `~/apps/crux.conf` and `~/apps/crux.env`. The env file gets a generated site password, which is printed **once**: save it.
- pushes, then follows the first deploy until it shows ✓ Live.

The first deploy takes about 3–5 minutes (image build plus tests).

## Every day after that

```bash
git add -A && git commit -m "what changed" && git push      # deploys automatically
gh run watch                                                # optional: follow it
```

| Task | Command (Mac) |
|---|---|
| See deploy history | `gh run list --workflow deploy.yml` |
| Re-run the last deploy | `gh run rerun --failed` or `gh workflow run deploy.yml` |
| Logs of the running app | `app logs crux -f` |
| Change settings (Groq key, password) | `app env crux`, then `gh workflow run deploy.yml` (a plain restart does not reload the env file) |
| Freeze the live version (demo day) | `ssh lakki@home-server touch ~/apps/crux.pause` |
| Unfreeze | `ssh lakki@home-server rm ~/apps/crux.pause` then `gh workflow run deploy.yml` |
| Is it up? | `curl -s https://crux.lakki.space/api/health` (shows the deployed commit) |
| Runner status | `ssh lakki@home-server 'cd ~/runners/crux && sudo ./svc.sh status'` |

**Don't use `app redeploy crux`.** It works, but it skips the tests and the rollback. Push instead.

## Notes
- **The site is password-protected** (`CRUX_BASIC_AUTH` in `~/apps/crux.env`). Keep it that way while
  `GROQ_API_KEY` is set: otherwise anyone with the URL could spend your Groq credits and make your server run
  AI-written code. `/api/health` stays open, for checks.
- **Public repo + self-hosted runner:** only your pushes to `main` deploy. Pull requests from others can't run
  workflows on the server unless you approve them, so never approve one you haven't read line by line
  (a pull request can change the workflow file itself).
- **`context/` and local editor files are git-ignored** and stay on your Mac. They hold the pitch, judge
  answers and server notes, which shouldn't be public before the final.
- **Data:** run history lives in the volume `crux-data` at `/data/runs`, and survives redeploys.
- **Each repo needs its own runner.** On a personal account, GitHub ties a runner to one repo, so Crux's
  runner is separate from any other project's (`~/runners/crux`, service `actions.runner.Lakki007-crux.home-server-crux`).
