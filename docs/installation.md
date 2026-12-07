# Installing Jacquard

<sub>**English** · [Français](installation.fr.md)</sub>

Jacquard can run in two ways. Pick the one that fits; you can move from one to the other later (your data is a folder you can copy).

| | **Desktop app only** | **Server (NAS, Docker)** |
|---|---|---|
| For | trying Jacquard, or one computer you use every day | an always-on machine you reach from anywhere |
| You need | Windows, macOS or Linux, and one engine: Claude, ChatGPT or Google AI subscription, or local models | Docker, 4 GB of free memory, a subscription |
| Install | one installer, nothing else | `sh scripts/installer.sh` |
| Jacquard works | while your computer is on | all the time; agents keep working at night |
| Phone access | no (or through Tailscale while the computer is on) | yes, through Tailscale |
| Code sandbox without internet, separate audit log | no: commands that would run there ask for your approval | yes |

## Option A: desktop app only (no server)

The app carries the whole Jacquard server and runs it on your computer, on its own built-in Node.js. Nothing else to install but the command-line tool of your subscription.

1. **Get the app.** Download the installer for your system from the repository's Releases page (`Jacquard-Setup-x.y.z.exe`, `Jacquard-x.y.z.dmg`, `Jacquard-x.y.z.AppImage` or `.deb`), or build it yourself:

   ```bash
   git clone https://github.com/SHuttooo/jacquard.git && cd jacquard
   npm install
   npm run dist:win      # or dist:mac, dist:linux  →  installer in dist/
   ```

   Building needs Node 24 or later; the installed app does not. The installers are not signed yet: Windows SmartScreen and macOS Gatekeeper will warn you (macOS: right-click the app, then Open).

2. **Install at least one engine and sign in, once**, in a terminal. Any of them is enough; Jacquard uses the ones it finds:
   - Claude: install [Claude Code](https://docs.anthropic.com/en/docs/claude-code) following its official guide, then run `claude` and sign in to your Claude account.
   - ChatGPT: install the Codex CLI, then `codex login`.
   - Google AI: install the Antigravity CLI, run `agy` and sign in, then pick it as main engine in Settings › General (read the note on Google's terms in the README first).
   - Local models: LM Studio or Ollama on the same computer are found by themselves.

   Your **main engine** (the one used first) is "Auto" by default: Claude Code if installed, else Codex, else local models. Antigravity is only used once you pick it. Change it in Settings › General.

3. **Start Jacquard.** On first launch the app installs Jacquard in a `Jacquard` folder in your home folder (`C:\Users\you\Jacquard`, `/Users/you/Jacquard`, `/home/you/Jacquard`), starts it and opens the window. Create your administrator account (name, username, passphrase of 10 characters or more) and you are in.

Where things are:

- `~/Jacquard/data/`: your database, conversation archive and projects. Back this folder up.
- `~/Jacquard/config/local.yaml`: your settings (language, folders agents may see, providers). Updates never overwrite it.
- The app lives in the system tray (menu bar on macOS): closing the window keeps Jacquard running; **Quit** stops it.
- To use another folder, set the `JACQUARD_HOME` environment variable before starting the app.

Updating: install the new version over the old one. On its next start the app replaces the code in `~/Jacquard` and keeps `data/`, `comptes/` and `config/local.yaml`.

Already have Jacquard on a server? Put `url_bureau: https://your-server.your-tailnet.ts.net:8444` in `~/Jacquard/config/local.yaml` (or set `JACQUARD_URL`): the app then becomes a window onto that server and runs nothing locally.

## Option B: server (NAS, mini PC, Linux box)

Jacquard runs as a small server on an always-on machine. You use it from a browser, your phone or the desktop app.

> The [home-server edition](https://github.com/SHuttooo/jacquard-server) wraps the steps below in one `./install.sh`, pins a tested version of this core, and adds self-hosted services and NAS guides. Use it unless you want to run the core by hand.

### What you need

- **Docker** with Compose v2 (Docker Engine on Linux, Docker Desktop on Windows or macOS, or your NAS's Docker app).
- **One engine** at least: a Claude (Claude Code), ChatGPT (Codex) or Google AI (Antigravity) subscription, or local models (LM Studio, Ollama). The installer asks which one Jacquard uses first; Claude Code and Codex are in the image, Antigravity is added if you pick it.
- 4 GB of free memory and about 3 GB of disk for the image.

### 1. Install (Linux, NAS, WSL2, macOS)

```bash
git clone https://github.com/SHuttooo/jacquard.git
cd jacquard
sh scripts/installer.sh
```

The installer never replaces an existing file, so it is safe to run again. It:

1. checks Docker and Compose;
2. creates the folders `data/` (database, archive, projects), `comptes/` (subscription sign-ins), `journal/` (audit log), `secrets/` and `donnees/` (your files);
3. writes `deploy/docker/.env` (your user, a random sandbox token) and `config/local.yaml`;
4. creates the audit log tokens in `secrets/`;
5. builds the image, asks for your administrator account, and starts three containers: `jacquard`, `jacquard-bac-a-sable` (code execution without internet) and `jacquard-journal` (append-only log).

To prepare without starting: `sh scripts/installer.sh --preparer`.

#### On Windows

Install Docker Desktop (WSL2 engine), then in a **WSL** terminal (Ubuntu) run the same commands. Clone the repository inside the Linux file system (`~/jacquard`), not under `C:\`, for good performance.

### 2. Connect your subscriptions (once)

```bash
docker exec -it jacquard claude                      # Claude
docker exec -it jacquard codex login --device-auth   # ChatGPT
docker exec -it jacquard agy                         # Google AI (if you picked Antigravity)
```

One is enough. The main engine can be changed any time in Settings › General (or `config/local.yaml › jacquard › moteur_principal`).

Sign-ins are kept in `comptes/`, outside the repository. Jacquard launches these tools as they are, with your account: it uses no paid API key.

### 3. First start

The installer asked for your name, a username and a passphrase (at least 10 characters): that is your administrator account. Open `http://127.0.0.1:7777` and sign in. Then:

- **Who you are**: write a few lines in `data/suivi/profil.md`; they are given to agents (except in an incognito thread).
- **Your folders**: put them in `donnees/` (or point `DOSSIER_DONNEES` in `deploy/docker/.env` to an existing folder), then list in `config/local.yaml › racines` the ones agents may see, with their right:
  - `lecture`: agents can read;
  - `ecriture`: they can read and write (never delete; a copy is kept before every change);
  - `sur_accord`: they see the names; reading a file asks for your approval.
- **Language**: `config/local.yaml › jacquard › langue` is `en` or `fr` (interface and agent replies). Each user can also switch it in Settings.
- Restart after changing `.env`: `docker compose -f deploy/docker/docker-compose.yml up -d`. Most settings in `config/local.yaml` are reloaded live.

### 4. From your phone (optional)

Jacquard only listens on `127.0.0.1`: nothing is opened on the network. The simplest way to reach it from elsewhere is [Tailscale](https://tailscale.com) on the server:

```bash
tailscale serve --bg --https=8444 http://127.0.0.1:7777
```

Add the resulting address (`my-server.my-tailnet.ts.net:8444`) to `config/local.yaml › jacquard › hotes_autorises`, then open it on your phone and choose "Add to Home screen".

Do not expose Jacquard directly to the internet.

### 5. A PC (optional)

A PC (Windows or Linux) on your network can bring:

- **local models**: LM Studio or Ollama, declared in `config/local.yaml › fournisseurs` (the PC's address);
- **fast dictation** on its GPU (`scripts/pc-whisper.ps1`, then `WHISPER_URL` in `.env`);
- **the desktop app** (Electron): `npm install` then `npm run desktop`, or a Windows installer with `npm run dist`. It lets Jacquard open a file or run a command on that PC, always under the guard and only when you ask.

Machine profiles and path translation between machines live in `config/machines/` (`pc-windows.yaml`, `pc-ubuntu.yaml`, `nas.yaml`).

### From source, without Docker

Node 24 or later:

```bash
npm install
npm start          # http://127.0.0.1:7777
```

Without Docker there is no sandbox and no separate audit log (same as the desktop app). `npm run desktop` opens the same thing in the desktop window.

## Update

Desktop app: install the new version over the old one (see Option A). Server:

```bash
git pull
docker compose -f deploy/docker/docker-compose.yml up -d --build
```

## Uninstall

Desktop app: uninstall it like any app, then delete `~/Jacquard` if you want to erase your data. Server:

```bash
docker compose -f deploy/docker/docker-compose.yml down
```

Your data stays in `data/`, `comptes/`, `journal/` and `donnees/`; delete those folders yourself if you want to erase everything.

## Troubleshooting

- Desktop app that does not start: the error box gives the reason and the Jacquard folder. Start it from a terminal to see the server log (`Jacquard.exe`, `/Applications/Jacquard.app/Contents/MacOS/Jacquard`, `./Jacquard-x.y.z.AppImage`). Port 7777 must be free.
- An engine shown as not signed in: run its sign-in once in a terminal (`claude`, `codex login`, `agy`), then restart the server from the tray menu.
- "No engine installed" in Settings › General: install one of the engines above, or start LM Studio.

- `docker logs jacquard`: server log.
- `curl http://127.0.0.1:7777/healthz`: health check.
- A provider greyed out in the model picker: it is not signed in (step 2) or its quota is used up; Jacquard switches to another one by itself.
