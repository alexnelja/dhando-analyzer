import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createDatabase, type DatabaseConnection } from '../../src/data/db.js';
import { createPositionWithLot, addLot } from '../../src/portfolio/lot-store.js';
import { upsertPosition, getPosition } from '../../src/portfolio/position-store.js';
import { saveScore } from '../../src/screener/score-store.js';
import { setManualPrice } from '../../src/portfolio/price-service.js';
import {
  createJournalEntry,
  updateJournalOutcome,
} from '../../src/deal-analyzer/journal-store.js';
import {
  buildPortfolioDashboard,
  buildPortfolioHistory,
  closePositionWithPostMortem,
} from '../../src/portfolio/portfolio-view.js';

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

const INV = 'inv-view-001';
const TICKER = 'TST.JSE';
const NOW = '2026-01-02T00:00:00.000Z';

interface SeedInvestmentOpts {
  id?: string;
  ticker?: string | null;
  intrinsicValue?: number | null;
  moatScore?: number | null;
  managementScore?: number | null;
}

function seedInvestment(db: DatabaseConnection, opts: SeedInvestmentOpts = {}): string {
  const id = opts.id ?? INV;
  db.run(
    `INSERT INTO investments
       (id, type, name, ticker, intrinsic_value, moat_score, management_score, created_at, updated_at)
     VALUES (?, 'listed_stock', ?, ?, ?, ?, ?, ?, ?)`,
    id,
    `Company ${id}`,
    opts.ticker === undefined ? TICKER : opts.ticker,
    opts.intrinsicValue === undefined ? 800 : opts.intrinsicValue,
    opts.moatScore === undefined ? 4 : opts.moatScore,
    opts.managementScore === undefined ? 4 : opts.managementScore,
    NOW,
    NOW,
  );
  return id;
}

/** Two lots: 100 @ 500 (no fees) + 50 @ 560 (R30 fees) → blended 520.20 over 150 shares. */
function seedPositionWithTwoLots(db: DatabaseConnection, investmentId: string = INV): string {
  const positionId = createPositionWithLot(db, {
    investmentId,
    shares: 100,
    price: 500,
    acquiredAt: NOW,
  });
  addLot(db, {
    positionId,
    shares: 50,
    price: 560,
    fees: 30,
    acquiredAt: '2026-02-01T00:00:00.000Z',
  });
  return positionId;
}

function seedScores(db: DatabaseConnection, investmentId: string = INV): void {
  saveScore(db, { investmentId, scoreType: 'altman_z', value: 3.5 });
  saveScore(db, { investmentId, scoreType: 'piotroski_f', value: 8 });
  saveScore(db, { investmentId, scoreType: 'beneish_m', value: -3.0 });
  saveScore(db, { investmentId, scoreType: 'composite', value: 70 });
}

function seedSentiment(db: DatabaseConnection, investmentId: string = INV, score = 0.5): void {
  db.run(
    `INSERT INTO sentiment (id, investment_id, source, headline, score, confidence, date)
     VALUES (?, ?, 'news', 'Test headline', ?, 0.9, ?)`,
    `sent-${investmentId}`,
    investmentId,
    score,
    '2026-06-10',
  );
}

const BLENDED_BASIS = (100 * 500 + 50 * 560 + 30) / 150; // 520.2

// ---------------------------------------------------------------------------
// buildPortfolioDashboard
// ---------------------------------------------------------------------------

describe('buildPortfolioDashboard', () => {
  let db: DatabaseConnection;

  beforeEach(() => {
    db = createDatabase(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('assembles a holding with blended lot basis, metrics, 8 factors, and lots', () => {
    seedInvestment(db);
    seedPositionWithTwoLots(db);
    seedScores(db);
    seedSentiment(db);
    setManualPrice(db, TICKER, 600);

    const dash = buildPortfolioDashboard(db);

    expect(dash.holdings).toHaveLength(1);
    const h = dash.holdings[0];

    expect(h.investmentId).toBe(INV);
    expect(h.shares).toBe(150);
    expect(h.costBasis).toBeCloseTo(BLENDED_BASIS, 6);
    expect(h.lots).toHaveLength(2);

    expect(h.currentPrice).toBe(600);
    expect(h.priceStale).toBe(false);
    expect(h.metrics.marketValue).toBeCloseTo(150 * 600, 6);
    expect(h.metrics.returnPct).toBeCloseTo((600 - BLENDED_BASIS) / BLENDED_BASIS, 6);
    expect(h.metrics.currentWeight).toBeCloseTo(1, 6);

    expect(h.factors).toHaveLength(8);
    const names = h.factors.map((f) => f.name);
    expect(names).toContain('Margin of Safety');
    expect(names).toContain('Kelly Drift');
    // All inputs supplied → no unknowns
    expect(h.factors.every((f) => f.status !== 'unknown')).toBe(true);
  });

  it('marks factors as unknown (never fake green) when score/sentiment inputs are missing', () => {
    seedInvestment(db);
    seedPositionWithTwoLots(db);
    setManualPrice(db, TICKER, 600);
    // NO scores rows, NO sentiment row

    const dash = buildPortfolioDashboard(db);
    const h = dash.holdings[0];

    const byName = Object.fromEntries(h.factors.map((f) => [f.name, f.status]));
    expect(byName['Altman Z-Score']).toBe('unknown');
    expect(byName['Piotroski F-Score']).toBe('unknown');
    expect(byName['Beneish M-Score']).toBe('unknown');
    expect(byName['Sentiment']).toBe('unknown');
    // Known factors still scored
    expect(byName['Moat']).toBe('green');
    expect(byName['Management']).toBe('green');
    // MoS: (800 - 600) / 800 = 0.25 → green
    expect(byName['Margin of Safety']).toBe('green');

    // Per-holding overall derives from KNOWN statuses only.
    // Kelly drift is red (weight 1 vs optimal 0.25), so overall is red —
    // but crucially, not because unknown factors were faked as red or green.
    expect(h.overall).not.toBe('unknown');

    // Summary risk counts derive from per-holding overall (known factors only)
    expect(
      dash.summary.greenCount + dash.summary.amberCount + dash.summary.redCount,
    ).toBe(1);
  });

  it('falls back to intrinsic value with priceStale=true when no cached price exists', () => {
    seedInvestment(db); // intrinsic_value = 800
    seedPositionWithTwoLots(db);
    seedScores(db);
    seedSentiment(db);
    // NO price_cache row

    const dash = buildPortfolioDashboard(db);
    const h = dash.holdings[0];

    expect(h.priceStale).toBe(true);
    expect(h.currentPrice).toBe(800);
    // MoS cannot be honestly computed against a proxy price → unknown
    const mos = h.factors.find((f) => f.name === 'Margin of Safety');
    expect(mos?.status).toBe('unknown');
    // No MoS alert fabricated from a stale price
    expect(dash.alerts).toHaveLength(0);
  });

  it('degrades a zero-lot legacy position to cost_basis/shares columns with empty lots', () => {
    const inv2 = seedInvestment(db, { id: 'inv-legacy', ticker: null, intrinsicValue: null });
    // upsertPosition AFTER createDatabase → no founding-lot backfill runs
    upsertPosition(db, { investmentId: inv2, costBasis: 100, shares: 10, enteredAt: NOW });

    const dash = buildPortfolioDashboard(db);

    expect(dash.holdings).toHaveLength(1);
    const h = dash.holdings[0];
    expect(h.lots).toEqual([]);
    expect(h.costBasis).toBe(100);
    expect(h.shares).toBe(10);
    // No ticker, no intrinsic → price falls back to cost basis, flagged stale
    expect(h.priceStale).toBe(true);
    expect(h.currentPrice).toBe(100);
  });

  it('produces alerts and rebalance signals via the existing pure modules', () => {
    seedInvestment(db);
    seedPositionWithTwoLots(db);
    seedScores(db);
    seedSentiment(db);
    setManualPrice(db, TICKER, 600);

    const dash = buildPortfolioDashboard(db);

    expect(dash.alerts).toHaveLength(1);
    expect(dash.alerts[0].investmentId).toBe(INV);
    // MoS = (800 - 600) / 800 = 0.25 → green
    expect(dash.alerts[0].currentMoS).toBeCloseTo(0.25, 6);
    expect(dash.alerts[0].status).toBe('green');

    expect(dash.rebalanceSignals).toHaveLength(1);
    const sig = dash.rebalanceSignals[0];
    expect(sig.investmentId).toBe(INV);
    // weight 1 vs kellyOptimal min(70/200, 0.25) = 0.25 → trim, high urgency
    expect(sig.optimalWeight).toBeCloseTo(0.25, 6);
    expect(sig.action).toBe('trim');
    expect(sig.urgency).toBe('high');
  });

  it('computes calibration from resolved journal rows only, null when none resolved', () => {
    seedInvestment(db);
    seedPositionWithTwoLots(db);
    setManualPrice(db, TICKER, 600);

    // Unresolved entry only → calibration null
    createJournalEntry(db, {
      investmentId: INV,
      entryType: 'buy',
      thesis: 'Cheap quality',
      predictedProbability: 0.7,
    });
    expect(buildPortfolioDashboard(db).calibration).toBeNull();

    // Resolve it; add a second unresolved one
    const resolvedId = createJournalEntry(db, {
      investmentId: INV,
      entryType: 'review',
      predictedProbability: 0.8,
    });
    updateJournalOutcome(db, resolvedId, 1);

    const dash = buildPortfolioDashboard(db);
    expect(dash.calibration).not.toBeNull();
    expect(dash.calibration!.totalPredictions).toBe(1);
    expect(dash.summary.calibrationScore).toBe(dash.calibration!.skillScore);
  });

  it('returns a zeroed summary and empty arrays for an empty portfolio', () => {
    const dash = buildPortfolioDashboard(db);

    expect(dash.holdings).toEqual([]);
    expect(dash.alerts).toEqual([]);
    expect(dash.rebalanceSignals).toEqual([]);
    expect(dash.calibration).toBeNull();
    expect(dash.summary.totalPositions).toBe(0);
    expect(dash.summary.totalValue).toBe(0);
    expect(dash.summary.weightedCompositeScore).toBe(0);
    expect(dash.summary.overallRisk).toBe('low');
  });
});

// ---------------------------------------------------------------------------
// closePositionWithPostMortem + buildPortfolioHistory
// ---------------------------------------------------------------------------

describe('closePositionWithPostMortem', () => {
  let db: DatabaseConnection;

  beforeEach(() => {
    db = createDatabase(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('closes the position, resolves the journal (win), and appends notes to lessons', () => {
    seedInvestment(db);
    seedPositionWithTwoLots(db);
    createJournalEntry(db, {
      investmentId: INV,
      entryType: 'buy',
      thesis: 'Cheap quality compounder',
      predictedProbability: 0.75,
      lessons: 'Initial note.',
    });

    // exitPrice 700 > blended basis 520.2 → actualOutcome = 1
    const entry = closePositionWithPostMortem(db, {
      investmentId: INV,
      exitPrice: 700,
      notes: 'Sold on valuation.',
    });

    const pos = getPosition(db, INV);
    expect(pos?.exitedAt).not.toBeNull();
    expect(pos?.exitPrice).toBe(700);

    const journal = db.get<{ actual_outcome: number; brier_score: number; lessons: string }>(
      `SELECT actual_outcome, brier_score, lessons FROM decision_journal WHERE investment_id = ?`,
      INV,
    );
    expect(journal?.actual_outcome).toBe(1);
    expect(journal?.brier_score).toBeCloseTo((0.75 - 1) ** 2, 6);
    expect(journal?.lessons).toContain('Initial note.');
    expect(journal?.lessons).toContain('Sold on valuation.');

    // |0.75 - 1| = 0.25 < 0.3 → good process; return > 0 → good outcome
    expect(entry.postMortem.quadrant).toBe('Good Process, Good Outcome');

    // History reflects the same entry, with Tetlock quadrant + notes
    const history = buildPortfolioHistory(db);
    expect(history).toHaveLength(1);
    expect(history[0].investmentId).toBe(INV);
    expect(history[0].postMortem.quadrant).toBe('Good Process, Good Outcome');
    expect(history[0].notes).toContain('Sold on valuation.');
    expect(history[0].entryPrice).toBeCloseTo(BLENDED_BASIS, 6);
    expect(history[0].exitPrice).toBe(700);
  });

  it('resolves the journal as a loss when exitPrice <= blended basis', () => {
    seedInvestment(db);
    seedPositionWithTwoLots(db);
    createJournalEntry(db, {
      investmentId: INV,
      entryType: 'buy',
      thesis: 'Thesis',
      predictedProbability: 0.8,
    });

    closePositionWithPostMortem(db, { investmentId: INV, exitPrice: 400 });

    const journal = db.get<{ actual_outcome: number }>(
      `SELECT actual_outcome FROM decision_journal WHERE investment_id = ?`,
      INV,
    );
    expect(journal?.actual_outcome).toBe(0);
  });

  it('still closes and renders a history entry when NO journal row exists', () => {
    const inv2 = seedInvestment(db, { id: 'inv-nojournal', ticker: null });
    upsertPosition(db, { investmentId: inv2, costBasis: 100, shares: 10, enteredAt: NOW });

    // Must not throw despite updateJournalOutcome throwing on missing ids
    const entry = closePositionWithPostMortem(db, { investmentId: inv2, exitPrice: 150 });

    expect(getPosition(db, inv2)?.exitedAt).not.toBeNull();

    // Quadrant derived from price data alone: default predicted 0.5,
    // outcome 1 (150 > 100) → |0.5 - 1| = 0.5 → poor process, good outcome
    expect(entry.postMortem.quadrant).toBe('Poor Process, Good Outcome');
    expect(entry.notes).toBeNull();

    const history = buildPortfolioHistory(db);
    expect(history).toHaveLength(1);
    expect(history[0].postMortem.quadrant).toBe('Poor Process, Good Outcome');
  });
});

describe('buildPortfolioHistory', () => {
  let db: DatabaseConnection;

  beforeEach(() => {
    db = createDatabase(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('returns an empty array when no positions are closed', () => {
    seedInvestment(db);
    seedPositionWithTwoLots(db);
    expect(buildPortfolioHistory(db)).toEqual([]);
  });

  it('joins closed positions with resolved journal data and recomputes the post-mortem', () => {
    seedInvestment(db);
    seedPositionWithTwoLots(db);
    createJournalEntry(db, {
      investmentId: INV,
      entryType: 'buy',
      thesis: 'Wide moat at a discount',
      predictedProbability: 0.9,
      lessons: 'Watch working capital.',
    });
    closePositionWithPostMortem(db, { investmentId: INV, exitPrice: 450 });

    const history = buildPortfolioHistory(db);
    expect(history).toHaveLength(1);
    const e = history[0];

    expect(e.shares).toBe(150);
    expect(e.entryPrice).toBeCloseTo(BLENDED_BASIS, 6);
    expect(e.exitPrice).toBe(450);
    // loss: 450 < 520.2 → outcome 0; |0.9 - 0| = 0.9 → poor process
    expect(e.postMortem.quadrant).toBe('Poor Process, Poor Outcome');
    expect(e.postMortem.thesisReview).toContain('Wide moat at a discount');
    expect(e.notes).toContain('Watch working capital.');
  });
});
