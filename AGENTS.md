# AGENTS.md: notes for AI assistants

This file is written for AI assistants (Claude Code, Codex, Gemini, Cursor…). A person may give you this repository and ask you to **install Jacquard for them**, or to **work on its code**. Humans: the same steps, explained for people, are in [docs/installation.md](docs/installation.md) and the [guide](docs/guide.md).

## Installing Jacquard for someone

### 0. Ground rules

- **Ask, do not guess**, before anything that is the person's choice: which edition, where their data lives, which subscription to use first, their username.
- **Never type, choose or store a passphrase, a password or a subscription sign-in for them.** Steps 4 and 5 below are interactive on purpose: hand the terminal to the person.
- Never expose Jacquard to the internet (no port forwarding, no `0.0.0.0` bind, no public reverse proxy). Remote access goes through Tailscale or another private VPN.
- Never delete `data/`, `comptes/`, `journal/`, `secrets/` or `donnees/`: they hold the person's data and sign-ins.
- Jacquard uses the person's subscriptions through official command-line tools. It needs **no paid API key**: do not ask for one.

### 1. Pick the edition (ask the person)

| If the person… | Install | How |
|---|---|---|
| has one Windows/macOS/Linux computer and wants to try it | **Desktop app** (this repository) | section 2A |
| has a NAS, a mini PC or a Linux box that stays on | **Home-server edition**: [jacquard-server](https://github.com/SHuttooo/jacquard-server) | follow that repository's `AGENTS.md` |
| wants the server but without the extras (self-hosted services, Docker lab) | **Server from this repository** | section 2B |

### 2A. Desktop app

1. Check the system: Windows 10+, macOS 13+ or a recent 64-bit Linux, 4 GB of free memory.
2. Install an engine and let the person sign in (step 5).
3. Get the app: a release installer if the repository has one; otherwise build it (needs Node.js 24+ and git):
   ```bash
   git clone https://github.com/SHuttooo/jacquard.git && cd jacquard
   npm install
   npm run dist:linux        # or dist:win, dist:mac; the installer lands in dist/
   ```
4. The person launches the app. On first launch it installs itself in `~/Jacquard` (or `$JACQUARD_HOME`) and shows an account form: the person fills it in.
5. Check: `curl -fsS http://127.0.0.1:7777/healthz` answers `{"ok":true,…}`.

### 2B. Server with Docker (Linux, NAS, WSL2, macOS)

1. **Prerequisites**, check each and stop with a clear message if one is missing:
   ```bash
   docker --version && docker compose version   # Compose v2 is required ("docker-compose" v1 is not enough)
   git --version
   free -g                                      # 4 GB free; disk: about 3 GB for the image
   curl -fsS http://127.0.0.1:7777 >/dev/null && echo "port 7777 is taken"   # must print nothing
   ```
   On Windows, run everything inside WSL2 (Ubuntu), with the clone in the Linux file system (`~/jacquard`), not under `/mnt/c`.
2. **Clone and prepare** (non-interactive, safe to re-run, never overwrites an existing file):
   ```bash
   git clone https://github.com/SHuttooo/jacquard.git && cd jacquard
   JACQUARD_MOTEUR=claude sh scripts/installer.sh --preparer   # claude | codex | antigravity | lmstudio
   ```
   This creates `data/ comptes/ journal/ secrets/ donnees/`, `deploy/docker/.env` and `config/local.yaml`.
3. **Settings**, only if the person wants them, in `deploy/docker/.env`:

   | Variable | Default | Meaning |
   |---|---|---|
   | `PORT` | `7777` | port on 127.0.0.1 |
   | `TZ` | `UTC` | time zone, e.g. `Europe/Paris` |
   | `DOSSIER_DONNEES` | `../../donnees` | the person's files, mounted at `/mnt/donnees` |
   | `NAVIGATEUR` / `DICTEE` | `0` | `1` adds a browser for agents (~400 MB) / local dictation (~200 MB) |
   | `MEMOIRE` / `PROCESSEURS` | `4g` / `2` | container limits |

   Do not edit `PUID`, `PGID` or `BAC_JETON`: the installer filled them in.
4. **Build, create the account, start.** Run `sh scripts/installer.sh` **in a terminal the person controls**: it asks for their name, username and passphrase (10+ characters, typed twice). It then starts three containers: `jacquard`, `jacquard-bac-a-sable` (sandbox, no internet) and `jacquard-journal` (audit log).
5. **Sign in to one subscription**, interactive, done by the person:
   ```bash
   docker exec -it jacquard claude                      # Claude
   docker exec -it jacquard codex login --device-auth   # ChatGPT
   docker exec -it jacquard agy                         # Google AI (only if antigravity was chosen)
   ```
   Local models only: add the LM Studio or Ollama address in `config/local.yaml › fournisseurs`.
6. **Verify**, all must pass:
   ```bash
   curl -fsS http://127.0.0.1:7777/healthz             # {"ok":true,...}
   docker ps --format '{{.Names}} {{.Status}}' | grep jacquard   # 3 containers "Up", jacquard "(healthy)"
   docker logs --tail 50 jacquard                         # no error at the end
   ```
   Then the person opens `http://127.0.0.1:7777` and signs in.
7. **Their folders.** Put files in `donnees/`, then list in `config/local.yaml › racines` the subfolders agents may see, each with a right: `lecture` (read), `ecriture` (read and write, never delete) or `sur_accord` (asks first). Nothing outside `racines` is visible to agents.
8. **Phone access (optional).** On the server: `tailscale serve --bg --https=8444 http://127.0.0.1:7777`, then add the resulting `*.ts.net:8444` host to `config/local.yaml › jacquard › hotes_autorises`.

### Common problems

| Symptom | Cause and fix |
|---|---|
| `docker compose` not found | Compose v1 or no plugin: install the Docker Compose v2 plugin |
| `permission denied` on `/var/run/docker.sock` | user not in the `docker` group: `sudo usermod -aG docker $USER`, then log in again |
| build stops while downloading packages | no internet or a proxy: fix the network, then re-run `sh scripts/installer.sh` |
| `/healthz` never answers | `docker logs jacquard`; often port 7777 taken (change `PORT`) or not enough memory |
| folders owned by root, write errors | wrong `PUID`/`PGID`: put the output of `id -u` / `id -g` in `.env`, then `docker compose -f deploy/docker/docker-compose.yml up -d` |
| an engine shows "not signed in" | step 5 not done, or done in another container: run it again with `docker exec -it jacquard …` |
| "An account is already waiting to be created" | the account was prepared but the server has not restarted: `docker compose -f deploy/docker/docker-compose.yml up -d` |

### Updating and removing

- Server: `git pull && docker compose -f deploy/docker/docker-compose.yml up -d --build`. Settings and data are kept.
- Desktop app: install the new version over the old one.
- Removing: `docker compose -f deploy/docker/docker-compose.yml down`. Only delete the data folders if the person asks for it, after saying what will be lost.

## Working on the code

- Node.js 24+, plain ES modules (`.mjs`), no build step for the server. Start: `npm install && npm start`.
- Tests: `npm test` (all), or one script: `node scripts/test-<name>.mjs`.
- Layout: `server/` (HTTP server, agents, guard), `web/` (interface), `electron/` (desktop app), `prompts/` (agent prompts), `config/` (defaults; `config/local.yaml` is the user's and never committed), `deploy/` (Docker), `scripts/` (install and maintenance), `test/`.
- The guard (`server/garde*.mjs`, `config/regles.yaml`) decides what agents may do. A change that loosens it needs a test showing what stays blocked.
- Never commit secrets, personal data, real paths or addresses. Examples use `example.com`, `100.64.0.0/10` and fictional people.
