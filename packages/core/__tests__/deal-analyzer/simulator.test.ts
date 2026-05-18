/**
 * Reverse-waterfall simulator — spec tests (RED).
 *
 * Mission (overnight brief 2026-05-18): pin the desired API for the
 * Dhando reverse-waterfall simulator. Flow is:
 *
 *   sell price in  →  breakeven buy price out
 *
 * Inputs/outputs use PERCENTAGES, not decimals (Alex's #1 UX rule for
 * Dhando — see /Users/alexnelja/projects/CLAUDE.md). 15 means 15 %, NOT 0.15.
 *
 * STATUS: `simulator.ts` is a stub — every function throws. These tests
 * therefore FAIL on purpose (canonical TDD red). They encode the exact
 * spec the implementation must satisfy.
 */

import { describe, it, expect } from 'vitest';
import {
  calculateBreakevenBuyPrice,
  calculateExpectedReturn,
} from '../../src/deal-analyzer/simulator.js';

// ---------------------------------------------------------------------------
// calculateBreakevenBuyPrice — reverse waterfall (sell → buy)
// ---------------------------------------------------------------------------

describe('calculateBreakevenBuyPrice — reverse waterfall (sell → buy)', () => {
  it('returns the sell price when requiredReturnPct is 0 (1y)', () => {
    const result = calculateBreakevenBuyPrice({
      sellPrice: 100,
      requiredReturnPct: 0,
      holdingYears: 1,
    });
    expect(result.breakevenBuyPrice).toBeCloseTo(100, 6);
    expect(result.impliedTotalReturnPct).toBeCloseTo(0, 6);
  });

  it('returns the sell price when requiredReturnPct is 0 over 5 years', () => {
    const result = calculateBreakevenBuyPrice({
      sellPrice: 100,
      requiredReturnPct: 0,
      holdingYears: 5,
    });
    expect(result.breakevenBuyPrice).toBeCloseTo(100, 6);
  });

  it('returns sellPrice / 2 when requiredReturnPct is 100 % over 1 year', () => {
    const result = calculateBreakevenBuyPrice({
      sellPrice: 200,
      requiredReturnPct: 100,
      holdingYears: 1,
    });
    expect(result.breakevenBuyPrice).toBeCloseTo(100, 6);
    expect(result.impliedTotalReturnPct).toBeCloseTo(100, 6);
  });

  it('computes 1-year breakeven at 25 % required return: sell 125 → buy 100', () => {
    const result = calculateBreakevenBuyPrice({
      sellPrice: 125,
      requiredReturnPct: 25,
      holdingYears: 1,
    });
    expect(result.breakevenBuyPrice).toBeCloseTo(100, 6);
  });

  it('computes 5-year breakeven at 15 % annualised: sell 100 → buy 100 / 1.15^5 ≈ 49.7177', () => {
    const result = calculateBreakevenBuyPrice({
      sellPrice: 100,
      requiredReturnPct: 15,
      holdingYears: 5,
    });
    expect(result.breakevenBuyPrice).toBeCloseTo(49.7177, 3);
    // Implied total return over 5y at 15 % annualised = (1.15^5 − 1)*100 ≈ 101.1357
    expect(result.impliedTotalReturnPct).toBeCloseTo(101.1357, 3);
  });

  it('treats input as PERCENTAGE not decimal: requiredReturnPct=15 → ~13 % discount (NOT 0.15 %)', () => {
    // If implementation incorrectly treats 15 as 1500 % the buy will be tiny;
    // if it treats it as 0.15 % the buy will be ~99.85. Correct: 100/1.15 ≈ 86.9565.
    const result = calculateBreakevenBuyPrice({
      sellPrice: 100,
      requiredReturnPct: 15,
      holdingYears: 1,
    });
    expect(result.breakevenBuyPrice).toBeCloseTo(86.9565, 3);
  });

  it('handles a negative required return (−20 %): buy price > sell price', () => {
    const result = calculateBreakevenBuyPrice({
      sellPrice: 80,
      requiredReturnPct: -20,
      holdingYears: 1,
    });
    // 80 / (1 − 0.20) = 100
    expect(result.breakevenBuyPrice).toBeCloseTo(100, 6);
    expect(result.breakevenBuyPrice).toBeGreaterThan(result.breakevenBuyPrice === 100 ? 80 : 0);
  });

  it('handles very small lot prices (R 0.01) without precision loss', () => {
    const result = calculateBreakevenBuyPrice({
      sellPrice: 0.01,
      requiredReturnPct: 25,
      holdingYears: 1,
    });
    expect(result.breakevenBuyPrice).toBeCloseTo(0.008, 6); // 0.01 / 1.25 = 0.008
  });

  it('defaults holdingYears to 1 when omitted', () => {
    const result = calculateBreakevenBuyPrice({
      sellPrice: 125,
      requiredReturnPct: 25,
    });
    expect(result.breakevenBuyPrice).toBeCloseTo(100, 6);
  });

  it('throws when sellPrice is zero', () => {
    expect(() =>
      calculateBreakevenBuyPrice({ sellPrice: 0, requiredReturnPct: 10 }),
    ).toThrow();
  });

  it('throws when sellPrice is negative', () => {
    expect(() =>
      calculateBreakevenBuyPrice({ sellPrice: -5, requiredReturnPct: 10 }),
    ).toThrow();
  });

  it('throws when holdingYears is zero', () => {
    expect(() =>
      calculateBreakevenBuyPrice({
        sellPrice: 100,
        requiredReturnPct: 10,
        holdingYears: 0,
      }),
    ).toThrow();
  });

  it('throws when holdingYears is negative', () => {
    expect(() =>
      calculateBreakevenBuyPrice({
        sellPrice: 100,
        requiredReturnPct: 10,
        holdingYears: -1,
      }),
    ).toThrow();
  });
});

// ---------------------------------------------------------------------------
// calculateExpectedReturn — forward waterfall (buy + sell → return)
// ---------------------------------------------------------------------------

describe('calculateExpectedReturn — forward waterfall (buy + sell → return)', () => {
  it('returns 0 % when buyPrice equals sellPrice', () => {
    const r = calculateExpectedReturn({ buyPrice: 100, sellPrice: 100, holdingYears: 1 });
    expect(r.totalReturnPct).toBeCloseTo(0, 6);
    expect(r.annualizedReturnPct).toBeCloseTo(0, 6);
  });

  it('returns +25 % total for buy 100 / sell 125 over 1 year', () => {
    const r = calculateExpectedReturn({ buyPrice: 100, sellPrice: 125, holdingYears: 1 });
    expect(r.totalReturnPct).toBeCloseTo(25, 6);
    expect(r.annualizedReturnPct).toBeCloseTo(25, 6);
  });

  it('returns −20 % total for buy 100 / sell 80 over 1 year', () => {
    const r = calculateExpectedReturn({ buyPrice: 100, sellPrice: 80, holdingYears: 1 });
    expect(r.totalReturnPct).toBeCloseTo(-20, 6);
    expect(r.annualizedReturnPct).toBeCloseTo(-20, 6);
  });

  it('annualises correctly: buy 100, sell 200 over 5 years → ~14.8698 % CAGR', () => {
    const r = calculateExpectedReturn({ buyPrice: 100, sellPrice: 200, holdingYears: 5 });
    expect(r.totalReturnPct).toBeCloseTo(100, 6);
    expect(r.annualizedReturnPct).toBeCloseTo(14.8698, 3);
  });

  it('returns values as PERCENTAGES not decimals (25, not 0.25)', () => {
    const r = calculateExpectedReturn({ buyPrice: 100, sellPrice: 125, holdingYears: 1 });
    expect(Math.abs(r.totalReturnPct)).toBeGreaterThan(1); // would fail if decimal
  });

  it('defaults holdingYears to 1 when omitted', () => {
    const r = calculateExpectedReturn({ buyPrice: 100, sellPrice: 125 });
    expect(r.annualizedReturnPct).toBeCloseTo(25, 6);
  });

  it('throws when buyPrice is zero', () => {
    expect(() => calculateExpectedReturn({ buyPrice: 0, sellPrice: 100 })).toThrow();
  });

  it('throws when buyPrice is negative', () => {
    expect(() => calculateExpectedReturn({ buyPrice: -10, sellPrice: 100 })).toThrow();
  });
});

// ---------------------------------------------------------------------------
// Round-trip invariant: reverse(forward) === identity (within tolerance)
// ---------------------------------------------------------------------------

describe('reverse ↔ forward round-trip invariant', () => {
  it.each([
    { sellPrice: 100, requiredReturnPct: 0, holdingYears: 1 },
    { sellPrice: 100, requiredReturnPct: 15, holdingYears: 1 },
    { sellPrice: 100, requiredReturnPct: 15, holdingYears: 5 },
    { sellPrice: 250, requiredReturnPct: 25, holdingYears: 3 },
    { sellPrice: 100, requiredReturnPct: -10, holdingYears: 1 },
    { sellPrice: 0.5, requiredReturnPct: 8, holdingYears: 2 },
  ])(
    'reverse → forward recovers the required return ($requiredReturnPct % / $holdingYears y)',
    ({ sellPrice, requiredReturnPct, holdingYears }) => {
      const { breakevenBuyPrice } = calculateBreakevenBuyPrice({
        sellPrice,
        requiredReturnPct,
        holdingYears,
      });
      const { annualizedReturnPct } = calculateExpectedReturn({
        buyPrice: breakevenBuyPrice,
        sellPrice,
        holdingYears,
      });
      expect(annualizedReturnPct).toBeCloseTo(requiredReturnPct, 6);
    },
  );

  it('forward → reverse recovers the original buy price', () => {
    const sellPrice = 125;
    const buyPrice = 100;
    const holdingYears = 1;
    const { annualizedReturnPct } = calculateExpectedReturn({ buyPrice, sellPrice, holdingYears });
    const { breakevenBuyPrice } = calculateBreakevenBuyPrice({
      sellPrice,
      requiredReturnPct: annualizedReturnPct,
      holdingYears,
    });
    expect(breakevenBuyPrice).toBeCloseTo(buyPrice, 6);
  });
});
