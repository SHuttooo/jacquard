# Jacquard architecture

<sub>**English** · [Français](architecture.fr.md)</sub>

```mermaid
flowchart TB
  subgraph Clients
    W[Browser / phone<br/>installable web app]
    E[Desktop app<br/>Electron, Windows, macOS or Linux]
  end
  subgraph Server["Jacquard server (Docker, 127.0.0.1)"]
    S[server/index.mjs<br/>HTTP + live stream]
    C[Coordinator and pilots<br/>projects, threads, verified tasks]
    G[Guard<br/>hook before every tool]
    M[Jacquard MCP<br/>archive, approvals, threads, deliverables…]
    DB[(SQLite + JSONL archive)]
  end
  subgraph Agents["Agents (your subscriptions, launched as-is)"]
    CC[claude -p<br/>Claude Code]
    CX[codex exec<br/>ChatGPT]
    LO[LM Studio / Ollama<br/>local models]
  end
  B[Sandbox<br/>code without internet]
  J[Guard audit log<br/>append-only]
  W & E -->|HTTPS over VPN| S
  S --> C --> CC & CX & LO
  CC & CX -->|every tool call| G
  CC & CX --> M --> DB
  C --> DB
  M --> B
  G --> J
  E -.->|PC commands, under the guard| S
```

## Building blocks

| Block | Role | Code |
|---|---|---|
| Server | HTTP, accounts, sessions, live stream to the interface | `server/index.mjs`, `server/securite.mjs` |
| Coordinator | Files each request into a project, starts and follows threads, reports back | `server/orchestration.mjs`, `server/delegation.mjs`, `prompts/jacquard.md` |
| Providers | Launches Claude Code, Codex, LM Studio, Ollama; automatic fallback on outage or quota | `server/providers/`, `config/fournisseurs.yaml`, `config/regles.yaml` |
| Guard | Refuses or holds any out-of-scope action; the core is read-only for Jacquard itself | `server/garde.mjs`, `config/protege.yaml`, `docs/garde-v2.md` |
| "Waiting for you" cards | Everything that needs your approval or your hand, without blocking the rest | `server/attente.mjs`, `server/accords.mjs` |
| Memory | SQLite database, raw archive, full-text search, import from other AIs | `server/db.mjs`, `server/archive.mjs`, `server/importeurs/` |
| Evolution | Improves Jacquard's code in git worktrees, tests it, proposes going live | `server/auto-amelioration.mjs`, `server/pilote-evolution.mjs`, `server/chantiers.mjs` |
| Deliverables | Office files, PDF, interactive pages, images, diagrams, video | `server/bureautique*.mjs`, `server/atelier*.mjs`, `plugin/skills/` |
| Interface | Plain HTML/JS, no build step, English and French | `web/` |
| Desktop app | Jacquard window + PC runner (open, drop, run under the guard) | `electron/` |

## The path of a request

1. You type (or dictate) in a thread.
2. The coordinator picks the model for the role and the difficulty, and gives it context: who you are, the project's `CONTEXTE.md`, lessons learned.
3. Every agent action goes through the guard: project folder only, dangerous commands refused, nothing sent on your behalf.
4. Long work becomes a thread or a verified task: a second agent checks the result in the files, and Jacquard restarts it if it is not finished.
5. Everything is archived and searchable by agents.

## Desktop app only (no server)

The same server can run inside the desktop app instead of Docker. The installer carries the server code and its dependencies (`scripts/preparer-bureau.mjs`); on first launch `electron/bureau-seul.cjs` copies them to `~/Jacquard` and starts `server/index.mjs` with the Node.js built into Electron. Everything above stays the same, except:

- the browser and the window talk to `127.0.0.1` on the same computer, no VPN needed;
- there is no sandbox container: code that would run there goes through an approval card instead;
- the guard log is a local file, without the separate append-only service.

Updates replace the code in `~/Jacquard` and keep `data/`, `comptes/` and `config/local.yaml`. With `url_bureau` (or `JACQUARD_URL`) set, the app is only a window onto a remote server.

## Where data lives

| Folder | Contents | In git? |
|---|---|---|
| `data/` | database, archive, projects, versions, state | no |
| `comptes/` | Claude / Codex sign-ins, Jacquard secrets | no |
| `journal/` | guard audit log (append-only) | no |
| `secrets/` | tokens between containers | no |
| `donnees/` | your folders, opened to agents according to `racines` | no |
| `config/local.yaml` | settings of your installation | no |

Most internal docs (`docs/garde-v2.md`, `docs/orchestration.md`, …) are still in French.
