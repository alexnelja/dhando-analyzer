/**
 * portfolio-view.ts — read-side assemblers for the portfolio dashboard and
 * closed-position history, plus the close-with-post-mortem write operation.
 *
 * Cost-basis method: AVERAGE COST. The per-holding cost basis is the blended
 * average across all lots, fees included (see {@link aggregateLots}):
 * `(Σ shares·price + Σ fees) / Σ shares`. Positions with no lots (legacy rows)
 * fall back to the `portfolio_positions.cost_basis` / `shares` columns.
 *
 * Everything here is pure with respect to the network: db in, plain objects
 * out, NO fetch. Price refresh happens upstream (IPC layer) BEFORE calling the
 * assembler; this module only reads `price_cache` via {@link getCurrentPrice}.
 *
 * Honest-data policy: factors whose inputs are missing are reported with
 * status `'unknown'` (grey) — never faked green (or red). Per-holding overall
 * status and portfolio summary risk counts are derived from KNOWN statuses
 * only. Margin of Safety is also `'unknown'` when the price itself is a stale
 * proxy (intrinsic value / cost basis), since a MoS computed against a proxy
 * price is meaningless; no MoS alert is generated for such holdings.
 *
 * Kelly-optimal heuristic (interim, matches the CLI rebalance action):
 * `kellyOptimal = min(compositeScore / 200, 0.25)` with composite defaulting
 * to 50 when unscored. To be replaced by a proper Kelly calculation later.
 *
 * All ratios are decimals (0–1), never percentages.
 */

import type { DatabaseConnection } from '../data/db.js';
import { getInvestmentById, type InvestmentRow } from '../screener/watchlist.js';
import { getLatestScore } from '../screener/score-store.js';
import { updateJournalOutcome } from '../deal-analyzer/journal-store.js';
import {
  listActivePositions,
  getPosition,
  closePosition,
  type PortfolioPositionRow,
} from './position-store.js';
import { listLots, aggregateLots, type PortfolioLotRow } from './lot-store.js';
import { getCurrentPrice } from './price-service.js';
import { computePositionMetrics, type PositionMetrics } from './position.js';
import {
  scoreTrafficLight,
  type TrafficLight,
  type TrafficLightFactor,
} from './traffic-light.js';
import { computeMoSAlert, type MoSAlert } from './mos-alert.js';
import { generateRebalanceSignals, type RebalanceSignal } from './kelly-rebalance.js';
import { computeBrierCalibration, type BrierCalibrationResult } from './brier.js';
import { generatePostMortem, type PostMortemResult } from './post-mortem.js';
import {
  computePortfolioSummary,
  type PortfolioSummary,
  type PortfolioPositionSummaryInput,
} from './summary.js';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** Traffic-light status extended with 'unknown' (grey) for missing inputs. */
export type FactorStatus = TrafficLight | 'unknown';

/**
 * A traffic-light factor as rendered in the dashboard: identical to
 * {@link TrafficLightFactor} except the status may be `'unknown'` when the
 * underlying input was missing from the database.
 */
export type FactorView = Omit<TrafficLightFactor, 'status'> & { status: FactorStatus };

/** Where the holding's current price came from. */
export type PriceSource = 'manual' | 'eodhd' | 'intrinsic' | 'cost';

/** A single active holding as rendered on the dashboard. */
export interface HoldingView {
  /** Foreign key to the `investments` table. */
  investmentId: string;
  /** Primary key of the `portfolio_positions` row. */
  positionId: string;
  /** Investment display name. */
  name: string;
  /** Ticker symbol, or null for unlisted investments. */
  ticker: string | null;
  /** Total shares held (sum across lots, or legacy column). */
  shares: number;
  /** Blended average cost per share, fees included (average-cost method). */
  costBasis: number;
  /** Individual buy lots; empty for legacy positions without lot rows. */
  lots: PortfolioLotRow[];
  /** Current price per share used for valuation. */
  currentPrice: number;
  /** True when no cached market price existed and a proxy was used. */
  priceStale: boolean;
  /** Provenance of {@link currentPrice}. */
  priceSource: PriceSource;
  /** Intrinsic value per share from the investments table, or null. */
  intrinsicValue: number | null;
  /** Latest composite score (0–100), or null when unscored. */
  compositeScore: number | null;
  /** Position metrics (market value, return, weight, Kelly drift). */
  metrics: PositionMetrics;
  /** The 8 traffic-light factors; missing inputs are status 'unknown'. */
  factors: FactorView[];
  /** Worst status across KNOWN factors; 'unknown' if no factor is known. */
  overall: FactorStatus;
  /** ISO 8601 date-time the position was opened. */
  enteredAt: string;
}

/** A margin-of-safety alert tagged with the holding it belongs to. */
export interface HoldingAlert extends MoSAlert {
  investmentId: string;
  name: string;
}

/** The full dashboard payload consumed by the UI / CLI / IPC layer. */
export interface PortfolioDashboard {
  /** One entry per active position. */
  holdings: HoldingView[];
  /** Aggregate portfolio summary (known-status holdings only feed risk). */
  summary: PortfolioSummary;
  /** MoS alerts for holdings with an intrinsic value and a real market price. */
  alerts: HoldingAlert[];
  /** Kelly rebalance signals, one per holding. */
  rebalanceSignals: RebalanceSignal[];
  /** Brier calibration over resolved journal rows, or null when none resolved. */
  calibration: BrierCalibrationResult | null;
}

/** A closed position joined with its post-mortem. */
export interface PortfolioHistoryEntry {
  investmentId: string;
  name: string;
  ticker: string | null;
  /** Total shares that were held (from lots, or legacy column). */
  shares: number;
  /** Blended average cost per share at entry (average-cost method). */
  entryPrice: number;
  /** Exit price per share recorded at close. */
  exitPrice: number;
  enteredAt: string;
  exitedAt: string;
  /** Tetlock process/outcome post-mortem, recomputed from stored data. */
  postMortem: PostMortemResult;
  /** Journal `lessons` text (includes appended close notes), or null. */
  notes: string | null;
}

/** Input for {@link closePositionWithPostMortem}. */
export interface ClosePositionInput {
  investmentId: string;
  /** Exit price per share. */
  exitPrice: number;
  /** Optional free-text note appended to the journal `lessons` column. */
  notes?: string;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** Default predicted probability when no journal entry recorded one. */
const DEFAULT_PREDICTED_PROBABILITY = 0.5;
/** Default composite score for the Kelly heuristic when unscored. */
const DEFAULT_COMPOSITE = 50;
/** Cap on the Kelly-optimal weight heuristic. */
const KELLY_CAP = 0.25;

/** Raw journal row used internally (snake_case, subset of columns). */
interface RawJournalRow {
  id: string;
  thesis: string | null;
  predicted_probability: number | null;
  actual_outcome: number | null;
  key_assumptions_json: string | null;
  lessons: string | null;
}

/** Latest journal row for an investment, or undefined. */
function getLatestJournalRow(
  db: DatabaseConnection,
  investmentId: string,
): RawJournalRow | undefined {
  return db.get<RawJournalRow>(
    `SELECT id, thesis, predicted_probability, actual_outcome, key_assumptions_json, lessons
     FROM decision_journal
     WHERE investment_id = ?
     ORDER BY created_at DESC, rowid DESC
     LIMIT 1`,
    investmentId,
  );
}

/** Latest sentiment score for an investment, or undefined when none exists. */
function getLatestSentimentScore(
  db: DatabaseConnection,
  investmentId: string,
): number | undefined {
  const row = db.get<{ score: number }>(
    `SELECT score FROM sentiment
     WHERE investment_id = ?
     ORDER BY date DESC, rowid DESC
     LIMIT 1`,
    investmentId,
  );
  return row?.score;
}

/**
 * Resolve shares + blended cost basis for a position.
 * Guards the empty-lot case: {@link aggregateLots} throws on an empty array,
 * so legacy positions without lots fall back to the position columns.
 */
function resolveBasis(
  position: PortfolioPositionRow,
  lots: PortfolioLotRow[],
): { shares: number; costBasis: number } {
  if (lots.length > 0) {
    const agg = aggregateLots(lots);
    return { shares: agg.totalShares, costBasis: agg.blendedCostBasis };
  }
  return { shares: position.shares, costBasis: position.costBasis };
}

/**
 * Resolve the current price for a holding.
 * Precedence: price_cache (manual beats eodhd, via getCurrentPrice) →
 * investments.intrinsic_value → blended cost basis. Anything other than a
 * cached market price is flagged stale.
 */
function resolvePrice(
  db: DatabaseConnection,
  inv: InvestmentRow | undefined,
  costBasis: number,
): { price: number; stale: boolean; source: PriceSource } {
  if (inv?.ticker) {
    const cached = getCurrentPrice(db, inv.ticker);
    if (cached) {
      return { price: cached.close, stale: false, source: cached.source };
    }
  }
  if (inv?.intrinsic_value != null) {
    return { price: inv.intrinsic_value, stale: true, source: 'intrinsic' };
  }
  return { price: costBasis, stale: true, source: 'cost' };
}

/** Worst status across known factors; 'unknown' when none are known. */
function overallOfKnown(factors: FactorView[]): FactorStatus {
  const known = factors.filter((f) => f.status !== 'unknown');
  if (known.length === 0) return 'unknown';
  if (known.some((f) => f.status === 'red')) return 'red';
  if (known.some((f) => f.status === 'amber')) return 'amber';
  return 'green';
}

/** Safely parse a key_assumptions_json column. */
function parseAssumptions(json: string | null | undefined): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(json ?? '{}');
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** Intermediate per-holding data gathered in pass 1 (before weights exist). */
interface RawHolding {
  position: PortfolioPositionRow;
  inv: InvestmentRow | undefined;
  lots: PortfolioLotRow[];
  shares: number;
  costBasis: number;
  price: number;
  priceStale: boolean;
  priceSource: PriceSource;
  compositeScore: number | null;
  altmanZ: number | undefined;
  piotroskiF: number | undefined;
  beneishM: number | undefined;
  sentiment: number | undefined;
}

/** Gather all per-holding inputs for one active position. */
function gatherRawHolding(db: DatabaseConnection, position: PortfolioPositionRow): RawHolding {
  const inv = getInvestmentById(db, position.investmentId);
  const lots = listLots(db, position.id);
  const { shares, costBasis } = resolveBasis(position, lots);
  const { price, stale, source } = resolvePrice(db, inv, costBasis);

  return {
    position,
    inv,
    lots,
    shares,
    costBasis,
    price,
    priceStale: stale,
    priceSource: source,
    compositeScore: getLatestScore(db, position.investmentId, 'composite')?.value ?? null,
    altmanZ: getLatestScore(db, position.investmentId, 'altman_z')?.value,
    piotroskiF: getLatestScore(db, position.investmentId, 'piotroski_f')?.value,
    beneishM: getLatestScore(db, position.investmentId, 'beneish_m')?.value,
    sentiment: getLatestSentimentScore(db, position.investmentId),
  };
}

/**
 * Score the 8 traffic-light factors for a holding, then post-hoc replace the
 * factors whose inputs were missing with status 'unknown'. The underlying
 * traffic-light module is wrapped, not modified: missing inputs are passed as
 * placeholder zeros purely so the call succeeds, and the resulting statuses
 * for those factors are discarded.
 */
function scoreFactors(raw: RawHolding, kellyDriftAbsolute: number): FactorView[] {
  const { inv } = raw;

  const intrinsic = inv?.intrinsic_value ?? null;
  // MoS is only honest against a real market price.
  const mosKnown = intrinsic != null && !raw.priceStale;
  const mos = mosKnown ? (intrinsic - raw.price) / intrinsic : 0;

  const missing = new Set<string>();
  if (!mosKnown) missing.add('Margin of Safety');
  if (inv?.moat_score == null) missing.add('Moat');
  if (inv?.management_score == null) missing.add('Management');
  if (raw.altmanZ === undefined) missing.add('Altman Z-Score');
  if (raw.piotroskiF === undefined) missing.add('Piotroski F-Score');
  if (raw.beneishM === undefined) missing.add('Beneish M-Score');
  if (raw.sentiment === undefined) missing.add('Sentiment');

  const result = scoreTrafficLight({
    marginOfSafety: mos,
    moatScore: inv?.moat_score ?? 0,
    managementScore: inv?.management_score ?? 0,
    altmanZScore: raw.altmanZ ?? 0,
    piotroskiFScore: raw.piotroskiF ?? 0,
    beneishMScore: raw.beneishM ?? 0,
    kellyDriftAbsolute,
    sentimentScore: raw.sentiment ?? 0,
  });

  return result.factors.map((f) =>
    missing.has(f.name) ? { ...f, status: 'unknown' as const } : f,
  );
}

/** Brier calibration over ALL resolved journal rows, or null when none. */
function loadCalibration(db: DatabaseConnection): BrierCalibrationResult | null {
  const rows = db.all<{ predicted_probability: number; actual_outcome: number }>(
    `SELECT predicted_probability, actual_outcome
     FROM decision_journal
     WHERE predicted_probability IS NOT NULL AND actual_outcome IS NOT NULL`,
  );
  if (rows.length === 0) return null;
  return computeBrierCalibration({
    predictions: rows.map((r) => ({
      predictedProbability: r.predicted_probability,
      actualOutcome: r.actual_outcome,
    })),
  });
}

/** Build a history entry for one closed position. */
function buildHistoryEntry(
  db: DatabaseConnection,
  position: PortfolioPositionRow,
): PortfolioHistoryEntry {
  const inv = getInvestmentById(db, position.investmentId);
  const lots = listLots(db, position.id);
  const { shares, costBasis } = resolveBasis(position, lots);
  const journal = getLatestJournalRow(db, position.investmentId);

  const exitPrice = position.exitPrice ?? costBasis;
  const exitedAt = position.exitedAt ?? position.enteredAt;

  // Prefer the resolved journal outcome; otherwise derive from price data alone.
  const actualOutcome =
    journal?.actual_outcome ?? (exitPrice > costBasis ? 1 : 0);
  const predictedProbability =
    journal?.predicted_probability ?? DEFAULT_PREDICTED_PROBABILITY;

  const holdingPeriodDays = Math.max(
    0,
    Math.round((Date.parse(exitedAt) - Date.parse(position.enteredAt)) / 86_400_000),
  );

  const postMortem = generatePostMortem({
    name: inv?.name ?? position.investmentId,
    originalThesis: journal?.thesis ?? 'No thesis recorded.',
    predictedProbability,
    actualOutcome,
    entryPrice: costBasis,
    exitPrice,
    holdingPeriodDays,
    moatScoreAtEntry: inv?.moat_score ?? 3,
    moatScoreAtExit: inv?.moat_score ?? 3,
    keyAssumptions: parseAssumptions(journal?.key_assumptions_json),
  });

  return {
    investmentId: position.investmentId,
    name: inv?.name ?? position.investmentId,
    ticker: inv?.ticker ?? null,
    shares,
    entryPrice: costBasis,
    exitPrice,
    enteredAt: position.enteredAt,
    exitedAt,
    postMortem,
    notes: journal?.lessons ?? null,
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Assemble the full portfolio dashboard from the database.
 *
 * Joins active positions + lots + investments + latest scores + sentiment +
 * cached prices, and delegates all computation to the existing pure modules.
 * Read-only: never fetches, never writes.
 *
 * @param db - Active database connection.
 * @returns {@link PortfolioDashboard} — holdings, summary, alerts, signals, calibration.
 */
export function buildPortfolioDashboard(db: DatabaseConnection): PortfolioDashboard {
  const calibration = loadCalibration(db);

  // Pass 1: gather raw inputs. Positions with non-positive shares or basis
  // cannot be valued (computePositionMetrics throws); skip them defensively.
  const raws = listActivePositions(db)
    .map((p) => gatherRawHolding(db, p))
    .filter((r) => r.shares > 0 && r.costBasis > 0);

  const totalValue = raws.reduce((sum, r) => sum + r.shares * r.price, 0);

  if (raws.length === 0 || totalValue <= 0) {
    return {
      holdings: [],
      summary: computePortfolioSummary({ positions: [], calibration: calibration ?? undefined }),
      alerts: [],
      rebalanceSignals: [],
      calibration,
    };
  }

  // Pass 2: metrics + factors (needs totalValue for weights).
  const holdings: HoldingView[] = raws.map((raw) => {
    const kellyOptimal = Math.min(
      (raw.compositeScore ?? DEFAULT_COMPOSITE) / 200,
      KELLY_CAP,
    );
    const metrics = computePositionMetrics({
      costBasis: raw.costBasis,
      currentPrice: raw.price,
      shares: raw.shares,
      totalPortfolioValue: totalValue,
      kellyOptimal,
    });
    const factors = scoreFactors(raw, metrics.driftAbsolute);

    return {
      investmentId: raw.position.investmentId,
      positionId: raw.position.id,
      name: raw.inv?.name ?? raw.position.investmentId,
      ticker: raw.inv?.ticker ?? null,
      shares: raw.shares,
      costBasis: raw.costBasis,
      lots: raw.lots,
      currentPrice: raw.price,
      priceStale: raw.priceStale,
      priceSource: raw.priceSource,
      intrinsicValue: raw.inv?.intrinsic_value ?? null,
      compositeScore: raw.compositeScore,
      metrics,
      factors,
      overall: overallOfKnown(factors),
      enteredAt: raw.position.enteredAt,
    };
  });

  // Summary risk receives only holdings whose overall status is KNOWN.
  const summaryPositions: PortfolioPositionSummaryInput[] = holdings
    .filter((h) => h.overall !== 'unknown')
    .map((h) => ({
      marketValue: h.metrics.marketValue,
      compositeScore: h.compositeScore ?? 0,
      trafficLight: h.overall as TrafficLight,
    }));
  const summary = computePortfolioSummary({
    positions: summaryPositions,
    calibration: calibration ?? undefined,
  });

  // MoS alerts: only when intrinsic value exists AND the price is a real quote.
  const alerts: HoldingAlert[] = holdings
    .filter((h) => h.intrinsicValue != null && !h.priceStale)
    .map((h) => ({
      investmentId: h.investmentId,
      name: h.name,
      ...computeMoSAlert({
        intrinsicValue: h.intrinsicValue as number,
        currentPrice: h.currentPrice,
      }),
    }));

  const rebalanceSignals = generateRebalanceSignals(
    holdings.map((h) => ({
      investmentId: h.investmentId,
      name: h.name,
      currentWeight: h.metrics.currentWeight,
      kellyOptimal: h.metrics.kellyOptimal,
    })),
  );

  return { holdings, summary, alerts, rebalanceSignals, calibration };
}

/**
 * Close a position, resolve its decision-journal entry, and return the
 * resulting history entry (Tetlock post-mortem included).
 *
 * Behaviour:
 * - Closes via the existing {@link closePosition} (throws if no position).
 * - `actualOutcome = 1` iff `exitPrice > blended cost basis`, else `0`
 *   (average-cost method; falls back to legacy `cost_basis` when no lots).
 * - When a journal row exists, resolves it via {@link updateJournalOutcome}
 *   and appends `notes` to its `lessons` column. When NO journal row exists
 *   the close still succeeds (updateJournalOutcome is guarded — it throws on
 *   missing ids) and the post-mortem derives from price data alone.
 *
 * @param db - Active database connection.
 * @param input - Investment id, exit price, optional notes.
 * @returns The {@link PortfolioHistoryEntry} for the just-closed position.
 * @throws {Error} If no position exists for the investment.
 */
export function closePositionWithPostMortem(
  db: DatabaseConnection,
  input: ClosePositionInput,
): PortfolioHistoryEntry {
  const position = getPosition(db, input.investmentId);
  if (!position) {
    throw new Error(
      `closePositionWithPostMortem: no position found for investment "${input.investmentId}"`,
    );
  }

  const lots = listLots(db, position.id);
  const { costBasis } = resolveBasis(position, lots);

  closePosition(db, input.investmentId, input.exitPrice);

  // Guard: updateJournalOutcome throws on a missing id, so only resolve when
  // a journal row actually exists for this investment.
  const journal = getLatestJournalRow(db, input.investmentId);
  if (journal) {
    const actualOutcome = input.exitPrice > costBasis ? 1 : 0;
    updateJournalOutcome(db, journal.id, actualOutcome);

    if (input.notes) {
      const lessons = journal.lessons ? `${journal.lessons}\n${input.notes}` : input.notes;
      db.run(`UPDATE decision_journal SET lessons = ? WHERE id = ?`, lessons, journal.id);
    }
  }

  const closed = getPosition(db, input.investmentId);
  // getPosition cannot return undefined here — we just updated the row.
  return buildHistoryEntry(db, closed ?? position);
}

/**
 * Assemble the closed-position history: every exited position joined with
 * its investment, lots, and decision-journal data, with the Tetlock
 * post-mortem recomputed from stored values.
 *
 * @param db - Active database connection.
 * @returns Array of {@link PortfolioHistoryEntry}, most recently exited first.
 */
export function buildPortfolioHistory(db: DatabaseConnection): PortfolioHistoryEntry[] {
  const closed = db.all<{
    id: string;
    investment_id: string;
    cost_basis: number;
    shares: number;
    entered_at: string;
    exited_at: string;
    exit_price: number | null;
  }>(
    `SELECT * FROM portfolio_positions
     WHERE exited_at IS NOT NULL
     ORDER BY exited_at DESC`,
  );

  return closed.map((row) =>
    buildHistoryEntry(db, {
      id: row.id,
      investmentId: row.investment_id,
      costBasis: row.cost_basis,
      shares: row.shares,
      enteredAt: row.entered_at,
      exitedAt: row.exited_at,
      exitPrice: row.exit_price,
    }),
  );
}
