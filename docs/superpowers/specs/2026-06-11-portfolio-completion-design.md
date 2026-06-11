# Portfolio Completion — Design

**Date:** 2026-06-11
**Status:** Approved by Alex (brainstorm 2026-06-11)
**Scope slice:** A of three (A: portfolio completion — this doc; B: methodology pack — separate spec; C: Deal Analyzer `useFinancials` wiring — folded into whichever slice touches that page first)

## Problem

Phase 5 core is feature-complete (8 modules, 145 tests) but the desktop Portfolio
page only shows P&L. Traffic lights, MoS erosion alerts, Kelly rebalance signals,
Brier calibration, and post-mortems never reach the UI. Prices are manual (or fall
back to intrinsic value), so drift/alert signals go stale silently. Positions are
one row per holding — no lot history, against Alex's stated preference for
lot-aggregated tracking.

## Decisions (from brainstorm)

| Question | Decision |
|---|---|
| Sequencing | Portfolio completion first; methodology pack second; Deal Analyzer wiring folded in |
| Lot model | Lots kept, shown aggregated: each buy = a lot; UI shows one aggregated row per holding with expandable lot breakdown |
| Prices | EODHD auto-fetch on page open (daily cache) + manual refresh + per-position manual override |
| Layout | Single scrolling dashboard (option A of three mockups) |
| Post-mortem capture | Auto-generated on close + one optional "what happened / lessons" textarea |
| Assembly architecture | Pure core portfolio-view service; one IPC call; thin renderer; CLI reuses it |
| Cost-basis method | **Average cost** (explicit method choice, documented; FIFO deferred) |

## Industry check (Ghostfolio / Wealthfolio / Portfolio Performance / Maybe / beancount)

Validated: positions derived on read from an event log (never stored as truth);
lazy fetch-on-open price refresh at this scale. Adopted deltas:

1. **ZAc normalization** — EODHD returns JSE prices in cents (ZAc/ZAC), e.g.
   `SOL.JSE` ≈ R512 arrives as `51200`. Divide by 100 at the single ingestion
   point; test with a real JSE-shaped fixture. (100x bug otherwise.)
2. `portfolio_lots` carries **`fees`** (part of cost basis; un-backfillable) and
   **`currency`**.
3. `price_cache` unique on **`(ticker, quote_date, source)`** with
   manual-beats-eodhd read precedence — not newest-fetch-wins.
4. `price_cache` stores **`adjusted_close`** alongside `close`.
5. Partial sells deferred but shaped: future sells become signed/sell lots —
   never mutate `exit_price` on the position. Dividends, splits, FIFO,
   multi-currency totals: out of scope.

## Data model

```sql
CREATE TABLE IF NOT EXISTS portfolio_lots (
  id          TEXT PRIMARY KEY,
  position_id TEXT NOT NULL REFERENCES portfolio_positions(id),
  shares      REAL NOT NULL CHECK (shares > 0),
  price       REAL NOT NULL CHECK (price >= 0),   -- per share, ZAR (normalized)
  fees        REAL NOT NULL DEFAULT 0,
  currency    TEXT NOT NULL DEFAULT 'ZAR',
  acquired_at TEXT NOT NULL,
  note        TEXT
);

CREATE TABLE IF NOT EXISTS price_cache (
  ticker         TEXT NOT NULL,
  quote_date     TEXT NOT NULL,
  source         TEXT NOT NULL CHECK (source IN ('eodhd','manual')),
  close          REAL NOT NULL,                    -- ZAR (normalized at ingestion)
  adjusted_close REAL,
  currency       TEXT NOT NULL DEFAULT 'ZAR',
  fetched_at     TEXT NOT NULL,
  PRIMARY KEY (ticker, quote_date, source)
);
```

- `portfolio_positions` stays the holding anchor (one per investment;
  `entered_at` / `exited_at` / `exit_price` unchanged). Its `cost_basis` /
  `shares` columns become **legacy** — kept, ignored by readers; blended basis
  and total shares are derived from lots on read:
  `blendedBasis = (Σ shares·price + Σ fees) / Σ shares`.
- **Migration** (idempotent, additive): create both tables `IF NOT EXISTS`;
  for each existing position with zero lots, insert one founding lot from its
  `cost_basis`/`shares`/`entered_at`. Re-run is a no-op. No column drops.
  The founding-lot backfill (DML) runs in the existing schema init path in
  `packages/core/src/data/db.ts`, alongside the table creation, and is tested
  for re-run no-op there.
- **New positions** write the position row and founding lot atomically (one
  transaction). The legacy NOT NULL `cost_basis`/`shares` columns are still
  populated on write (readers ignore them).

## Core services (`packages/core/src/portfolio/`)

### `price-service.ts`
`refreshPrices(db, tickers, apiKey): PriceRefreshResult[]`
- Batch-fetch EODHD EOD closes for tickers whose newest `eodhd` row is older
  than today; upsert into `price_cache`.
- **ZAc→ZAR normalization here and only here** (÷100 when currency ZAc/ZAC),
  for both `close` and `adjusted_close`.
- Zod-validates the EODHD response; malformed payloads are rejected per ticker.
- Per-ticker failure isolation: returns `{ticker, close?, quoteDate?, stale}`
  for every requested ticker; never throws for a subset failure.
- `getCurrentPrice(db, ticker)`: newest `manual` row wins over `eodhd`
  (manual rows for unlisted tickers are never superseded by EODHD, which
  doesn't know them); falls back to newest `eodhd`.
- Manual overrides write `quote_date = today` (entry date); read precedence
  makes this safe.

### `portfolio-view.ts`
`buildPortfolioDashboard(db, opts): PortfolioDashboard`
- Joins active positions + lots + investments + latest scores + financials +
  price cache; calls the existing pure modules (position metrics,
  traffic-light, mos-alert, kelly-rebalance, brier from resolved journal
  entries, summary).
- Returns one typed contract: summary strip, holdings (each with lots,
  8 factors, return, weight, drift), MoS alerts, rebalance signals,
  calibration. All ratios remain **decimals** in core.
- Missing scores → factor status `'unknown'` (grey in UI); never fake greens;
  summary risk excludes unknown factors.
- Cost-basis method: average cost (documented in the module header).

`buildPortfolioHistory(db): ClosedPositionSummary[]`
- Closed positions joined with their post-mortems (Tetlock quadrant, Brier
  contribution, notes).

Both pure core (better-sqlite3 in, plain objects out) — shared by desktop IPC
and CLI `portfolio dashboard`.

## IPC + renderer

- `dhando:portfolio:dashboard` — triggers `refreshPrices` when cache is stale
  (skipped without an API key), then returns `buildPortfolioDashboard` output.
- `dhando:portfolio:history` — returns `buildPortfolioHistory` output.
- Extended position handlers: add lot, manual price override, close (exit
  price + optional notes → writes post-mortem).
- `usePortfolio()` hook: wraps both channels, loading/error state, refetch on
  the existing `changed` event.

### Page layout (single scrolling dashboard)
1. **Summary strip** — total value, return %, overall risk light, calibration
   badge, "⚠ N signals"; stale-price notice when any refresh failed.
2. **Holdings table** — per holding: ticker, 8 traffic-light dots (hover =
   factor name), return %, weight %, drift badge. Row expands to lots (date,
   shares, price, fees), blended basis, thesis snippet, add-lot and
   override-price actions.
3. **Alerts row** — MoS erosion panel (original → current MoS in pp,
   green/amber/red) beside rebalance panel (direction, drift pp, urgency).
4. **Calibration** — mean Brier, skill score, 10-bucket curve as bar strip,
   well-calibrated verdict. Empty state: "resolve journal predictions to see
   calibration."
5. **History (collapsed)** — closed positions with quadrant chip, expandable
   post-mortem.

**Formatting:** percentages at the UI boundary only (`0.182` → `18.2%`),
money as `R 1 234 567`. Core stays decimal.

**Close flow:** modal pre-fills exit price from latest cached price, shows
auto-computed quadrant + Brier contribution live, one optional "what
happened / lessons" textarea; closing writes position exit + post-mortem.

## Error handling

- Price refresh degrades, never blocks: no key → cached/manual prices +
  Settings notice; per-ticker failure → stale badge + quote date; total
  failure → page renders from cache.
- Migration idempotent (above). Zod at the EODHD boundary.

## Testing (TDD — tests first, failing, then implement)

- **Core:** lot aggregation math (blended basis incl. fees; founding-lot
  migration idempotence); price-service (ZAc fixture, manual-beats-eodhd,
  failure isolation, staleness window); dashboard assembly (joins, unknown
  factors, empty portfolio, calibration empty state); history assembly.
  EODHD mocked at fetch level.
- **Desktop:** `usePortfolio` states; summary strip, holdings expansion,
  percent formatting, stale badge, close-modal (jsdom).
- **CLI:** `portfolio dashboard` renders from the same assembler.
- **Manual gate:** full Electron run (`env -u ELECTRON_RUN_AS_NODE`,
  no-focus-steal launch): add lot → refresh prices → close position →
  eyeball dashboard.

## Out of scope

Sells/partial sells (shaped as future sell-lots), dividends, splits-as-events,
FIFO, multi-currency totals, OHLCV history, per-ticker fetch-failure backoff,
methodology pack (slice B), Deal Analyzer wiring (slice C).
