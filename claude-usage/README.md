# @btkulka/claude-usage

Claude usage by project, priced. Pure and browser-safe (no `node:*` imports), dual ESM + CJS.

- **Prices** (`prices.ts`): `PRICES`, `priceOf` (unknown models priced as their family's newest, flagged as assumed), `costOf`, and `tokOfUsage`, which handles cache writes for 5m and 1h and counts fast mode at 2×.
- **Periods** (`periods.ts`): `periodsOf(start, today, firstUse)` gives the billing periods from the plan's renewal day; `periodFor` finds a day's period.
- **Folders** (`folders.ts`): `folderKey` (the part after a `source` folder) and `pathKey` (a whole path); `matchFolder` picks the longest matching prefix; `suggestFrom` turns tool-call hints into a suggested project.
- **Items** (`items.ts`): `itemize` adds a day × model token map up into per-period numbers; `partsOf`, `normalSplit` and `splitLabel` handle items split across projects.
- **Summary** (`summary.ts`): `splitPeriods` splits each period's fee among projects by usage. Each project belongs to a party, unassigned usage stays out of the split, and spend outside the plan (API keys) is counted at its real price. A party's share can be set by hand. `ledgerFor` gives what one party owes the payer, with payments and a running balance.
- **Transcripts** (`transcripts.ts`): `takeLine` reads Claude Code `.jsonl` lines into a session: its folder, entrypoint, title, tokens by day and model, and hints. It is pure, with one `seen` set of message ids across files so nothing counts twice.
- **Chats** (`chats.ts`): `estimateChats` estimates tokens for a claude.ai data export's `conversations.json`.

Used by Benhäus's Claude page (`src/shared/claudeUsage.ts` names Ben's projects and parties for it) and by the portable **claude-usage skill** in `skill/claude-usage/`, published to FM's Claude Skill Store.

## The skill

`skill/claude-usage/` is `SKILL.md` plus `scripts/usage.mjs`, a single Node 18+ file bundled from `cli/usage.ts` and this package's `src`. `npm run skill` rebuilds that file, checks the folder against the Skill Store's bundle rules (gt-api `_shared/skills/bundle.ts`), and zips it to `Downloads/claude-usage-skill.zip`; pass another path to `node cli/build-skill.mjs <out.zip>`. To publish a new version, upload that zip on the internal app's Skill Store page (`/claude/skills` › Publish).

`cli/zip.ts` is a copy of Benhäus's `src/main/zipEntry.ts`, so the script needs no zip library.
