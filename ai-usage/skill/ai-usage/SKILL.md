---
name: ai-usage
description: Track your AI usage by project and turn it into dollars. Reads Claude Code's local session logs (and a claude.ai data export if you have one), sorts every session and chat into the projects you name, splits each month's plan price between them by usage, and writes an HTML report, with an owed ledger when someone else pays the plan or covers some projects. Claude Code only, because it reads files on your computer. Use when someone asks what their AI or Claude usage costs each project, client or company, wants their sessions sorted into projects, needs to know what's owed for a shared plan, or says "ai usage", "claude usage", "usage report" or "split my Claude bill".
---

# AI usage by project

`scripts/usage.mjs` does the reading and the math (Node 18+, no install). Run it with `node` and the full path to this skill folder's `scripts/usage.mjs`. Its state lives in `~/.claude/ai-usage/` (`config.json`, `scan.json`, `chats.json`), so sessions it has read stay counted after Claude Code deletes them (it keeps transcripts 30 days by default). A `~/.claude/claude-usage/` folder from this skill's first version is copied in on the first run.

The model has three parts:
- **Projects:** the person's own names, which everything is sorted into.
- **Accounts:** a provider's plan, with its monthly price (tax in), the day it renews, and who pays it. Claude is the only provider so far.
- **Payers:** optional. Who covers which projects' share. With payers set, the report says what each owes the plan's payer.

All money is a share of a plan: each month's price is split between projects by their usage, weighed at API list prices. Unassigned usage waits outside the split until it's assigned.

## 1. Set up (first run only)

Run `node <skill>/scripts/usage.mjs config --show`. If `projects` is empty, ask the person, in one form if the panel has blocks:

- **The projects to group by.** Their own names, e.g. `Acme, Side gig, Personal`. This is the one thing it must know.
- **The Claude plan's monthly price, tax included,** and the day it renews (its start date, `YYYY-MM-DD`).
- **Optional:** who pays the plan, and which projects each payer covers. Only if they want an owed ledger.

Then save it:

```
node <skill>/scripts/usage.mjs config --projects "Acme,Side gig,Personal" --monthly 216.50 --start 2026-09-05
node <skill>/scripts/usage.mjs config --payer Acme --payer-of "Acme=Acme" --payer-of "Me=Side gig,Personal"
```

With payers set, the report says what each payer owes the plan's payer: its projects' share each month, less the payments logged with `pay`. Example: an employer pays a $216.50 plan, and the employee owes back their Personal and side-project share.

## 2. Read the usage

```
node <skill>/scripts/usage.mjs scan
```

If they have a claude.ai export, add `--chats <path to the conversations zip or conversations.json>`. Those chats have no token counts, so their usage is estimated from the text; say so. The export comes from claude.ai › Settings › Privacy › Export data, which emails links. The conversations zip is the one to download.

Show the summary it prints, briefly.

## 3. Sort the unassigned usage

```
node <skill>/scripts/usage.mjs list --unassigned --json --limit 400
```

Each row has `key`, `date`, `folder`, `title` and `plan_usd`. Sort them into the person's projects by title and folder, as you would yourself:

- **A folder that is wholly one project** gets a rule, which also catches future sessions: `rule <folder> <project>`.
- **Clear items** go in batches by project: `assign <project> <key> <key> ...`.
- **One item clearly covering two projects:** `split <key> --weights "Acme=50,Personal=50"`.
- **Unclear items stay unassigned.** Never guess on money. List the biggest unclear ones for the person to decide, with their dates and amounts.

Then show the new summary (`summary`). If a month has almost no sessions because its transcripts were deleted before the first scan, say so. Offer `share <period> <amount>` to set that month by hand.

## 4. The report

```
node <skill>/scripts/usage.mjs report
```

This writes an HTML file, opens it, and prints the path and the totals. Give the person the path and a few lines: each project's share this month, what's owed, and what's still unassigned.

## Other commands

- `summary [--period YYYY-MM-DD|all] [--json]`
- `list [--project P] [--search words]`
- `pay <amount> [--payer P] [--date] [--note]`
- `share <period> --clear`
- `config --no-payers`

Run the script with no command for its help. Re-running `scan` is cheap: it only reads what's new.
