# Contributing to Jacquard

Thanks for your interest! Bug reports, ideas and fixes are welcome.

## Before opening a pull request

1. Open an issue first to describe the problem or the idea (except for a small fix).
2. One branch per topic, readable commits.
3. Run the tests: `npm test` (server) and, if you touch the interface, `npm run test:ui` (Playwright).
4. Never add real data (names, addresses, personal paths, tokens): examples use fictional data and the `example.org` domain. Fake secrets in tests are written with an escape (`sk-ant-…`) so they don't trigger secret scanners.
5. The security core (`server/garde.mjs`, `config/protege.yaml`, `config/regles.yaml`) needs a careful review: explain why your change does not make the guard more permissive.
6. User-facing text goes through the translation files (`web/i18n/`): add the English and French strings.

## Contributor License Agreement (CLA)

Jacquard is dual-licensed (AGPL-3.0 and a commercial license). To keep that possible, every contribution must come with the following agreement, copied into the description of your pull request:

> I certify that I am the author of this contribution (or have the right to submit it). I license it under the AGPL-3.0, and I additionally grant the author of the Jacquard project a perpetual, worldwide, royalty-free and irrevocable license to use, modify and redistribute it under any other license, including commercial ones. I keep my copyright.

Without this agreement the contribution cannot be merged.

## Language

The interface and the main docs are in English, with French available. Many source identifiers, comments and agent prompts are still in French; translations are welcome. Issues in English or French are fine.
