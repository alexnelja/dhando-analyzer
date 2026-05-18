/**
 * Reverse-waterfall simulator (STUB — not yet implemented).
 *
 * Dhando UX rule: this module uses PERCENTAGES, not decimals. A value of
 * `15` means 15 %, NOT 0.15.
 *
 * Reverse waterfall: given a sell price and a required return %, derive
 * the maximum breakeven buy price.
 *
 *   sellPrice in  →  breakeven buy price out
 *
 * Forward waterfall: given a buy and sell price, derive the realised
 * total and annualised returns.
 *
 * Round-trip invariant:
 *   given S, R, Y:
 *     B = calculateBreakevenBuyPrice({ sellPrice: S, requiredReturnPct: R, holdingYears: Y }).breakevenBuyPrice
 *     calculateExpectedReturn({ buyPrice: B, sellPrice: S, holdingYears: Y }).annualizedReturnPct === R
 *
 * Status: API surface only — implementations throw. Spec is pinned by
 * `__tests__/deal-analyzer/simulator.test.ts`. Implement to turn the suite
 * green.
 */

export interface BreakevenBuyPriceInput {
  /** Currency value of the projected sell price (positive). */
  sellPrice: number;
  /** Required return as a PERCENTAGE — 15 means 15 %, NOT 0.15. */
  requiredReturnPct: number;
  /** Holding period in years (default 1). Must be > 0. */
  holdingYears?: number;
}

export interface BreakevenBuyPriceResult {
  /** Maximum buy price that still meets the required return. */
  breakevenBuyPrice: number;
  /**
   * Implied total return over the full holding period, as a PERCENTAGE.
   * Equals (1 + requiredReturnPct/100)^holdingYears − 1, expressed in %.
   */
  impliedTotalReturnPct: number;
}

export interface ExpectedReturnInput {
  /** Currency value of the buy price (positive). */
  buyPrice: number;
  /** Currency value of the sell price (positive). */
  sellPrice: number;
  /** Holding period in years (default 1). Must be > 0. */
  holdingYears?: number;
}

export interface ExpectedReturnResult {
  /** Total return over the full holding period, as a PERCENTAGE. */
  totalReturnPct: number;
  /** Annualised (CAGR) return, as a PERCENTAGE. */
  annualizedReturnPct: number;
}

/**
 * Reverse waterfall: derive the maximum breakeven buy price from a sell
 * price and required return %.
 *
 * Formula:
 *   breakevenBuyPrice = sellPrice / (1 + requiredReturnPct/100)^holdingYears
 */
export function calculateBreakevenBuyPrice(
  _input: BreakevenBuyPriceInput,
): BreakevenBuyPriceResult {
  throw new Error('calculateBreakevenBuyPrice: not implemented');
}

/**
 * Forward waterfall: derive total and annualised returns from buy/sell
 * prices and a holding period.
 *
 * Formula:
 *   totalReturnPct      = (sellPrice / buyPrice − 1) × 100
 *   annualizedReturnPct = ((sellPrice / buyPrice)^(1/holdingYears) − 1) × 100
 */
export function calculateExpectedReturn(
  _input: ExpectedReturnInput,
): ExpectedReturnResult {
  throw new Error('calculateExpectedReturn: not implemented');
}
