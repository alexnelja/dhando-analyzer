import { describe, it, expect } from 'vitest';
import { createDatabase, backfillFoundingLots } from '../../src/data/db.js';

describe('portfolio lots schema + founding-lot backfill', () => {
  it('creates portfolio_lots and price_cache tables', () => {
    const db = createDatabase(':memory:');
    const tables = db
      .all<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type='table' AND name IN ('portfolio_lots','price_cache')`,
      )
      .map((r) => r.name);
    expect(tables.sort()).toEqual(['portfolio_lots', 'price_cache']);
  });

  it('backfills a founding lot for positions with zero lots, idempotently', () => {
    const db = createDatabase(':memory:');
    // Full INSERT satisfying investments NOT NULL constraints (type, name, created_at, updated_at)
    db.run(
      `INSERT INTO investments (id, type, name, ticker, created_at, updated_at)
       VALUES ('inv1','listed_stock','Sasol','SOL.JSE','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')`,
    );
    db.run(
      `INSERT INTO portfolio_positions (id, investment_id, cost_basis, shares, entered_at)
       VALUES ('pos1','inv1', 512, 100, '2026-01-10T00:00:00Z')`,
    );
    backfillFoundingLots(db);
    backfillFoundingLots(db); // re-run must be a no-op
    const lots = db.all<any>(`SELECT * FROM portfolio_lots WHERE position_id='pos1'`);
    expect(lots).toHaveLength(1);
    expect(lots[0].shares).toBe(100);
    expect(lots[0].price).toBe(512);
    expect(lots[0].acquired_at).toBe('2026-01-10T00:00:00Z');
  });
});
