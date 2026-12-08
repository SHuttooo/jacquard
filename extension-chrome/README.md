# Jacquard Chrome extension

Lets Jacquard's agents (Claude, Gemini, Codex, local model) read and act in this Chrome, with your sign-ins,
**only inside the "Jacquard" tab group**. Tabs open in the background.

## Install (once)
1. Chrome › `chrome://extensions` › turn on **Developer mode**.
2. **Load unpacked** › choose this `extension-chrome` folder.
3. Pin the Jacquard icon.

## Link
1. Jacquard › Settings › PC › **PC's Chrome** › "Show a code".
2. In the extension: Jacquard's address (for example `https://<your-server>:8444`) + the code › **Link**.

## Forbidden, even if an agent asks
- Google accounts (Gmail, Drive, Calendar…: only through the connectors), the local network, domains the guard forbids;
- typing a password, a code or a card number; paying, buying, ordering;
- a button that sends, publishes, validates or signs in: an **approval card** in Jacquard, clicked only after your click.

The extension's switch turns everything off. "Unlink" erases the token (and Settings › PC › Unlink on Jacquard's side).
