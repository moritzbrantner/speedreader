# speedreader

Decision Atlas: `docs/DECISION-ATLAS.md` defines the owner-approved reading experience and open product Questions. Follow its Decisions before changing product behavior; ask one relevant unanswered Question at a time when it materially affects work. `[x]` means owner-approved, not implemented or verified. Keep the Atlas feature-focused and preserve its stable IDs.

Read the repository root `README.md` before changing product behavior. The shared
reader core in `packages/speed-reading/src/core.ts` is platform-neutral: never
import React, DOM, React Native, Next.js, Expo, Tauri, storage, or extraction
concerns into it. Platform applications own presentation and adapters.

Pull request CI is the complete gate; it runs `bun run ci`, which compiles the
desktop app twice and is slow locally. Before a push, run the narrower package check
of the surface you changed. The workflow should remain runnable with `act`.

## Shared conventions

`conventions.json` selects this repository's modules from
[`coding-agent-conventions`](https://github.com/moritzbrantner/coding-agent-conventions).
No copy is kept here: read the current rules that cover your change at the source,
or list them with `coding-tooling conventions resolve`. This file wins where they
conflict.
