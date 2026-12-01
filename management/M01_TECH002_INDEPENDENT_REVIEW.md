# TECH-002 / TECH-006 independent review record

- Date: 2026-12-01 (cycle 243, independent read-only pass)
- PR: #217 `fix/tech-002-audit-followups`, head `082ac20`, draft, MERGEABLE
- Reviewer: independent pass in a detached worktree at the PR head; `delegate_task` unavailable in this
  cron environment (third cycle running), so the audit was executed directly, read-only.
- CI at head: `verify` PASS, run 46640497584.
- Scope: issues #2, #4, #5, #6, TECH-006, plus a cross-PR merge simulation against #215.

## Verdict

**ACCEPT for merge consideration.** No blocking defect. The four issue fixes are correct, the
TECH-006 root-cause and version bump hold up under re-testing, and nothing in the diff weakens the
existing verification path. Findings N1-N7 are non-blocking; N2 and N4 are worth a small follow-up.

## Re-verification of the claims

| Item                | Result                                                                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #2 partial verify   | Anchor rowid resolved, predecessor hash seeds `previousHash`, unknown id throws (`/unknown audit event/i`). Mid-chain suffix verified clean.                        |
| #4 pagination order | Six-row same-timestamp test: no duplicates across three pages, exact reverse-insertion order. `rowid DESC` matches verify ordering.                                 |
| #5 node:crypto      | No `require(` remains under tests/. Both call sites use `import { createHash } from 'node:crypto'`.                                                                 |
| #6 listen smoke     | Real `PORT=0` bind, `/health` 200 + `status:ok`, shutdown, `listening === false`. Ephemeral-port log guard is real, not cosmetic.                                   |
| TECH-006            | 4 full-suite runs at the head, 113/113 each, 0 aborts. Native `better-sqlite3` resolves to 12.11.1 in the lockfile.                                                 |
| Merge with #215     | Conflicts only in the 3 `management/*.md` files; `pnpm-workspace.yaml` and `pnpm-lock.yaml` auto-merge; post-merge `pnpm install --frozen-lockfile` clean, 116/116. |

## Findings (non-blocking)

- **N1** Confirms earlier F1: a content tamper _before_ the anchor is invisible to a partial verify.
  Probe: tamper row N-2, `verifyChain(row N)` → `valid: true`. Inherent to partial verification and
  fine while only full-chain verify is wired (`tools/index.mjs:856` is the sole caller).
- **N2** Confirms earlier F2: the genesis skip keys off `events[0].previous_hash === '0'.repeat(64)`,
  so a mid-chain row forged with a zeros `previous_hash` is _skipped_ when it is the first checked
  event — partial verify returns `valid: true`, full verify catches it. Suggested guard: only take the
  genesis branch when no predecessor row exists (`!predecessor`), otherwise require zeros to be first.
- **N3** An unknown `fromEventId` throws a plain `Error`. No caller passes `from_event_id` yet, so when
  the MCP surface (#8) exposes it, map the throw to a 4xx rather than a 500.
- **N4** The hashed field list is duplicated between `log()` and `verifyChain()`. My first probe
  mis-hashed by spreading the raw row and silently produced a false negative; adding an audit column
  later means editing both sites or verification breaks. Factor one shared selector.
- **N5** `better-sqlite3` 12 breaking set is Node 18 / Electron 26-28 removal plus a SQLite 3.51.0 bump.
  Node 18 is irrelevant (engines `>=24`); the `VACUUM INTO` backup/restore path is covered by
  `tests/m03-workflow.test.mjs` and green. `@types/better-sqlite3` stays at 7.6.x against runtime 12 —
  acceptable while only prepare/exec/pragma/transaction are used, worth bumping when types land.
- **N6** Override duplication with #215 is docs-conflict-only; whichever lands second keeps the
  override and drops the other's management entries. No lockfile surgery needed.
- **N7** Issue #190 reproduces unchanged (delete the oldest row → full verify reports a break at the
  next row). `audit_events` is retention-excluded (`workflow/quota.mjs`), so no regression; archival
  checkpoints remain the fix.

## Gate evidence (Node 24.11.1, pnpm 12.18.0, head `082ac20`)

`pnpm test` 113/113 on four consecutive runs (0 aborts), `pnpm lint`, `pnpm typecheck`, `pnpm format:check`,
`pnpm audit` (0 vulnerabilities), `pnpm install --frozen-lockfile` up to date. Ephemeral SQLite dirs and
worktrees removed after the pass.

## Recommendation

Merge after #215 or resolve its docs conflicts if this lands first. N2 is the only one worth doing
before the `from_event_id` surface ships.
