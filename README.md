<p align="center"><img src="docs/images/logo.png" width="96" alt=""></p>

<h1 align="center">Jacquard</h1>

<p align="center"><b>Claude, ChatGPT and Gemini working together, for you, at home.</b><br>
Your own AI team on your PC or your NAS: a coordinator that splits your requests into projects,<br>agents that work in parallel (even at night), and a guard that never lets them act on your behalf without your yes.</p>

<p align="center">
<img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-blue">
<img alt="Self-hosted" src="https://img.shields.io/badge/self--hosted-NAS%20%C2%B7%20PC-2ea44f">
<img alt="Engines" src="https://img.shields.io/badge/engines-Claude%20Code%20%C2%B7%20Codex%20%C2%B7%20Gemini%20%C2%B7%20local-8a63d2">
<img alt="No API key" src="https://img.shields.io/badge/API%20key-not%20needed-orange">
<img alt="Status" src="https://img.shields.io/badge/version-1.0%20early-lightgrey">
</p>

<p align="center"><b>English</b> · <a href="README.fr.md">Français</a> · <a href="docs/guide.md">Guide</a> · <a href="AGENTS.md">Install with an AI</a></p>

![Jacquard on desktop: weekly review across projects and threads](docs/images/bureau-sombre.png)

## What it feels like

- *"Give me this week's update on my projects."* One table, every project, what is waiting for you.
- *"Clean up my robot's PID controller and write the report."* A project lead starts two threads in parallel, one writes the code, another engine reviews it, and you get a real `.docx` at the end.
- *"Reply to the club about Saturday."* The email is **drafted, never sent**: a card waits for your click.
- You close your laptop. On the server edition the threads keep going, and your phone shows what finished overnight.

## Download

| System | File | Then |
|---|---|---|
| Windows 10/11 | [`Jacquard-Setup-1.0.0.exe`](https://github.com/SHuttooo/jacquard/releases/latest) | Run it. SmartScreen warns because the installer is not signed yet: *More info › Run anyway*. |
| Ubuntu / Debian | [`jacquard_1.0.0_amd64.deb`](https://github.com/SHuttooo/jacquard/releases/latest) | `sudo apt install ./jacquard_1.0.0_amd64.deb` |
| Any Linux | [`Jacquard-1.0.0.AppImage`](https://github.com/SHuttooo/jacquard/releases/latest) | `chmod +x Jacquard-1.0.0.AppImage` then run it. |

Then sign in once to the command-line tool of your subscription (`claude`, `codex login` or `agy`), open Jacquard and create your account. Everything stays in `~/Jacquard`.

## Or try it in 3 commands (Docker)

```bash
git clone https://github.com/SHuttooo/jacquard.git && cd jacquard
sh scripts/installer.sh            # Docker: folders, settings, your account, start
docker exec -it jacquard claude      # sign in once with your subscription (or: codex login --device-auth, agy)
```

Open `http://127.0.0.1:7777`. Prefer a desktop app, a NAS, or letting your AI assistant do it? See [Quick install](#quick-install), the [home-server edition](https://github.com/SHuttooo/jacquard-server) or [AGENTS.md](AGENTS.md).

## Why Jacquard

Most agent harnesses are built for one job (writing code) and one vendor. Jacquard is built to be **your** assistant: it runs on your own machine or home server, works with the AI subscriptions you already pay for, and gets better at helping you over time.

- **One orchestrator, many project leads.** A general coordinator receives every request, then hands each project to its own lead agent, which spawns specialists. Every agent and sub-agent is visible in the Threads panel.
- **One toolset, every engine.** About 140 built-in MCP tools (files and shell, sub-threads, workflows, memory, approval cards, Gmail/Calendar/Drive/Sheets, PC and browser control, home-server services, media and office tools), loaded on demand like Claude Code's tool search. The same catalogue is given to Claude, Codex, Gemini and local models, behind the same guard, so a Codex or Gemini thread gets a harness close to Claude Code's.
- **Engines are interchangeable.** Claude (Claude Code), ChatGPT (Codex) and Gemini (Antigravity) are driven through their official CLIs and your existing subscriptions, plus local models (LM Studio, Ollama). No pay-per-token API. Each task is routed by size and type; if an engine lacks a capability or its quota runs out, work moves to a capable engine and Jacquard tells you which.
- **Several AIs on the same job.** Important changes can be written by one engine and reviewed by another, to get the best of each.
- **Roles you can change per project.** A library of roles (coordinator, project lead, coder, planner, reviewer, auditor…) in plain YAML files; each project can override or add roles, sub-projects inherit them, and a composed role never gets more rights than its base. The provider layer then picks the engine.
- **Your memory stays home.** A global profile plus a memory per project, stored as plain files on your disk. Facts can be marked by sensitivity level; the most private level is closed by default and opened only when you say yes. Conversations from other assistants can be imported and searched.
- **Lives on your server, reachable everywhere.** Runs 24/7 on a NAS or home server (server edition) or on a single PC (desktop edition), with a mobile web app and push notifications.
- **A guard outside the model.** Any action that leaves your machine (email, post, payment…) needs your explicit click or sentence. The guard and protected files are enforced by the harness, not by the prompt, and the agent cannot edit them.
- **Real deliverables.** Word, Excel, PowerPoint, PDF, LaTeX, interactive pages, diagrams, each checked against a rendered preview before it reaches you.
- **Self-improvement, in progress.** Every error or refused action becomes a ticket for *Jacquard Evolution*, which prepares fixes on a sandbox branch, runs the tests, has them reviewed by another engine and ships green batches with automatic rollback. The loop works end to end but is **not yet autonomous**: today a human still checks most batches.

| | Jacquard | Claude Code | Codex | Antigravity | Hermes Agent | OpenClaw |
|---|---|---|---|---|---|---|
| Several vendors' models, via subscriptions | ✅ | — | — | partly | API keys | API keys |
| Same toolset and guard for every engine | ✅ | — | — | partly | ✅ (API) | ✅ (API) |
| Falls back to a capable engine when a tool is missing | ✅ | — | — | — | — | partly |
| Coordinator + per-project leads | ✅ | partly | partly | partly | partly | partly |
| Runs 24/7 on your own server | ✅ | partly | partly | partly | ✅ | ✅ |
| Long-term user memory, stored locally | ✅ | per repo | per machine | not documented | ✅ | ✅ |
| Improves its own code | in progress | — | — | — | skills only | — |
| Guard enforced outside the model | ✅ | ✅ | ✅ | partly | partly | partly |

Jacquard is not trying to beat Claude Code or Codex at raw coding: it uses them. It tries to be the layer that makes them work together, for one person, at home.

<p align="center"><img src="docs/images/bureau-clair.png" width="62%" alt="A work thread in the light theme, with a diagram"> <img src="docs/images/telephone.png" width="22%" alt="Jacquard on a phone"></p>

<sub>Screenshots taken on a demo instance filled with fictional data (`node scripts/demo-captures.mjs`).</sub>

## Two editions, one code base

| | **Jacquard** (this repository) | **[Jacquard Server](https://github.com/SHuttooo/jacquard-server)** |
|---|---|---|
| Runs on | your Windows or Linux PC | Docker on a NAS, mini PC or Linux box |
| Install | one installer | `./install.sh` |
| Available | while your computer is on | always, also from your phone |
| Extras | | sandbox for agent code, self-hosted services (Immich, Paperless, Jellyfin…), NAS guides |

This repository is also the **core**: all the code lives here; the server edition installs a pinned version of it.

## Architecture

```
 Phone / browser / desktop app (Electron)
                │  HTTPS (Tailscale or local network)
                ▼
 ┌──────────── Jacquard server (Node 24, Docker) ──────────────┐
 │  coordinator · projects · threads · verified tasks         │
 │  guard (hook before every tool) · append-only audit log    │
 │  SQLite + JSONL archive · Jacquard MCP server                │
 └──────┬──────────────┬──────────────┬──────────────┬────────┘
        ▼              ▼              ▼              ▼
   claude -p      codex exec     LM Studio /      sandbox
   (Claude Code)  (ChatGPT)      Ollama (PC)    (no internet)
```

Two ways to run it:

- **Desktop app only**: one installer for Windows, macOS or Linux. The app carries the server and runs it on your computer. Nothing else to set up; Jacquard works while the computer is on.
- **Server**: an always-on machine (a NAS with Docker, a mini PC, any Linux box), reachable from your phone. A PC is then optional: it brings a GPU for local models and dictation, and the desktop app lets Jacquard open files or run commands on it, always under the guard and only when you ask.

More: [docs/architecture.md](docs/architecture.md) · [docs/installation.md](docs/installation.md)

## Quick install

In every case you need one engine: a Claude, ChatGPT or Google AI subscription, or local models (see [Engines](#engines)).

**On your computer only (no server).** Install the app for your system from the Releases page, or build it with `npm install && npm run dist:win` (`dist:mac`, `dist:linux`). Install the command-line tool of your subscription and sign in once (`claude`, `codex login` or `agy`), or start LM Studio. Start Jacquard: it sets itself up in `~/Jacquard` and asks you to create your account.

**On a server (NAS, Docker).** Use the [home-server edition](https://github.com/SHuttooo/jacquard-server): `git clone` it and run `./install.sh`. To run this core alone with Docker instead (Compose and 4 GB of free memory):

```bash
git clone https://github.com/SHuttooo/jacquard.git && cd jacquard
sh scripts/installer.sh            # folders, settings, main engine, admin account, start
docker exec -it jacquard claude      # sign in once (or: codex login --device-auth, agy)
```

Then open `http://127.0.0.1:7777` and sign in with the account the installer created. Full guide, Windows and Linux, phone access: [docs/installation.md](docs/installation.md).

From source, without Docker: `npm install && npm start` (Node 24 or later), or `npm run desktop` for the desktop window.

## Engines

Jacquard does not need Claude Code: it works with whichever engine you have, and you pick the one it uses first (the **main engine**) when you install it or later in Settings › General. "Auto" takes the first installed one. Every other installed engine stays as a fallback when a quota runs out.

| Engine | Subscription | What agents can do today |
|---|---|---|
| Claude Code | Claude | everything: Jacquard tools (threads, files, approvals, deliverables), each action checked by the guard |
| Antigravity | Google AI | Jacquard tools through its file server, under the guard. Off until you pick it (see the note on Google's terms below) |
| Codex | ChatGPT | Jacquard tools through its MCP server, under the guard |
| Mistral Vibe | Le Chat Pro | on the way |
| LM Studio, Ollama | none (local) | a reduced set of Jacquard tools; the only engines allowed for sensitive projects |

Agents only get your folders (`racines`) through an engine that runs under the guard: Claude Code, Antigravity or a local model.

## Configuration

Everything specific to your installation lives in files that git ignores:

| File | What it holds |
|---|---|
| `config/local.yaml` | your folders ("roots") and their rights, data paths, machine addresses, providers, interface language |
| `deploy/docker/.env` | Jacquard folder, your data folder, user, tokens |
| `config/machines/*.yaml` | machine profiles (NAS, Windows PC, Linux PC) and path translation between them |
| `config/fournisseurs.yaml` | available models and how to launch them |
| `config/regles.yaml` | which model for which role, and the guard rules |

## Security

- The server only listens on `127.0.0.1`; remote access goes through Tailscale (or another VPN). No port is opened to the internet.
- Unprivileged containers, seccomp profile, memory and process limits; agent code runs in a sandbox without internet.
- The guard (`server/garde.mjs`, `config/protege.yaml`) refuses anything outside the project's scope, dangerous commands and reading secrets; anything sensitive becomes a "Waiting for you" card.
- The guard's decisions go to an append-only log run as a separate service.

See [SECURITY.md](SECURITY.md) to report a vulnerability.

## Honest limits

- **Young project, born in French.** Built and tested by one person on a NAS and a Windows PC; Linux is supported but less battle-tested. The interface and the main docs are in English (French available); source code identifiers, agent prompts and some internal docs are still in French.
- **Provider terms.** Using your own Claude subscription through Claude Code for yourself is intended use; offering Jacquard to other people requires an API key in their name. Signing in to Google through Antigravity from a third-party tool goes against Google's terms: it stays **off until you pick it yourself** as your main engine (installer or Settings), at your own risk; an AI Studio key is the safe way to use Gemini.
- Self-improvement ("Evolution") is experimental: it proposes and tests, you decide what goes live.
- **Desktop-only mode is new.** Tested on Linux; the Windows and macOS installers are built the same way but not yet tried on real machines, and they are not signed (your system will warn you on first launch).
- Several features (dictation, local models, media workshop) need extra hardware or services; they switch themselves off cleanly when missing.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Tests: `npm test` (server) and `npm run test:ui` (interface, Playwright).

## License

Dual-licensed:

- **[AGPL-3.0](LICENSE)** for everyone: you may use, modify and redistribute Jacquard, but a modified version offered to others (including over a network) must publish its source under the same license.
- **Commercial license available** to embed Jacquard in a closed product or service, or for an assisted installation: contact the author through their GitHub profile.

Bundled third-party libraries: Mermaid (MIT), KaTeX (MIT); see [THIRD_PARTY.md](THIRD_PARTY.md).
