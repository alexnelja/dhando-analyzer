import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createDatabase } from '../../src/data/db.js';
import {
  refreshPrices,
  getCurrentPrice,
  setManualPrice,
} from '../../src/portfolio/price-service.js';

// ─── fetch mock (top-level, before any imports run) ───────────────────────────
const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

// ─── helpers ──────────────────────────────────────────────────────────────────
function makeEodhdResponse(close: number, date = '2026-06-12') {
  return {
    ok: true,
    json: () =>
      Promise.resolve([
        {
          date,
          open: close,
          high: close,
          low: close,
          close,
          adjusted_close: close,
          volume: 1000,
        },
      ]),
  };
}

describe('price-service', () => {
  let db: ReturnType<typeof createDatabase>;
  const TODAY = '2026-06-12';
  const YESTERDAY = '2026-06-11';

  beforeEach(() => {
    db = createDatabase(':memory:');
    mockFetch.mockReset();
  });

  // ─── ZAc normalisation ──────────────────────────────────────────────────────

  describe('ZAc normalisation', () => {
    it('divides close and adjusted_close by 100 for .JSE tickers and stores currency ZAR', async () => {
      mockFetch.mockResolvedValueOnce(makeEodhdResponse(51200, TODAY));

      const results = await refreshPrices(db, ['SOL.JSE'], 'test-key', TODAY);

      expect(results).toHaveLength(1);
      expect(results[0].stale).toBe(false);
      expect(results[0].close).toBeCloseTo(512, 5);

      const row = db.get<{ close: number; adjusted_close: number; currency: string }>(
        `SELECT close, adjusted_close, currency FROM price_cache WHERE ticker = 'SOL.JSE'`,
      );
      expect(row).toBeDefined();
      expect(row!.close).toBeCloseTo(512, 5);
      expect(row!.adjusted_close).toBeCloseTo(512, 5);
      expect(row!.currency).toBe('ZAR');
    });

    it('stores non-JSE tickers as-is with currency UNKNOWN', async () => {
      mockFetch.mockResolvedValueOnce(makeEodhdResponse(212.5, TODAY));

      const results = await refreshPrices(db, ['AAPL.US'], 'test-key', TODAY);

      expect(results[0].stale).toBe(false);
      expect(results[0].close).toBeCloseTo(212.5, 5);

      const row = db.get<{ close: number; currency: string }>(
        `SELECT close, currency FROM price_cache WHERE ticker = 'AAPL.US'`,
      );
      expect(row).toBeDefined();
      expect(row!.close).toBeCloseTo(212.5, 5);
      expect(row!.currency).toBe('UNKNOWN');
    });
  });

  // ─── Staleness window ────────────────────────────────────────────────────────

  describe('staleness window', () => {
    it('does NOT fetch when an eodhd row for today already exists', async () => {
      // seed a fresh row
      db.run(
        `INSERT INTO price_cache (ticker, quote_date, source, close, adjusted_close, currency, fetched_at)
         VALUES ('SOL.JSE', ?, 'eodhd', 512, 512, 'ZAR', ?)`,
        TODAY,
        new Date().toISOString(),
      );

      const results = await refreshPrices(db, ['SOL.JSE'], 'test-key', TODAY);

      expect(mockFetch).not.toHaveBeenCalled();
      expect(results[0].stale).toBe(false);
      expect(results[0].close).toBe(512);
      expect(results[0].quoteDate).toBe(TODAY);
    });

    it('fetches when the newest eodhd row is from yesterday', async () => {
      db.run(
        `INSERT INTO price_cache (ticker, quote_date, source, close, adjusted_close, currency, fetched_at)
         VALUES ('SOL.JSE', ?, 'eodhd', 511, 511, 'ZAR', ?)`,
        YESTERDAY,
        new Date().toISOString(),
      );
      mockFetch.mockResolvedValueOnce(makeEodhdResponse(51200, TODAY));

      const results = await refreshPrices(db, ['SOL.JSE'], 'test-key', TODAY);

      expect(mockFetch).toHaveBeenCalledOnce();
      expect(results[0].stale).toBe(false);
      expect(results[0].close).toBeCloseTo(512, 5);
    });
  });

  // ─── Failure isolation ───────────────────────────────────────────────────────

  describe('failure isolation', () => {
    it('marks failed ticker as stale without throwing and still returns fresh price for the other', async () => {
      // first ticker fails, second succeeds
      mockFetch.mockRejectedValueOnce(new Error('network error'));
      mockFetch.mockResolvedValueOnce(makeEodhdResponse(212.5, TODAY));

      const results = await refreshPrices(db, ['SOL.JSE', 'AAPL.US'], 'test-key', TODAY);

      expect(results).toHaveLength(2);
      const failed = results.find((r) => r.ticker === 'SOL.JSE')!;
      const ok = results.find((r) => r.ticker === 'AAPL.US')!;

      expect(failed.stale).toBe(true);
      expect(failed.close).toBeUndefined();

      expect(ok.stale).toBe(false);
      expect(ok.close).toBeCloseTo(212.5, 5);

      // no garbage row written for the failed ticker
      const badRow = db.get(
        `SELECT 1 FROM price_cache WHERE ticker = 'SOL.JSE' AND source = 'eodhd'`,
      );
      expect(badRow).toBeUndefined();
    });
  });

  // ─── Zod rejection ───────────────────────────────────────────────────────────

  describe('Zod rejection', () => {
    it('marks ticker stale and writes nothing when EODHD payload is missing close', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve([{ date: '2026-06-12', open: 100, high: 110 }]), // no close
      });

      const results = await refreshPrices(db, ['SOL.JSE'], 'test-key', TODAY);

      expect(results[0].stale).toBe(true);

      const row = db.get(`SELECT 1 FROM price_cache WHERE ticker = 'SOL.JSE' AND source = 'eodhd'`);
      expect(row).toBeUndefined();
    });
  });

  // ─── Manual-precedence ───────────────────────────────────────────────────────

  describe('getCurrentPrice precedence', () => {
    it('returns manual row even when a newer eodhd row exists', () => {
      // manual row from yesterday
      db.run(
        `INSERT INTO price_cache (ticker, quote_date, source, close, adjusted_close, currency, fetched_at)
         VALUES ('SOL.JSE', ?, 'manual', 520, 520, 'ZAR', ?)`,
        YESTERDAY,
        new Date().toISOString(),
      );
      // eodhd row from today
      db.run(
        `INSERT INTO price_cache (ticker, quote_date, source, close, adjusted_close, currency, fetched_at)
         VALUES ('SOL.JSE', ?, 'eodhd', 512, 512, 'ZAR', ?)`,
        TODAY,
        new Date().toISOString(),
      );

      const result = getCurrentPrice(db, 'SOL.JSE');

      expect(result).not.toBeNull();
      expect(result!.source).toBe('manual');
      expect(result!.close).toBe(520);
    });

    it('falls back to eodhd when no manual row exists', () => {
      db.run(
        `INSERT INTO price_cache (ticker, quote_date, source, close, adjusted_close, currency, fetched_at)
         VALUES ('SOL.JSE', ?, 'eodhd', 512, 512, 'ZAR', ?)`,
        TODAY,
        new Date().toISOString(),
      );

      const result = getCurrentPrice(db, 'SOL.JSE');

      expect(result).not.toBeNull();
      expect(result!.source).toBe('eodhd');
    });

    it('returns null when no rows exist', () => {
      expect(getCurrentPrice(db, 'UNKNOWN.JSE')).toBeNull();
    });
  });

  // ─── setManualPrice ──────────────────────────────────────────────────────────

  describe('setManualPrice', () => {
    it('writes a manual row with source=manual, quote_date=today, currency=ZAR', () => {
      setManualPrice(db, 'SOL.JSE', 525, TODAY);

      const row = db.get<{ source: string; quote_date: string; close: number; currency: string }>(
        `SELECT source, quote_date, close, currency FROM price_cache WHERE ticker = 'SOL.JSE'`,
      );
      expect(row).toBeDefined();
      expect(row!.source).toBe('manual');
      expect(row!.quote_date).toBe(TODAY);
      expect(row!.close).toBe(525);
      expect(row!.currency).toBe('ZAR');
    });

    it('overwrites an existing manual row for the same date', () => {
      setManualPrice(db, 'SOL.JSE', 525, TODAY);
      setManualPrice(db, 'SOL.JSE', 530, TODAY);

      const rows = db.all<{ close: number }>(
        `SELECT close FROM price_cache WHERE ticker = 'SOL.JSE' AND source = 'manual'`,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].close).toBe(530);
    });
  });
});
