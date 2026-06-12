// @vitest-environment jsdom
/**
 * Component tests for the Portfolio dashboard sections.
 *
 * Renders each section with fixture payloads typed as the real
 * PortfolioDashboard interfaces from @dhando/core — field names must match
 * the assembler exactly. Formatting rules under test:
 * - all percentages via formatPct ('18.2%' — never the raw '0.182' decimal)
 * - money via formatZAR ('R 1 234')
 * - 'unknown' factor dots render grey with a "no data" title
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import React from 'react';

// vitest runs without `globals: true`, so RTL's automatic cleanup never
// registers — without this, renders accumulate across tests in this file.
afterEach(cleanup);
import type {
  PortfolioDashboard,
  HoldingView,
  FactorView,
  HoldingAlert,
  RebalanceSignal,
  PortfolioHistoryEntry,
  BrierCalibrationResult,
} from '@dhando/core';
import { SummaryStrip } from '../SummaryStrip.js';
import { HoldingsTable } from '../HoldingsTable.js';
import { AlertsRow } from '../AlertsRow.js';
import { CalibrationSection } from '../CalibrationSection.js';
import { HistorySection } from '../HistorySection.js';
import { CloseModal } from '../CloseModal.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const FACTOR_NAMES = [
  'Margin of Safety',
  'Moat',
  'Management',
  'Altman Z-Score',
  'Piotroski F-Score',
  'Beneish M-Score',
  'Kelly Drift',
  'Sentiment',
];

function makeFactors(overrides: Partial<Record<string, FactorView['status']>> = {}): FactorView[] {
  return FACTOR_NAMES.map((name) => ({
    name,
    status: overrides[name] ?? 'green',
    value: 0.5,
    threshold: { green: 'g', amber: 'a', red: 'r' },
  }));
}

function makeHolding(overrides: Partial<HoldingView> = {}): HoldingView {
  return {
    investmentId: 'inv-1',
    positionId: 'pos-1',
    name: 'Sasol Ltd',
    ticker: 'SOL',
    shares: 100,
    costBasis: 250,
    lots: [
      {
        id: 'lot-1',
        positionId: 'pos-1',
        shares: 100,
        price: 248,
        fees: 200,
        currency: 'ZAR',
        acquiredAt: '2026-01-15T09:00:00.000Z',
        note: null,
      },
    ],
    currentPrice: 295.5,
    priceStale: false,
    priceSource: 'eodhd',
    intrinsicValue: 400,
    compositeScore: 72,
    metrics: {
      marketValue: 29550,
      returnPct: 0.182,
      returnAbsolute: 4550,
      currentWeight: 0.45,
      kellyOptimal: 0.25,
      driftFromOptimal: 0.2,
      driftAbsolute: 0.2,
      overweight: true,
    },
    factors: makeFactors(),
    overall: 'green',
    enteredAt: '2026-01-15T09:00:00.000Z',
    ...overrides,
  };
}

function makeSignal(overrides: Partial<RebalanceSignal> = {}): RebalanceSignal {
  return {
    investmentId: 'inv-1',
    name: 'Sasol Ltd',
    action: 'trim',
    currentWeight: 0.45,
    optimalWeight: 0.25,
    drift: 0.2,
    urgency: 'high',
    message: 'Trim Sasol Ltd',
    ...overrides,
  };
}

function makeAlert(overrides: Partial<HoldingAlert> = {}): HoldingAlert {
  return {
    investmentId: 'inv-1',
    name: 'Sasol Ltd',
    currentMoS: 0.261,
    status: 'green',
    approachingValue: false,
    message: 'Margin of safety healthy at 26.1%',
    ...overrides,
  };
}

function makeCalibration(): BrierCalibrationResult {
  return {
    meanBrierScore: 0.18,
    skillScore: 0.28,
    calibrationCurve: Array.from({ length: 10 }, (_, i) => ({
      range: `${(i / 10).toFixed(2)}-${((i + 1) / 10).toFixed(2)}`,
      count: i === 6 ? 5 : 0,
      avgPredicted: i === 6 ? 0.65 : 0,
      avgActual: i === 6 ? 0.6 : 0,
      deviation: i === 6 ? -0.05 : 0,
    })),
    overconfidenceBias: 0.05,
    totalPredictions: 5,
    isWellCalibrated: true,
  };
}

function makeHistoryEntry(overrides: Partial<PortfolioHistoryEntry> = {}): PortfolioHistoryEntry {
  return {
    investmentId: 'inv-9',
    name: 'Kumba Iron Ore',
    ticker: 'KIO',
    shares: 50,
    entryPrice: 400,
    exitPrice: 380,
    enteredAt: '2025-06-01T09:00:00.000Z',
    exitedAt: '2026-02-01T09:00:00.000Z',
    postMortem: {
      name: 'Kumba Iron Ore',
      returnPct: -0.05,
      holdingPeriodDays: 245,
      processQuality: 'good',
      outcomeQuality: 'poor',
      quadrant: 'Good Process, Bad Outcome',
      brierContribution: 0.09,
      thesisReview: 'Thesis review text.',
      moatChange: 'Moat unchanged.',
      lessons: 'Stay the course; variance happens.',
    },
    notes: 'Iron ore price collapsed.',
    ...overrides,
  };
}

function makeDashboard(overrides: Partial<PortfolioDashboard> = {}): PortfolioDashboard {
  const holding = makeHolding();
  return {
    holdings: [holding],
    summary: {
      totalPositions: 1,
      totalValue: 29550,
      weightedCompositeScore: 72,
      greenCount: 1,
      amberCount: 0,
      redCount: 0,
      overallRisk: 'low',
      calibrationScore: 0.28,
      isWellCalibrated: true,
    },
    alerts: [makeAlert()],
    rebalanceSignals: [makeSignal()],
    calibration: makeCalibration(),
    ...overrides,
  };
}

const noop = () => {};

// ---------------------------------------------------------------------------
// SummaryStrip
// ---------------------------------------------------------------------------

describe('SummaryStrip', () => {
  it('formats total value with formatZAR and shows the actionable signal count', () => {
    render(<SummaryStrip dashboard={makeDashboard()} />);
    expect(screen.getByText('R 29 550')).toBeTruthy();
    expect(screen.getByText(/1 signal/)).toBeTruthy();
  });

  it('renders return as a percentage string, never a raw decimal', () => {
    const { container } = render(<SummaryStrip dashboard={makeDashboard()} />);
    // (29550 − 25000) / 25000 = 0.182 → '18.2%'
    expect(screen.getByText('18.2%')).toBeTruthy();
    expect(container.textContent).not.toContain('0.182');
  });

  it('shows a stale-price notice when any holding has priceStale', () => {
    const dash = makeDashboard();
    dash.holdings = [makeHolding({ priceStale: true, priceSource: 'cost' })];
    render(<SummaryStrip dashboard={dash} />);
    expect(screen.getByText(/stale/i)).toBeTruthy();
  });

  it('shows an em-dash calibration badge when there is no calibration score', () => {
    const dash = makeDashboard({ calibration: null });
    dash.summary = { ...dash.summary, calibrationScore: null, isWellCalibrated: null };
    render(<SummaryStrip dashboard={dash} />);
    expect(screen.getByText('—')).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// HoldingsTable
// ---------------------------------------------------------------------------

describe('HoldingsTable', () => {
  it('renders 8 factor dots with status classes, grey + "no data" title for unknown', () => {
    const holding = makeHolding({
      factors: makeFactors({ Moat: 'unknown', Sentiment: 'red', Management: 'amber' }),
    });
    const { container } = render(
      <HoldingsTable
        holdings={[holding]}
        rebalanceSignals={[]}
        onAddLot={noop}
        onOverridePrice={noop}
        onCloseRequest={noop}
      />,
    );
    const dots = container.querySelectorAll('[data-factor-dot]');
    expect(dots.length).toBe(8);
    const unknownDot = container.querySelector('.dot-unknown');
    expect(unknownDot).toBeTruthy();
    expect(unknownDot?.getAttribute('title')).toContain('no data');
    expect(container.querySelector('.dot-red')).toBeTruthy();
    expect(container.querySelector('.dot-amber')).toBeTruthy();
    expect(container.querySelectorAll('.dot-green').length).toBe(5);
  });

  it('shows return and weight as percentages — no raw decimals', () => {
    const { container } = render(
      <HoldingsTable
        holdings={[makeHolding()]}
        rebalanceSignals={[]}
        onAddLot={noop}
        onOverridePrice={noop}
        onCloseRequest={noop}
      />,
    );
    expect(screen.getByText('18.2%')).toBeTruthy();
    expect(screen.getByText('45.0%')).toBeTruthy();
    expect(container.textContent).not.toContain('0.182');
    expect(container.textContent).not.toContain('0.45');
  });

  it('shows a drift badge when the rebalance signal requires action', () => {
    render(
      <HoldingsTable
        holdings={[makeHolding()]}
        rebalanceSignals={[makeSignal({ action: 'trim', drift: 0.04 })]}
        onAddLot={noop}
        onOverridePrice={noop}
        onCloseRequest={noop}
      />,
    );
    expect(screen.getByText(/trim −4\.0pp/)).toBeTruthy();
  });

  it('expands on row click to show lots with formatZAR prices and blended basis', () => {
    render(
      <HoldingsTable
        holdings={[makeHolding()]}
        rebalanceSignals={[]}
        onAddLot={noop}
        onOverridePrice={noop}
        onCloseRequest={noop}
      />,
    );
    expect(screen.queryByText('R 248')).toBeNull();
    fireEvent.click(screen.getByText('SOL'));
    expect(screen.getByText('R 248')).toBeTruthy(); // lot price
    expect(screen.getByText(/blended basis/i)).toBeTruthy();
    expect(screen.getByText('R 250')).toBeTruthy(); // blended cost basis
  });

  it('submits the add-lot inline form via onAddLot', () => {
    const onAddLot = vi.fn();
    render(
      <HoldingsTable
        holdings={[makeHolding()]}
        rebalanceSignals={[]}
        onAddLot={onAddLot}
        onOverridePrice={noop}
        onCloseRequest={noop}
      />,
    );
    fireEvent.click(screen.getByText('SOL'));
    fireEvent.change(screen.getByLabelText(/lot shares/i), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText(/lot price/i), { target: { value: '300' } });
    fireEvent.click(screen.getByRole('button', { name: /add lot/i }));
    expect(onAddLot).toHaveBeenCalledWith(
      expect.objectContaining({ positionId: 'pos-1', shares: 10, price: 300 }),
    );
  });
});

// ---------------------------------------------------------------------------
// AlertsRow
// ---------------------------------------------------------------------------

describe('AlertsRow', () => {
  it('shows MoS erosion as percentages with pp delta, and rebalance urgency', () => {
    const holding = makeHolding(); // entry MoS = (400−250)/400 = 0.375 → 37.5%
    const { container } = render(
      <AlertsRow
        alerts={[makeAlert({ currentMoS: 0.261 })]}
        holdings={[holding]}
        rebalanceSignals={[makeSignal({ urgency: 'high' })]}
      />,
    );
    expect(screen.getByText(/37\.5%/)).toBeTruthy();
    expect(screen.getByText(/26\.1%/)).toBeTruthy();
    expect(screen.getByText(/11\.4pp/)).toBeTruthy();
    expect(screen.getByText(/high/i)).toBeTruthy();
    expect(container.textContent).not.toContain('0.261');
  });
});

// ---------------------------------------------------------------------------
// CalibrationSection
// ---------------------------------------------------------------------------

describe('CalibrationSection', () => {
  it('renders the empty state when calibration is null', () => {
    render(<CalibrationSection calibration={null} />);
    expect(screen.getByText(/resolve journal predictions to see calibration/i)).toBeTruthy();
  });

  it('renders skill score as a percentage and the well-calibrated verdict', () => {
    render(<CalibrationSection calibration={makeCalibration()} />);
    expect(screen.getByText(/28\.0%/)).toBeTruthy();
    expect(screen.getByText(/well calibrated/i)).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// HistorySection
// ---------------------------------------------------------------------------

describe('HistorySection', () => {
  it('shows closed positions with the Tetlock quadrant chip and post-mortem details', () => {
    render(<HistorySection history={[makeHistoryEntry()]} />);
    expect(screen.getByText('Good Process, Bad Outcome')).toBeTruthy();
    expect(screen.getByText(/Kumba Iron Ore/)).toBeTruthy();
    // post-mortem content present (inside an expandable region)
    expect(screen.getByText(/Stay the course/)).toBeTruthy();
    expect(screen.getByText(/Iron ore price collapsed/)).toBeTruthy();
  });

  it('renders an empty state when there are no closed positions', () => {
    render(<HistorySection history={[]} />);
    expect(screen.getByText(/no closed positions/i)).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// CloseModal
// ---------------------------------------------------------------------------

describe('CloseModal', () => {
  it('pre-fills the exit price from the current price and submits with notes', () => {
    const onConfirm = vi.fn();
    render(<CloseModal holding={makeHolding()} onConfirm={onConfirm} onCancel={noop} />);
    const priceInput = screen.getByLabelText(/exit price/i) as HTMLInputElement;
    expect(priceInput.value).toBe('295.5');
    fireEvent.change(screen.getByLabelText(/what happened/i), {
      target: { value: 'Thesis played out.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /confirm close/i }));
    expect(onConfirm).toHaveBeenCalledWith(295.5, 'Thesis played out.');
  });

  it('omits notes when the textarea is empty', () => {
    const onConfirm = vi.fn();
    render(<CloseModal holding={makeHolding()} onConfirm={onConfirm} onCancel={noop} />);
    fireEvent.click(screen.getByRole('button', { name: /confirm close/i }));
    expect(onConfirm).toHaveBeenCalledWith(295.5, undefined);
  });
});
