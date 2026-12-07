# The Jacquard guide

**English** · [Français](guide.fr.md)

This guide is for everyone, developer or not. It explains what Jacquard is, which edition to pick, how to install it, and how to use it day to day. Every screenshot comes from a demo instance filled with fictional data.

---

## 1. What Jacquard is

Jacquard is an **assistant that runs a team of AI agents for you, on your own machine**.

You write what you want in plain words. Jacquard files the request into the right project, starts one or several agents to do the work, follows them, and comes back with the result. Anything that leaves your machine (an email, a post, a payment) waits for your click.

It does not bring an AI of its own. It **drives the AI subscriptions you already have** (Claude, ChatGPT, Google AI) through their official command-line tools, or local models running on your computer. No API key to buy.

![A conversation in Jacquard: the weekly update on fictional projects](images/bureau-sombre.png)

### The name

In 1804, in Lyon, Joseph-Marie Jacquard built a loom that wove hundreds of threads at once, following a program punched on cards: one of the first programmable machines. Jacquard does the same with your **threads of work**.

### What makes it different

| | |
|---|---|
| **A guard written in code** | Every action of every agent (reading a file, running a command, going online) is checked by a program, not by a polite request in a prompt. A model cannot talk its way past it. |
| **You approve what matters** | Sending, publishing, paying, deleting: agents prepare, you decide on a card. An AI's text never counts as your approval. |
| **Your history stays yours** | Conversations, files and memory live in a database on your machine. Nothing is sent to a Jacquard server: there is none. |
| **Several AIs, one place** | Claude, ChatGPT, Gemini and local models side by side. When one runs out of quota, the next one takes over. |
| **Parallel work** | Several threads move forward at the same time, each with its own agent, and you see all of them. |

---

## 2. Which edition?

Jacquard comes in two editions. **Same program, same features**: only where it runs changes.

```mermaid
flowchart LR
    Q{Do you have a machine<br/>that stays on all the time?<br/>NAS, mini PC, Linux server}
    Q -- No --> D[<b>Jacquard</b><br/>desktop app<br/>Windows · Linux]
    Q -- Yes --> S[<b>Jacquard Server</b><br/>Docker on your NAS<br/>+ phone access]
```

| | **Jacquard** (this repository) | **[Jacquard Server](https://github.com/SHuttooo/jacquard-server)** |
|---|---|---|
| For | anyone with a computer | people with a NAS or a home server |
| Runs on | your Windows or Linux PC | Docker on a NAS, mini PC or Linux box |
| Install | one installer, double-click | one command: `./install.sh` |
| Works when | your computer is on | always |
| From your phone | no | yes, through Tailscale |
| Sandbox for agent code | no (commands ask for your approval) | yes, isolated container without internet |
| Self-hosted services (photos, documents, media) | no | yes: Immich, Paperless, Jellyfin and more |

Not sure? **Start with the desktop app.** You can move to the server edition later and take your data with you.

---

## 3. Before you start

You need **one engine**, at least:

| Engine | What you need | Cost |
|---|---|---|
| Claude Code | a Claude Pro or Max subscription | your existing subscription |
| Codex | a ChatGPT Plus or Pro subscription | your existing subscription |
| Antigravity | a Google AI subscription (off by default, see the README) | your existing subscription |
| LM Studio or Ollama | a computer with a good graphics card | free |

---

## 4. Install the desktop app

```mermaid
flowchart LR
    A[1. Install<br/>the app] --> B[2. Install the tool<br/>of your subscription] --> C[3. Sign in<br/>once] --> D[4. Start Jacquard<br/>and create your account]
```

1. **Install the app.** Download the installer for your system from the *Releases* page and open it. Windows may warn you that the publisher is unknown: choose *More info › Run anyway*.
2. **Install the tool of your subscription**, for example Claude Code (see Anthropic's instructions), or start LM Studio.
3. **Sign in once** in a terminal: `claude` (or `codex login`). Jacquard reuses that sign-in; it never sees your password.
4. **Start Jacquard.** It sets itself up in a `Jacquard` folder in your home directory and asks you to create your account: a name, a username and a passphrase of at least 10 characters.

That's it. To install on a NAS or a server instead, follow the [Jacquard Server](https://github.com/SHuttooo/jacquard-server) guide.

---

## 5. Your first five minutes

### Say who you are

Open the file `suivi/profil.md` in your Jacquard folder (`data/suivi/profil.md` on a server) and write a few lines about yourself: job, projects, how you like answers. Every agent reads it. Ten lines are enough.

### Ask something

Type in the box at the bottom and press Enter. Try:

> *Make me a checklist to prepare my bike for winter.*

Jacquard answers directly, or starts a **thread** if the job needs real work. Threads appear on the left; a green dot means an agent is working.

### Choose how it should work

Below the box, pick a mode:

| Mode | Use it when |
|---|---|
| **Message** | normal conversation; Jacquard decides how much work to do |
| **Question** | you only want an answer, nothing should change |
| **Plan** | you want a plan to read and approve before anything starts |
| **Task** | a clear job to carry out, with tests or checks at the end |

### Open your folders

By default, agents only see their own workspace. To let them read or write your files, list them in the settings file `config/local.yaml`, under `racines`, with a right for each (`lecture`, `ecriture` or `sur_accord`):

- **read**: agents can read;
- **write**: they can read and write (never delete; a copy is kept before each change);
- **on approval**: they see the file names, and opening a file asks you first.

---

## 6. Every day

### Projects and threads

```mermaid
flowchart TB
    You([You]) --> Coord[Coordinator<br/>main conversation]
    Coord --> P1[Project<br/>Line-following robot]
    Coord --> P2[Project<br/>Astronomy club website]
    P1 --> T1[Thread<br/>Tune the PID]
    P1 --> T2[Thread<br/>Write the report]
    P2 --> T3[Thread<br/>Sign-up page]
```

- The **main conversation** is where you talk to Jacquard. It sorts your requests.
- A **project** groups everything about one subject: threads, files, notes, memory.
- A **thread** is one piece of work, with its agent. You can open it to follow along or to add a remark.

### "Waiting for you"

When an agent needs a decision (send this email? run this command? spend more of the quota?), a card appears in **Waiting for you**, at the top right. Nothing happens until you approve or refuse it. Cards that do not need you are grouped and stay quiet.

### Deliverables

Ask for a Word document, an Excel sheet, a PowerPoint deck, a PDF or a web page: you get the real file, checked against a rendered preview, in the thread's **Files** tab.

### On your phone (server edition)

Open your Jacquard address in the phone's browser and choose **Add to Home screen**. It behaves like an app.

![Jacquard in the light theme, and on a phone](images/bureau-clair.png)

---

## 7. Safety, in short

- Jacquard only listens on your own machine. To reach it from outside, use a private network such as Tailscale; never open a port to the internet.
- Agents cannot read your secrets, your passwords, your backups, or anything outside the folders you opened.
- Nothing is sent, posted, bought or deleted without your click on a card.
- Every decision of the guard is written to a log that cannot be edited afterwards (server edition).

Found a security problem? See [SECURITY.md](../SECURITY.md).

---

## 8. Questions

**Does Jacquard cost anything?** No. It is free and open source. You only pay for the AI subscriptions you already use, if any.

**Does my data go to a company?** Your conversations go to the AI you chose (Anthropic, OpenAI or Google), exactly as when you use their apps. Nothing goes anywhere else. With local models, nothing leaves your machine.

**Can I use it without Claude?** Yes. Pick Codex, Antigravity or local models as your main engine in **Settings › General**.

**What happens when my quota runs out?** Jacquard moves to the next engine you have, and tells you. You choose in the settings how much of each quota it may use.

**How do I update?** Desktop: install the new version over the old one, your data stays. Server: `git pull && ./update.sh`.

**How do I uninstall?** Uninstall the app like any other, then delete the `Jacquard` folder in your home directory if you also want to erase your data.

---

## Glossary

| Word | Meaning |
|---|---|
| **Agent** | an AI working on one task, with tools (files, commands, web) |
| **Engine** | the AI that powers agents: Claude Code, Codex, Antigravity, a local model |
| **Coordinator** | the agent of the main conversation, which sorts requests and starts threads |
| **Thread** | one piece of work and its conversation |
| **Guard** | the program that checks every agent action before it happens |
| **Card** | a decision waiting for you (approve or refuse) |
