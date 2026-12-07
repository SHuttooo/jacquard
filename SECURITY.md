# Security

## Reporting a vulnerability

Please do not open a public issue. Use the repository's **Security → Report a vulnerability** tab (private report). Describe the problem, how to reproduce it and its impact. You will get an answer within 7 days.

Especially useful: a guard bypass (an agent reading, writing or running something outside its scope), a secret leaking into logs or the archive, a request accepted from another site, a sandbox escape.

## Threat model, in short

- An agent can be fooled by external content (web page, email, file): everything it does goes through the guard, which is code and cannot be talked into anything.
- Secrets (sign-ins, tokens) live in separately mounted files, never in the environment inherited by agents.
- The interface is only served on `127.0.0.1`; remote access goes through a VPN (Tailscale recommended). Exposing it directly to the internet is not supported.
- Nothing is sent on your behalf (email, message, post) without your approval on a card.

Details (in French for now): `docs/garde-v2.md`, `docs/patron-et-permissions.md`, `docs/journal-infalsifiable.md`.
