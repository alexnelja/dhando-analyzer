/**
 * price-service.ts
 *
 * The ONLY component that fetches daily closing prices from EODHD and writes
 * them into the price_cache table.
 *
 * Domain fact: EODHD returns JSE (Johannesburg Stock Exchange) prices in South
 * African cents (ZAc). E.g. Sasol at ~R512 arrives as 51200. The ONLY place
 * this division-by-100 normalisation happens is inside this module.
 */

import { z } from 'zod';
import type { DatabaseConnection } from '../data/db.js';

// ─── Constants ───────────────────────────────────────────────────────────────

const BASE_URL = 'https://eodhd.com/api';

// ─── Validation ──────────────────────────────────────────────────────────────

/**
 * Defensive ticker validation: matches the same pattern used in eodhd.ts.
 * Throws when the ticker contains unexpected characters.
 */
function validateTicker(ticker: string): string {
  if (!/^[A-Za-z0-9.\-]{1,20}$/.test(ticker)) {
    throw new Error(`Invalid ticker format: ${ticker}`);
  }
  return ticker;
}

/**
 * Zod schema for a single row returned by the EODHD EOD endpoint
 * (`order=d&limit=1`).
 */
const EodRow = z.object({
  date: z.string(),
  close: z.number(),
  adjusted_close: z.number().optional(),
});

type EodRow = z.infer<typeof EodRow>;

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Returns true when the ticker belongs to the JSE exchange.
 * JSE prices arrive in cents (ZAc) and must be divided by 100.
 */
function isJse(ticker: string): boolean {
  return ticker.toUpperCase().endsWith('.JSE');
}

// ─── Public types ─────────────────────────────────────────────────────────────

export interface PriceRefreshResult {
  ticker: string;
  /** Normalised closing price (ZAc→ZAR for JSE). Undefined when stale. */
  close?: number;
  quoteDate?: string;
  stale: boolean;
}

// ─── refreshPrices ────────────────────────────────────────────────────────────

/**
 * Refresh prices for the given tickers from EODHD.
 *
 * - Tickers whose newest `eodhd` row has `quote_date >= today` are skipped
 *   (returns their cached value, `stale: false`).
 * - The remaining tickers are fetched sequentially; each is wrapped in a
 *   try/catch so one failure cannot affect the others.
 * - JSE prices (ZAc) are divided by 100 exactly once here.
 * - Failed or Zod-invalid tickers are returned as `{ ticker, stale: true }`;
 *   no row is written to price_cache for them.
 */
export async function refreshPrices(
  db: DatabaseConnection,
  tickers: string[],
  apiKey: string,
  today: string = new Date().toISOString().slice(0, 10),
): Promise<PriceRefreshResult[]> {
  const results: PriceRefreshResult[] = [];

  for (const ticker of tickers) {
    // ── Check staleness ───────────────────────────────────────────────────────
    const cached = db.get<{ close: number; quote_date: string }>(
      `SELECT close, quote_date FROM price_cache
       WHERE ticker = ? AND source = 'eodhd'
       ORDER BY quote_date DESC
       LIMIT 1`,
      ticker,
    );

    if (cached && cached.quote_date >= today) {
      results.push({ ticker, close: cached.close, quoteDate: cached.quote_date, stale: false });
      continue;
    }

    // ── Fetch from EODHD ──────────────────────────────────────────────────────
    try {
      const safeTicker = validateTicker(ticker);
      const url = new URL(`${BASE_URL}/eod/${safeTicker}`);
      url.searchParams.set('api_token', apiKey);
      url.searchParams.set('fmt', 'json');
      url.searchParams.set('order', 'd');
      url.searchParams.set('limit', '1');

      const response = await fetch(url.toString());
      if (!response.ok) {
        throw new Error(`EODHD API error: ${response.status}`);
      }
      const raw: unknown = await response.json();
      const firstItem = Array.isArray(raw) ? raw[0] : raw;

      // ── Zod parse ─────────────────────────────────────────────────────────
      const parsed = EodRow.safeParse(firstItem);
      if (!parsed.success) {
        results.push({ ticker, stale: true });
        continue;
      }

      const row: EodRow = parsed.data;

      // ── ZAc → ZAR normalisation (JSE only, exactly once) ──────────────────
      const divisor = isJse(ticker) ? 100 : 1;
      const close = row.close / divisor;
      const adjustedClose =
        row.adjusted_close !== undefined ? row.adjusted_close / divisor : undefined;
      const currency = isJse(ticker) ? 'ZAR' : 'UNKNOWN';

      // ── Upsert into price_cache ───────────────────────────────────────────
      db.run(
        `INSERT OR REPLACE INTO price_cache
           (ticker, quote_date, source, close, adjusted_close, currency, fetched_at)
         VALUES (?, ?, 'eodhd', ?, ?, ?, ?)`,
        ticker,
        row.date,
        close,
        adjustedClose ?? null,
        currency,
        new Date().toISOString(),
      );

      results.push({ ticker, close, quoteDate: row.date, stale: false });
    } catch {
      results.push({ ticker, stale: true });
    }
  }

  return results;
}

// ─── getCurrentPrice ──────────────────────────────────────────────────────────

/**
 * Return the most current price for a ticker from price_cache.
 *
 * Precedence: the newest `manual` row wins over any `eodhd` row. Within the
 * same source the newest `quote_date` wins.
 */
export function getCurrentPrice(
  db: DatabaseConnection,
  ticker: string,
): { close: number; quoteDate: string; source: 'manual' | 'eodhd' } | null {
  // Try manual first (any date beats any eodhd row)
  const manual = db.get<{ close: number; quote_date: string }>(
    `SELECT close, quote_date FROM price_cache
     WHERE ticker = ? AND source = 'manual'
     ORDER BY quote_date DESC
     LIMIT 1`,
    ticker,
  );
  if (manual) {
    return { close: manual.close, quoteDate: manual.quote_date, source: 'manual' };
  }

  // Fall back to eodhd
  const eodhd = db.get<{ close: number; quote_date: string }>(
    `SELECT close, quote_date FROM price_cache
     WHERE ticker = ? AND source = 'eodhd'
     ORDER BY quote_date DESC
     LIMIT 1`,
    ticker,
  );
  if (eodhd) {
    return { close: eodhd.close, quoteDate: eodhd.quote_date, source: 'eodhd' };
  }

  return null;
}

// ─── setManualPrice ───────────────────────────────────────────────────────────

/**
 * Write (or overwrite) a manual price for the given ticker dated today.
 * Currency is always 'ZAR' for manual entries (Alex's portfolio is ZAR-based).
 */
export function setManualPrice(
  db: DatabaseConnection,
  ticker: string,
  close: number,
  today: string = new Date().toISOString().slice(0, 10),
): void {
  db.run(
    `INSERT OR REPLACE INTO price_cache
       (ticker, quote_date, source, close, adjusted_close, currency, fetched_at)
     VALUES (?, ?, 'manual', ?, NULL, 'ZAR', ?)`,
    ticker,
    today,
    close,
    new Date().toISOString(),
  );
}
