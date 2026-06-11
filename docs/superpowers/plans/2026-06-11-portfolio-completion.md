# Portfolio Completion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wire the already-built Phase 5 portfolio engine (traffic lights, MoS alerts, rebalance, Brier, post-mortems) into the desktop Portfolio page with lot-level positions and auto-refreshed EODHD prices.

**Architecture:** Two new core modules (`price-service`, `portfolio-view`) plus a `lot-store` extension assemble everything server-side (pure better-sqlite3 in → plain objects out). One IPC call feeds a rebuilt single-scroll dashboard page; the CLI reuses the same assembler. Spec: `docs/superpowers/specs/2026-06-11-portfolio-completion-design.md` — read it first.

**Tech Stack:** TypeScript, better-sqlite3, zod 4, Vitest 4, React 19, Electron IPC. Monorepo: `pnpm --filter @dhando/core test`, `pnpm --filter @dhando/desktop test`.

**Conventions (read before Task 1):**
- TDD: failing test → minimal impl → green → commit. Core tests live in `packages/core/__tests__/portfolio/`, use `createDatabase(':memory:')` from `../../src/data/db.js` and init full schema.
- Existing module style: see `packages/core/src/portfolio/position-store.ts` (JSDoc'd interfaces, snake_case→camelCase row mappers, `DatabaseConnection` type).
- All ratios stay decimals in core; formatting happens in the renderer.
- **ZAc rule:** EODHD returns JSE prices in cents. The EOD payload has NO currency field — detect by ticker suffix `.JSE` → divide `close`/`adjusted_close` by 100 at ingestion. Exactly one place: `price-service.ts`.

---

### Task 1: Schema — `portfolio_lots` + `price_cache` + founding-lot backfill

**Files:**
- Modify: `packages/core/src/data/db.ts` (append to SCHEMA string after `portfolio_positions`; add backfill in `createDatabase`)
- Test: `packages/core/__tests__/portfolio/lots-schema.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import { createDatabase } from '../../src/data/db.js';

describe('portfolio lots schema + founding-lot backfill', () => {
  it('creates portfolio_lots and price_cache tables', () => {
    const db = createDatabase(':memory:');
    const tables = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name IN ('portfolio_lots','price_cache')`)
      .all()
      .map((r: any) => r.name);
    expect(tables.sort()).toEqual(['portfolio_lots', 'price_cache']);
  });

  it('backfills a founding lot for positions with zero lots, idempotently', () => {
    const db = createDatabase(':memory:');
    db.prepare(`INSERT INTO investments (id, name, ticker) VALUES ('inv1','Sasol','SOL.JSE')`).run();
    db.prepare(
      `INSERT INTO portfolio_positions (id, investment_id, cost_basis, shares, entered_at)
       VALUES ('pos1','inv1', 512, 100, '2026-01-10T00:00:00Z')`,
    ).run();
    // backfill runs inside createDatabase; call the exported function directly
    // (import { backfillFoundingLots } from '../../src/data/db.js' at top — ESM, no require):
    backfillFoundingLots(db);
    backfillFoundingLots(db); // re-run must be a no-op
    const lots = db.prepare(`SELECT * FROM portfolio_lots WHERE position_id='pos1'`).all() as any[];
    expect(lots).toHaveLength(1);
    expect(lots[0].shares).toBe(100);
    expect(lots[0].price).toBe(512);
    expect(lots[0].acquired_at).toBe('2026-01-10T00:00:00Z');
  });
});
```

Note: check how `investments` insert constraints look in `db.ts` (lines ~101-120) and adjust the INSERT to satisfy NOT NULL columns — copy the minimal-insert pattern from `position-store.test.ts`.

- [ ] **Step 2: Run** `pnpm --filter @dhando/core test -- lots-schema` → FAIL (tables missing / export missing)

- [ ] **Step 3: Implement.** In `db.ts` SCHEMA string, after `portfolio_positions`:

```sql
CREATE TABLE IF NOT EXISTS portfolio_lots (
  id          TEXT PRIMARY KEY,
  position_id TEXT NOT NULL REFERENCES portfolio_positions(id),
  shares      REAL NOT NULL CHECK (shares > 0),
  price       REAL NOT NULL CHECK (price >= 0),
  fees        REAL NOT NULL DEFAULT 0,
  currency    TEXT NOT NULL DEFAULT 'ZAR',
  acquired_at TEXT NOT NULL,
  note        TEXT
);

CREATE TABLE IF NOT EXISTS price_cache (
  ticker         TEXT NOT NULL,
  quote_date     TEXT NOT NULL,
  source         TEXT NOT NULL CHECK (source IN ('eodhd','manual')),
  close          REAL NOT NULL,
  adjusted_close REAL,
  currency       TEXT NOT NULL DEFAULT 'ZAR',
  fetched_at     TEXT NOT NULL,
  PRIMARY KEY (ticker, quote_date, source)
);
```

Export and call from `createDatabase` (after schema exec):

```ts
/** Insert a founding lot for every position that has none. Idempotent. */
export function backfillFoundingLots(db: DatabaseConnection): void {
  db.prepare(
    `INSERT INTO portfolio_lots (id, position_id, shares, price, fees, currency, acquired_at, note)
     SELECT 'lot-' || p.id, p.id, p.shares, p.cost_basis, 0, 'ZAR', p.entered_at, 'founding lot (migrated)'
     FROM portfolio_positions p
     WHERE NOT EXISTS (SELECT 1 FROM portfolio_lots l WHERE l.position_id = p.id)`,
  ).run();
}
```

- [ ] **Step 4: Run** `pnpm --filter @dhando/core test -- lots-schema` → PASS; then full `pnpm --filter @dhando/core test` → no regressions
- [ ] **Step 5: Commit** `feat(core): portfolio_lots + price_cache schema with founding-lot backfill`

---

### Task 2: `lot-store.ts` — lot CRUD + aggregation + atomic position-with-lot

**Files:**
- Create: `packages/core/src/portfolio/lot-store.ts`
- Modify: `packages/core/src/portfolio/index.ts` (add `export * from './lot-store.js';`)
- Test: `packages/core/__tests__/portfolio/lot-store.test.ts`

- [ ] **Step 1: Write failing tests** covering:
  - `addLot(db, {positionId, shares, price, fees?, acquiredAt?, note?})` inserts with uuid id, defaults fees 0 / currency ZAR / acquiredAt now.
  - `listLots(db, positionId)` ordered by `acquired_at` ASC.
  - `aggregateLots(lots)` (pure): `{ totalShares, blendedCostBasis }` where `blendedCostBasis = (Σ shares·price + Σ fees) / Σ shares`; throws on empty array. Test: lot 100@512 fee 50 + lot 50@600 fee 25 → totalShares 150, blendedCostBasis (51200+30000+75)/150 = 541.83̅.
  - `createPositionWithLot(db, {investmentId, shares, price, fees?, acquiredAt?})`: one transaction; writes `portfolio_positions` row (legacy `cost_basis`=price, `shares`=shares still populated — readers ignore them) + founding lot; returns position id. Verify rollback: force lot insert failure (shares 0) → position row absent.

```ts
// representative test
it('aggregates blended cost basis including fees', () => {
  const result = aggregateLots([
    { shares: 100, price: 512, fees: 50 } as any,
    { shares: 50, price: 600, fees: 25 } as any,
  ]);
  expect(result.totalShares).toBe(150);
  expect(result.blendedCostBasis).toBeCloseTo((100 * 512 + 50 * 600 + 75) / 150, 6);
});
```

- [ ] **Step 2: Run** `pnpm --filter @dhando/core test -- lot-store` → FAIL
- [ ] **Step 3: Implement** `lot-store.ts` following `position-store.ts` style (interfaces `PortfolioLotRow`, `PortfolioLotInsert`, snake→camel mapper, `randomUUID()` from `node:crypto`, `db.transaction()` for `createPositionWithLot`).
- [ ] **Step 4: Run** lot-store tests → PASS; full core suite → green
- [ ] **Step 5: Commit** `feat(core): lot-store — lot CRUD, blended-basis aggregation, atomic position+founding-lot`

---

### Task 3: `price-service.ts` — EODHD daily closes, ZAc normalization, precedence

**Files:**
- Create: `packages/core/src/portfolio/price-service.ts`
- Modify: `packages/core/src/portfolio/index.ts`
- Test: `packages/core/__tests__/portfolio/price-service.test.ts`

Mock `fetch` with `vi.stubGlobal('fetch', vi.fn())`. EODHD EOD JSON shape (order=d, limit=1): `[{ date: '2026-06-10', open, high, low, close: 51200, adjusted_close: 51200, volume }]`.

- [ ] **Step 1: Write failing tests** covering:
  - **ZAc normalization:** ticker `SOL.JSE`, close `51200` → cached `close` 512, `adjusted_close` 512, currency 'ZAR'. Non-JSE ticker (`AAPL.US`, close 212.5) → stored as-is.
  - **Staleness window:** existing `eodhd` row with `quote_date = today` → no fetch (fetch mock not called). Row from yesterday → fetch happens.
  - **Failure isolation:** two tickers, fetch rejects for one → result has `{ticker, stale: true}` for the failure and a fresh price for the other; nothing thrown; no partial garbage rows.
  - **Zod rejection:** malformed payload (`close` missing) → that ticker marked stale, nothing written.
  - **Precedence:** manual beats eodhd when both exist for the ticker; verify with manual row dated yesterday + eodhd row dated today → manual wins.
  - **`setManualPrice(db, ticker, close)`** writes `source='manual'`, `quote_date = today`.

- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement:**

```ts
import { z } from 'zod';
const EodRow = z.object({
  date: z.string(),
  close: z.number(),
  adjusted_close: z.number().optional(),
});

function isJse(ticker: string): boolean {
  return ticker.toUpperCase().endsWith('.JSE');
}

export interface PriceRefreshResult {
  ticker: string;
  close?: number;
  quoteDate?: string;
  stale: boolean;
}

export async function refreshPrices(
  db: DatabaseConnection,
  tickers: string[],
  apiKey: string,
  today: string = new Date().toISOString().slice(0, 10),
): Promise<PriceRefreshResult[]> { /* per spec: skip fresh, batch sequentially,
  try/catch per ticker, zod-parse, ÷100 for .JSE, upsert (INSERT OR REPLACE
  on (ticker, quote_date, 'eodhd')), return result per requested ticker */ }

export function getCurrentPrice(db, ticker): { close: number; quoteDate: string; source: 'manual'|'eodhd' } | null
export function setManualPrice(db, ticker, close): void
```

Reuse `validateTicker` pattern from `packages/core/src/api/eodhd.ts` (same URL construction, `fmt=json&order=d&limit=1`). Keep the fetch inside this module (don't entangle the `DataProvider` interface).

- [ ] **Step 4: Run** price-service tests → PASS; full core suite green
- [ ] **Step 5: Commit** `feat(core): price-service — EODHD daily closes with ZAc normalization and manual-precedence cache`

---

### Task 4: `portfolio-view.ts` — dashboard + history assemblers

**Files:**
- Create: `packages/core/src/portfolio/portfolio-view.ts`
- Modify: `packages/core/src/portfolio/index.ts`
- Test: `packages/core/__tests__/portfolio/portfolio-view.test.ts`

Cost-basis method: **average cost** — state it in the module header JSDoc.

- [ ] **Step 1: Write failing tests.** Seed an in-memory DB with: investment (+ticker), position + 2 lots, latest `scores` row (composite/altman/piotroski/beneish — copy column names from an existing scores test, e.g. `__tests__/screener/*.test.ts`), `sentiment` row, price_cache row, resolved + unresolved `decision_journal` rows. Cover:
  - holdings: blended basis from lots; marketValue/returnPct/weight via `computePositionMetrics`; 8 `TrafficLightFactor`s present; lots array attached.
  - **unknown factors:** delete the scores row → affected factors have status `'unknown'` (extend type), never green; summary risk counts exclude them.
  - price fallback: no price_cache row → `priceStale: true`, falls back to investment intrinsic_value if present.
  - alerts + rebalance arrays produced by existing modules; calibration from resolved journal rows only; `calibration: null` when none resolved.
  - empty portfolio → zeroed summary, empty arrays (no throws).
  - **zero-lot position degrades:** an active position with no lots (legacy upsert path can still create one mid-session) → holding renders from the legacy `cost_basis`/`shares` columns with a `lots: []` array — the assembler must NOT call `aggregateLots` on empty (it throws); guard and fall back.
  - `buildPortfolioHistory`: closed position → quadrant chip data. **Post-mortem storage decision (binding):** nothing persists post-mortems today (CLI close only console.logs one; there is no post_mortem table). We persist into the existing `decision_journal` row for the investment: on close, `closePositionWithPostMortem(db, {investmentId, exitPrice, notes?})` (new function in `portfolio-view.ts`) closes the position, resolves the journal row (`actual_outcome`, `brier_score` via the existing `updateJournalOutcome` in `deal-analyzer/journal-store.ts`; **`actualOutcome = 1` iff `exitPrice` > blended cost basis, else 0**), and appends `notes` to the journal `lessons` column. `buildPortfolioHistory` then recomputes `generatePostMortem` from the closed position + resolved journal row and attaches `lessons` as notes. Test: close with notes → history entry carries quadrant + notes; close without journal row → history entry still renders with quadrant from price data alone (no throw).
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement.** `buildPortfolioDashboard(db): PortfolioDashboard` joins and delegates to existing pure modules (`computePositionMetrics`, `scoreTrafficLight`, `computeMoSAlert`, `generateRebalanceSignals`, `computeBrierCalibration`, `computePortfolioSummary`). Export the `PortfolioDashboard`/`HoldingView` interfaces. For `'unknown'`: wrap `scoreTrafficLight` — factors whose inputs are missing get `{status:'unknown'}` post-hoc (don't fork the existing module; add a thin adapter in portfolio-view).
- [ ] **Step 4: Run** → PASS; full core suite green (existing traffic-light tests untouched)
- [ ] **Step 5: Commit** `feat(core): portfolio-view — single dashboard/history assemblers (average-cost basis)`

---

### Task 5: IPC + preload rework

**Files:**
- Modify: `packages/desktop/src/main/index.ts` (portfolio handlers, ~lines 191-224; `apiKey()` helper already exists — reuse it for the EODHD key)
- Modify: `packages/desktop/src/main/preload.ts` (~lines 22-27)
- Test: none directly (main-process glue; covered by Task 6 hook tests + Task 9 manual gate)

- [ ] **Step 1:** Rework `dhando:portfolio:dashboard` → `async`: collect active tickers, `await refreshPrices(db, tickers, apiKey('EODHD_API_KEY')  /* see main/index.ts:67-80 for the helper's exact signature */)` when key present (wrap in try/catch — degrade, never throw), then return `buildPortfolioDashboard(db)`. Remove the old manual-inputs dashboard + `trafficlight` handlers (their pure functions remain in core; renderer no longer calls them directly).
- [ ] **Step 2:** Add handlers: `dhando:portfolio:history` → `buildPortfolioHistory(db)`; `dhando:portfolio:addLot` → `addLot(...)`; `dhando:portfolio:createWithLot` → `createPositionWithLot(...)`; `dhando:portfolio:overridePrice` → `setManualPrice(...)`; extend `dhando:portfolio:close` to accept `(investmentId, exitPrice, notes?)` and delegate to `closePositionWithPostMortem` (defined in Task 4 — journal-backed storage; the CLI close action does NOT persist anything today, don't look for a pattern there).
- [ ] **Step 3:** Mirror all channels in `preload.ts` under `portfolio.*`. Build: `pnpm --filter @dhando/desktop run build:main` → clean.
- [ ] **Step 4: Commit** `feat(desktop): portfolio IPC — dashboard assembler, lots, price override, close-with-notes`

---

### Task 6: `usePortfolio` hook

**Files:**
- Create: `packages/desktop/src/renderer/hooks/usePortfolio.ts` (mirror `useFinancials.ts` structure — read it first)
- Test: `packages/desktop/src/renderer/hooks/__tests__/usePortfolio.test.tsx` (jsdom docblock `// @vitest-environment jsdom`; mock `window.dhando` like existing hook tests)

- [ ] **Step 1: Failing tests:** loading→loaded transition; error state when invoke rejects; `refresh()` refetches; exposes `{dashboard, history, loading, error, refresh, createPosition, addLot, overridePrice, closePosition}` — **`createPosition` calls the `dhando:portfolio:createWithLot` channel** (atomic position+founding lot; the old `upsert` path must not be used for new positions, else a lot-less position breaks the assembler). Event-driven refetch (`changed` event à la `useFinancials`) is **explicitly dropped** — all mutations flow through this hook, which refreshes after each mutation; that covers the spec's intent.
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** PASS, desktop suite green
- [ ] **Step 5: Commit** `feat(desktop): usePortfolio hook`

---

### Task 7: Percent/money formatters

**Files:**
- Modify: `packages/desktop/src/renderer/lib/format.ts` — **this file already exists** with `formatPct`, `parsePctInput`, `formatNumber`, `formatMultiple`, and live consumers (Predictions.tsx, StakeholderAnalysis.tsx, Calculator.tsx). Do NOT recreate or reorder existing exports; only ADD `formatZAR`.
- Test: `packages/desktop/src/renderer/lib/__tests__/format.test.ts` (create if absent; if a format test file already exists, extend it)

- [ ] **Steps 1-5 (TDD, for `formatZAR` only — `formatPct` already exists and its test would pass immediately, so don't write a "failing" test for it):** `formatZAR(1234567.4) === 'R 1 234 567'` (space thousands, round to integer rand). Verify `formatPct(0.182) === '18.2%'` as a characterization test if not already covered. **All percentages in the UI go through `formatPct` — never render raw decimals (standing preference).** Commit `feat(desktop): add formatZAR money formatter`.

---

### Task 8: Portfolio page rebuild (layout A)

**Files:**
- Modify: `packages/desktop/src/renderer/pages/Portfolio.tsx` (read fully first; keep the add-position form UI but **repoint its submit from the legacy `addPosition`/`portfolio:upsert` path (Portfolio.tsx:127) to `usePortfolio().createPosition`** so every new position gets its founding lot atomically; replace the display sections)
- Create: `packages/desktop/src/renderer/components/portfolio/` → `SummaryStrip.tsx`, `HoldingsTable.tsx`, `AlertsRow.tsx`, `CalibrationSection.tsx`, `HistorySection.tsx`, `CloseModal.tsx`
- Test: `packages/desktop/src/renderer/components/portfolio/__tests__/portfolio-components.test.tsx` (jsdom; render with fixture `PortfolioDashboard` payloads)

Sections per spec (single scroll): SummaryStrip (totals, risk light, calibration badge, ⚠ N signals, stale-price notice) → HoldingsTable (8 dots w/ `title` tooltip = factor name + value; expandable row: lots table, blended basis, add-lot inline form, override-price input) → AlertsRow (MoS panel + rebalance panel side by side) → CalibrationSection (Brier, skill, 10-bucket bar strip via simple divs, empty state text) → HistorySection (collapsed `<details>`, quadrant chip, expandable post-mortem). CloseModal: exit price pre-filled from holding's current price, live quadrant preview (call `generatePostMortem` over IPC or compute client-side from payload fields — simplest: new `dhando:portfolio:previewClose` handler returning the PostMortemResult), optional notes textarea.

- [ ] **Step 1: Failing component tests:** dots render with status classes incl. grey for `'unknown'`; percent strings formatted (`18.2%` appears, `0.182` does not); row expansion shows lots; stale badge when `priceStale`; calibration empty state; history quadrant chip.
- [ ] **Step 2:** FAIL → **Step 3:** implement components + wire page to `usePortfolio` → **Step 4:** desktop suite green; `pnpm --filter @dhando/desktop build` clean
- [ ] **Step 5: Commit** `feat(desktop): portfolio dashboard page — traffic lights, lots, alerts, calibration, history`

---

### Task 9: CLI `portfolio dashboard` → assembler; final verification

**Files:**
- Modify: `packages/cli/src/commands/portfolio.ts` (dashboard + close actions consume `buildPortfolioDashboard`/`buildPortfolioHistory` instead of ad-hoc assembly)
- Test: extend existing CLI portfolio tests if present; otherwise core coverage suffices (CLI is a thin printer)

- [ ] **Step 1:** Swap CLI assembly to core assemblers; print percentages via the same `×100` convention (CLI has no format.ts — inline `(x*100).toFixed(1)+'%'`).
- [ ] **Step 2:** `pnpm build && pnpm test` at root → all green (expect ~1135 + new tests).
- [ ] **Step 3: Manual Electron gate** (full app, **`env -u ELECTRON_RUN_AS_NODE`**, no-focus-steal launch env flag): add position w/ lot → add second lot → refresh prices (JSE ticker shows rand not cents!) → override price on a fake unlisted ticker → close a position with notes → check dashboard sections + history. Check `lsof -iTCP:5273` first (concurrent sessions).
- [ ] **Step 4:** Update `ROADMAP.md`: move Phase 5 to Done with date; note slice B (methodology pack) + slice C (Deal Analyzer useFinancials) as next. Update `BUGS.md` if the manual gate surfaces anything.
- [ ] **Step 5: Commit** `feat(cli): portfolio dashboard via core assembler; roadmap: portfolio completion shipped`

---

## Execution notes

- Branch: `feat/portfolio-completion` in a worktree under `.worktrees/` (CLAUDE.md rule). PR to main when done.
- better-sqlite3 ABI: root `pretest` rebuilds for Node automatically; `predev` flips to Electron. If NODE_MODULE_VERSION errors: `pnpm --filter @dhando/desktop run rebuild:node`.
- Known flake: Vitest 4 worker-fork crash on Linux CI (BUGS.md) — rerun, don't chase.
- Spec deferred list is binding: no sells, dividends, splits, FIFO, multi-currency.
