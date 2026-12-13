# Jacquard principles

<sub>Status: draft for review, December 2026. This page is the single place for the ideas behind Jacquard. When code, a prompt or another doc disagrees with it, either the code is wrong or this page must change: never leave the two apart.</sub>

Jacquard is a personal assistant harness. It runs on your own server or PC, drives the official tools of the AI subscriptions you already pay for (Claude Code, Codex, Antigravity, local models), keeps your whole context so you never explain yourself twice, and improves its own code. It does not try to be a better model or a better coding agent than the ones it drives: it tries to be the layer that makes them reliable, safe and useful for one person's whole life, work and personal.

Every principle below says **what** we believe, **why**, and **how it is enforced**. A principle that is only written in a prompt is a wish, not a principle. Each one is tagged:

- **Enforced**: code checks it today.
- **Partial**: code exists but has known gaps.
- **Target**: decided, not built yet.

---

## 1. Architecture

### 1.1 Jacquard drives tools; it is not a model
Jacquard launches the vendors' own command-line agents (`claude`, `codex`, `agy`) and local servers (LM Studio, Ollama) exactly as a person would, gives them the right context, watches them and keeps everything.
*Why:* the vendors improve their agents every week; we inherit that for free and spend our effort on what they do not do.
*How:* `server/providers/`, one adapter per engine. **Enforced.**

### 1.2 Subscriptions only, never a pay-per-token API
Models are reached through the user's existing subscriptions (and local GPUs). No API key that bills per token, no payment method anywhere in the harness.
*Why:* predictable cost; a runaway agent can burn quota, never money.
*How:* providers only know CLI sign-ins; there is no billing code. **Enforced.**

### 1.3 The server is the home; devices only add capabilities
Everything that matters (state, memory, projects, history, scheduling) lives on one server: a home NAS in the server edition, the PC itself in the desktop edition. A PC, laptop or phone that connects adds capabilities (GPU, desktop apps, a browser, a screen, a microphone) but never holds the only copy of anything. Changing or losing a PC breaks nothing. Several devices can be paired at once.
*Why:* the user moves between a desktop, a laptop and a phone; work must continue when any of them is off.
*How:* server edition + paired PC runners. **Partial:** some settings still live per device; several paired PCs at once is **Target**.

### 1.4 Plumbing is code, not a language model
Deciding *what* to do is the model's job. Deciding *when* to start, retry, resume, stop, time out or roll back is the harness's job, done by deterministic code with its state in the database. No LLM runs a loop, polls, or judges whether another process is alive.
*Why:* every reliability failure we have measured came from a belief held in memory or delegated to a model instead of being recorded and checked. Orca, Claude Code and Codex all keep this in code.
*How:* one persistent scheduler (a table of due events) and one task registry in SQLite. **Partial:** the scheduler exists; several modules still keep their own timers and retries.

### 1.5 Silence proves nothing
A process, a turn or a device is *running* only while it proves it is (heartbeat, event, exit code). Every stop has a type: `exited` (with a code), `lost` (no proof of life), `unverifiable`. "No news" is never shown as success, and "failed" is never shown for something that was only interrupted.
*How:* typed run states + UI colours (section 6). **Partial.**

### 1.6 Engines are driven through their official protocol
When an engine offers a structured protocol (Codex `app-server` JSON-RPC, Claude Code hooks and stream JSON), Jacquard uses it instead of parsing a terminal. One typed adapter per engine declares what it can do (tools, images, web, sandbox, resume) so routing never guesses.
**Partial:** Claude via hooks is enforced; Codex app-server is being wired in (currently falls back to `codex exec`).

### 1.7 One source of truth per fact
Each fact has one owner: run state in the database, settings in one versioned file with a schema and a lock, engine availability in one registry. Nothing is written in two places "to be safe".
*Why:* the reliability audit counted one settings file written by 24 modules and five modules each deciding whether an engine was available.
**Target** (versioned settings) / **Partial** (engine registry).

### 1.8 One isolated workspace per job
Each piece of work gets its own git worktree, and code runs in a throw-away container or sandbox scoped to that job, without network unless granted, without access to secrets or the most private data.
*Why:* parallel agents must not trample each other, and security is easier to prove by what is *not mounted* than by reading commands.
**Partial:** worktrees per work item exist; a fresh container per turn is **Target**.

### 1.9 Long work survives restarts
A turn interrupted by a restart, an update or a crash resumes where it was, with the effects it already had recorded (a step journal), so an action with an outside effect is never done twice.
**Partial:** step journal exists; resuming every engine mid-turn is not proven.

---

## 2. People and their data

### 2.1 Everything is scoped to a person
Jacquard serves **people**, and the person is a variable, never a constant. Each account has its own assistant: profile, memory, projects, threads, connectors, data roots and approvals, invisible to other accounts on the same server. Two people in a household can share one server and never see each other's data. Nothing in code or prompts may name a specific person.
*How:* accounts and per-account projects exist. **Partial:** some data roots (the profile, the life journal) are still configured once per installation instead of once per person; they must move under the person's own root.

### 2.2 Three layers of data
For each person:
- **Raw** — every conversation, message and log, append-only. Agents read it; nobody rewrites it.
- **Journal** — what we know about the person, dated and with its source, built from the raw layer. Never raw text.
- **Work** — projects, documents, files the person works on.

*Why:* a fact without a source cannot be trusted or corrected; raw data that can be edited cannot be trusted at all.

### 2.3 Sensitivity levels
Facts carry a level. **N1** ordinary, **N2** personal (readable by the engines the person has chosen), **N3** private (health, intimacy, exact amounts…): stored in a separate closed area, opened only for one request when the person says yes, and every opening is logged.
*How:* the guard closes the N3 area to shell and file tools; a dedicated tool reads one fact on approval. **Enforced.**

### 2.4 Memory with provenance, routed by code
There is one global profile per person and one memory per project. Code (not the model) decides where a new fact goes. Every remembered fact keeps where it came from and when. "Forget X" is honoured after the person ticks what to remove. Contradictions are flagged, not silently overwritten.
**Partial:** routing and forgetting exist; provenance on every fact is **Target**.

### 2.5 Open formats
Memory is Markdown and YAML on disk, state is SQLite, history is git. A person can leave Jacquard with everything, readable without Jacquard.

### 2.6 Nothing is ever deleted that cannot be restored
Backups and the password vault cannot be deleted or edited by any agent, even with approval. Other deletions go to a recycle area first.

---

## 3. Conversations and agents

### 3.1 Three levels, one assistant
Jacquard has three conversation levels. They share one memory and one set of tools; they differ in audience and tone.

| Level | For | Talks like |
|---|---|---|
| **The assistant** (top) | the person's life: questions, errands, messages, what's new | a person, by voice first, short and plain |
| **The main conversation** (one per person) | building and steering: projects, decisions, the harness itself | a colleague, precise, can be technical |
| **Project threads and sub-threads** | doing the work | specialists, reporting to their project lead |

The assistant sits on top. It reads everything below (threads, mail, messages, calendars, the main conversation) and turns developer-level reports into plain language: "the update failed and rolled back, nothing lost" rather than a stack trace. It can hand any request down to the main conversation or a project, and bring answers back up. It is the equivalent, for Jacquard, of the always-on personal agents released this autumn (OpenAI's Dots, Meta's Muse), but with access to *everything* the person has opened to Jacquard, and running at home.
**Target** (voice-first top assistant). The main conversation and project threads exist.

### 3.2 Coordinator, project leads, specialists
The main conversation has a coordinator. Each project has one lead (the *Pilot*), which can start specialists and sub-leads for a domain. Each project keeps an `ARCHITECTURE.md` (who leads, who does what, rules) that every agent reads and the lead keeps current. Agents ask for a **role**, never for a model; the provider layer picks the engine.
**Enforced** (roles, Pilots). `ARCHITECTURE.md` per project is **Partial**.

### 3.3 Every agent is visible
Any agent or sub-agent working for the person appears in the Threads panel, with its role, engine, exact model and state. Nothing works in the dark.

### 3.4 Each person's threads are theirs
Threads belong to one person. A project shared between people is a deliberate, visible choice, never a default.

### 3.5 A short request is enough
The person should never have to write a spec. Jacquard frames the request itself (goal, context, done-when), from memory and the project, and asks only what it cannot infer.

### 3.6 The conversation is the canvas
Anything an agent makes (a page, a chart, a diagram, an animation, a PDF, maths, a rendered script) is shown inside the conversation at its real height, editable in place, with nothing technical in the way.

### 3.7 Proactive, read-only by default
A watcher runs in the background: it reads incoming mail, messages and conversations, checks the state of projects and of Jacquard itself, and prepares a short check-up (what's new, what needs you, what went wrong). It *proposes*; any action still needs the person (see 4.1). Connections to outside services use official channels only (official APIs, bots, exports), never scraping the person's logged-in accounts.
**Partial:** watcher, morning point and mail summaries exist; the unified check-up is **Target**.

---

## 4. Safety: the guard and approvals

### 4.1 Outside effects need the person, enforced outside the model
Any action with an effect outside the person's machines (sending a mail or message, posting, publishing, paying, deleting at scale, pushing code to a public place) needs an explicit yes from the person: a click on the draft or a sentence they wrote in that thread. The check lives in the harness (a hook before every tool call), not in the prompt. **Text produced by a model never counts as approval**, including text claiming to relay one.
**Enforced.**

### 4.2 Ask only for what matters, grouped, without blocking
Reversible work goes ahead without asking. Only irreversible *and* serious steps wait for the person, grouped on one card, while everything else keeps moving. Nobody likes an avalanche of yes/no questions.
Modes make this explicit: **Plan** (read only), **Ask**, **Classic** (default: does everything reversible alone), **Turbo** (almost everything, still never the absolute limits below).

### 4.3 Absolute limits
Even in Turbo and even with approval, no agent may: read secrets, edit the guard or the protected list, delete backups or the password vault, reach any payment method, use the person's Google account through a browser session, delete from the raw or journal layers, force-push.

### 4.4 The core is protected
The guard, the protected-files list and the deployment gate form the **core**. Agents cannot edit it. A core change needs the person's written sentence naming that change, and is reviewed by a second engine. Core changes are batched (one card a week) so they do not become a stream of interruptions.

### 4.5 Isolation before inspection
The preferred way to make an agent safe is to not give it the dangerous thing (no secrets mounted, no private area mounted, no network in the sandbox), rather than to read every command and guess. Reading commands produces false refusals that block the person; isolation does not.
**Partial:** the guard still relies heavily on command patterns (it has hundreds of them); moving the weight to isolation is **Target**.

### 4.6 Outside skills: keep the method, never the code
Skills and plugins found online are often booby-trapped (in the largest public marketplace, about one skill in eight was found malicious in early 2026). Jacquard never installs or runs an outside skill as is: the method is rewritten by us, without scripts, links or commands, with its source noted.

---

## 5. Engines and quotas

### 5.1 Same tools for every engine
Claude, Codex, Gemini and local models get the same tool catalogue, behind the same guard. If an engine cannot do something (no image input, no web), the task moves to one that can, and Jacquard says so.

### 5.2 Never degrade silently
If a review, a test or a step is skipped (quota, outage), the person is told and the work moves to another engine. A thread keeps its engine unless that engine's quota is really exhausted; no ping-pong between engines.

### 5.3 Route by role and size
A rule table maps each role and task size to an engine and an effort level. When nothing more specific applies, the default is the allowed engine with the most quota left, unless the person named one; every default can be changed. Light models do light work (sorting, reading, summaries); big models only where they change the result. The exact model behind every answer is recorded and shown.

### 5.4 Several AIs on important work
Important changes are written by one engine and reviewed by another vendor's engine, with a reduced context to keep cost down. Never a model reviewing its own work.

### 5.5 No artificial budget on top of the agent
Jacquard sets no token budget that stops useful work. It keeps quota reserves by task importance (so a simple task never eats the last 10 % needed by a hard one) and a single safety net against real runaways.

---

## 6. Self-improvement

### 6.1 Every error is a ticket
Every error, crash or guard refusal becomes a ticket for **Jacquard Evolution**, the built-in agent that improves Jacquard.

### 6.2 Fix the class, not the case
A correction is a change to Jacquard's code or rules that works for every project, never a one-off instruction to an agent for today's case.

### 6.3 Proof is real use
A change is proven by **golden paths**: a short list of real end-to-end journeys (start a thread, use a tool, survive a restart, stop, resume, approve, roll back) run on real engines in the background, not by unit tests alone and not by a model saying "done".

### 6.4 Green ships itself, with a way back
A batch that passes its golden paths and health checks goes live without asking, and rolls back automatically if health drops. The person is told afterwards. Only the core (4.4) and outside effects (4.1) wait for them. Ready batches are integrated together, not one by one.

### 6.5 Competition, judged by the person
Skills, prompts, tools and engines compete; the person's satisfaction (one to five stars) is the judge.

### 6.6 Evolution is the goal; outside agents are the bootstrap
The end state is that Jacquard improves itself through Evolution. Until Evolution is reliable, an outside coding agent (Claude Code or Codex CLI) leads the work: it hands tasks to Jacquard's own agents wherever they can do them, watches the result, and does the work itself when they fail too often. Same rules either way: real-use proof, one author, no personal data, automatic rollback.

---

## 7. Experience

- **Never stuck.** Jacquard must never sit waiting without saying on what, and a stopped thing must say why and how to restart it.
- **Simple, calm, readable.** Plain words, large enough text, technical details folded away. The sobriety of Claude Code, the modularity of VS Code (panels and tabs you arrange), Jacquard's own functions on top.
- **One colour language for state, everywhere:** waiting for you = yellow, running = blinking blue, idle or done = grey, paused by quota = violet, interrupted = grey "Interrupted", red = real failures only.
- **Invisible on the PC.** Jacquard never opens a console window. Heavy work (builds, test suites) may use the PC to go faster, hidden, at low priority, and steps aside when the person needs the machine; the server stays the source of truth.
- **Everywhere.** Desktop app (Windows, Linux), browser, installable phone app with notifications, and voice.

---

## 8. Reliability: where Jacquard stands (December 2026)

Jacquard is **ahead on functions and behind on solidity**. An internal audit of version 1.1.0 scored Jacquard 1.3 / 3 on reliability against 2.6 for Claude Code, last or tied on 10 of 12 axes. A second audit against Orca (an open-source agent workstation) found Orca ahead on 9 of 14 axes, all of them plumbing: engine control, orchestration, stop/resume, testing, isolation, maintenance. Jacquard was ahead on safety, personal life, independence from any vendor and self-improvement.

The root causes, all addressed by the principles above:

| Cause | Principle |
|---|---|
| Beliefs kept in memory with no proof of life | 1.4, 1.5 |
| No single scheduler; many independent retry loops | 1.4 |
| Settings written by many modules, no schema or lock | 1.7 |
| Guard and runner not packaged; commands not idempotent | 4.5, 1.9 |
| Process life cycle (waiting on the wrong event, orphans) | 1.5 |
| Errors swallowed (hundreds of empty `catch`) | 1.5, 6.1 |
| Patches and memory without provenance | 2.4, 6.2 |
| NAS ↔ PC protocol without version or safe replay | 1.3, 1.9 |

**Goal (set December 2026): reliability 2.5 / 3**, with these six axes solid (✅ in the table below) and proven by golden paths, not by reading code: resume after a crash, a stop that really stops, state and scheduler in the database, sandbox by default, tests that block a release, self-improvement.

The current plan (from those audits) in order: emergency stop that really stops → CI and a fault bench *before* refactors → engines through official protocols with typed adapters → persistent scheduler and task registry → versioned settings → packaged guard and runner → golden paths as the only gate.

### How the main harnesses compare on reliability

Ratings: ✅ solid · ◐ partial · — missing. Sources at the end. Jacquard's line reflects the 1.1.0 audit plus work in progress.

| | Jacquard | Claude Code | Codex | Orca | OpenClaw | Hermes Agent | Dots (OpenAI) / Muse (Meta) |
|---|---|---|---|---|---|---|---|
| Kind | personal harness over others | coding agent | coding agent | workstation over others | personal agent gateway | personal + coding agent | hosted personal agents |
| Resume after crash / restart | ◐ | ✅ (resume, rewind, workflows resume) | ✅ (`exec resume` keeps sandbox) | ✅ (typed run states, receipts) | ◐ | ◐ | ✅ (hosted) |
| Stop that really stops | ◐ | ✅ | ✅ | ✅ | ◐ | ◐ | ✅ |
| Scheduler / state in a database | ◐ | ✅ | ✅ | ✅ (SQLite, event-driven) | ◐ | ✅ (SQLite sessions) | ✅ |
| Sandbox by default | ◐ (code sandbox, guard) | opt-in (`/sandbox`) | ✅ | — (full access by default) | — | ◐ | hosted |
| Checkpoints / undo | ✅ (git per project, per-reply copies) | ✅ | ◐ | ✅ (worktrees) | — | ✅ (`/rollback`) | — |
| Automated tests gate releases | — (CI runs no tests yet) | ✅ | ✅ | ✅ (thousands of tests, many CI jobs) | ◐ | ◐ | ✅ |
| Approval enforced outside the model | ✅ | ✅ | ✅ | ◐ | ◐ | ◐ | ✅ (often too many prompts) |
| Supply-chain safety of skills | ✅ (rewrite only) | ◐ | ◐ | ◐ | — (malicious skills found in its marketplace) | ◐ | ✅ (closed) |
| Several vendors' engines | ✅ (subscriptions) | — | — | ✅ (25+ CLIs) | ✅ (API keys) | ✅ (API keys) | — |
| Whole-life memory kept at home | ✅ | — | — | — | ✅ | ✅ | — (vendor cloud) |
| Improves its own code | ◐ | — | — | — | — | skills only | — |

What to take from each:
- **Claude Code**: hooks as the safety boundary, rewind, background agents that survive logout, scheduled tasks that do not skip after a restart.
- **Codex**: sandbox on by default, `app-server` protocol, resume that restores sandbox state, lazy MCP start.
- **Orca**: no home-made agent loop, typed stops, idempotent receipts, one worktree per worker, golden end-to-end paths.
- **Hermes Agent**: layered memory with full-text search over sessions, skills written after a task, works well with local models (best of four harnesses in a December 2026 local-model test).
- **OpenClaw**: what *not* to do: an open gateway bound to every interface, an unreviewed skill marketplace, a stream of critical CVEs.
- **Dots / Muse**: one continuous conversation that works on goals in the background and comes back with proposals; real-time voice. Their weak points (too many permission prompts, data in the vendor's cloud, coarse access controls) are where Jacquard should be better.

---

## 9. Decisions (December 2026)

1. **Voice.** Dictation first (hands-free, sends after a silence), written replies. Spoken replies with a local voice come later.
2. **Accounts and subscriptions.** An account can either **share** the subscriptions and quotas of another account (the same person under another name or on another device, or a household member) or **bring its own**. Both must be possible, chosen per account.
3. **Raw layer sources.** Decided default, each one switchable per person:
   - *Automatic:* the person's mailboxes and calendars (read only), every Jacquard conversation, the local session logs of the coding agents on paired PCs (Claude Code, Codex), messages to Jacquard's own bots (Telegram, Discord).
   - *Drop a file, imported automatically:* account exports from other assistants (ChatGPT, Claude, Gemini) and from chat apps (WhatsApp, Instagram), dropped into one inbox folder.
   - *Never:* scraping a logged-in account (social networks, LinkedIn, X).
4. **Default engine.** The default for a role is the engine with the most quota left among those the person allows, unless the person named one. Every default is a setting the person can change.
5. **Weekly core card.** Core changes are grouped on one card a week, and the list of what needs the person's written sentence is kept in one place (4.4).
6. **Isolation before inspection (4.5) is adopted:** the guard shrinks to the core, outside effects and the private area; the rest of safety comes from what the sandbox does not mount.
7. **Who improves Jacquard, for now.** An outside coding agent (Claude Code) runs the improvement work and, as far as it can, has Jacquard's own agents do it; it takes over directly when they fail too often. Heavy work may run hidden on the PC to go faster. Evolution takes over once it is reliable (6.6).

---

## Sources (consulted 13 December 2026)

- OpenRouter, *AI coding agents ranked by real usage* (Oct–Nov 2026): https://openrouter.ai/blog/insights/ai-coding-agents/
- G. Miranda, *Every AI coding harness compared* (Oct 2026): https://tech.grahammiranda.com/ai-coding-harness-comparison/
- XDA, *Which agent harness survives local models* (5 Dec 2026): https://www.xda-developers.com/which-agent-harness-actually-survives-local-models-claude-code-codex-opencode-and-hermes-compared/
- Claude Code changelog: https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md
- Codex CLI 0.172 notes: https://codex.danielvaughan.com/2026/11/25/codex-cli-v0172-stable-lazy-mcp-startup-slash-tab-complete-bedrock-cross-platform-remote/
- agents-radar, ADE ecosystem digest (12 Dec 2026): https://github.com/duanyytop/agents-radar/issues/4731
- OpenClaw security (Feb–Apr 2026): https://dev.to/jahanzaibai/openclaws-security-crisis-what-346000-stars-and-135000-exposed-instances-teach-us-about-ai-fpb , https://www.kaspersky.com/blog/openclaw-vulnerabilities-exposed/55263/
- Hermes Agent: https://hermes-agent.nousresearch.com/ , https://betterstack.com/community/guides/ai/hermes-agent/
- OpenAI Dots: https://www.jansverre.net/en/openai-dots-codex-always-on-personal-agent/
- Meta Muse: https://about.fb.com/news/2026/09/introducing-muse-personal-ai-agent/ , https://alternativeto.net/news/2026/11/meta-adds-real-time-voice-chats-and-expressive-avatars-to-its-ai-agent-muse/
- Orca: https://github.com/stablyai/orca
