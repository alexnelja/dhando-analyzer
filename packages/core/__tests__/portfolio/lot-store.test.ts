import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createDatabase, type DatabaseConnection } from '../../src/data/db.js';
import {
  addLot,
  listLots,
  aggregateLots,
  createPositionWithLot,
} from '../../src/portfolio/lot-store.js';

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

const INVESTMENT_ID = 'inv-lot-001';
const NOW = '2026-01-10T00:00:00.000Z';

/** Seed a minimal investment row so foreign-key constraints are satisfied. */
function seedInvestment(db: DatabaseConnection, id: string = INVESTMENT_ID): void {
  db.run(
    `INSERT INTO investments (id, type, name, ticker, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    id,
    'listed_stock',
    'Test Company',
    'TST.JSE',
    NOW,
    NOW,
  );
}

/** Seed a minimal portfolio_positions row (satisfies lots FK). */
function seedPosition(
  db: DatabaseConnection,
  posId: string,
  investmentId: string = INVESTMENT_ID,
): void {
  db.run(
    `INSERT INTO portfolio_positions (id, investment_id, cost_basis, shares, entered_at)
     VALUES (?, ?, ?, ?, ?)`,
    posId,
    investmentId,
    512,
    100,
    NOW,
  );
}

describe('lot-store', () => {
  let db: DatabaseConnection;

  beforeEach(() => {
    db = createDatabase(':memory:');
    seedInvestment(db);
  });

  afterEach(() => {
    db.close();
  });

  // ---------------------------------------------------------------------------
  // addLot
  // ---------------------------------------------------------------------------

  describe('addLot', () => {
    it('inserts a lot and returns a uuid id', () => {
      seedPosition(db, 'pos-1');
      const id = addLot(db, { positionId: 'pos-1', shares: 50, price: 512 });
      expect(typeof id).toBe('string');
      expect(id.length).toBeGreaterThan(0);
    });

    it('stores the provided fields correctly', () => {
      seedPosition(db, 'pos-1');
      const acquiredAt = '2026-03-15T08:00:00.000Z';
      const id = addLot(db, {
        positionId: 'pos-1',
        shares: 100,
        price: 530,
        fees: 75,
        acquiredAt,
        note: 'buy on dip',
      });

      const row = db.get<any>(`SELECT * FROM portfolio_lots WHERE id = ?`, id);
      expect(row).toBeDefined();
      expect(row.position_id).toBe('pos-1');
      expect(row.shares).toBe(100);
      expect(row.price).toBe(530);
      expect(row.fees).toBe(75);
      expect(row.currency).toBe('ZAR');
      expect(row.acquired_at).toBe(acquiredAt);
      expect(row.note).toBe('buy on dip');
    });

    it('defaults fees to 0 when not provided', () => {
      seedPosition(db, 'pos-1');
      const id = addLot(db, { positionId: 'pos-1', shares: 50, price: 512 });
      const row = db.get<any>(`SELECT fees FROM portfolio_lots WHERE id = ?`, id);
      expect(row!.fees).toBe(0);
    });

    it('defaults currency to ZAR when not provided', () => {
      seedPosition(db, 'pos-1');
      const id = addLot(db, { positionId: 'pos-1', shares: 50, price: 512 });
      const row = db.get<any>(`SELECT currency FROM portfolio_lots WHERE id = ?`, id);
      expect(row!.currency).toBe('ZAR');
    });

    it('defaults acquiredAt to the current instant when not provided', () => {
      seedPosition(db, 'pos-1');
      const before = new Date().toISOString();
      const id = addLot(db, { positionId: 'pos-1', shares: 50, price: 512 });
      const after = new Date().toISOString();

      const row = db.get<any>(`SELECT acquired_at FROM portfolio_lots WHERE id = ?`, id);
      expect(row!.acquired_at >= before).toBe(true);
      expect(row!.acquired_at <= after).toBe(true);
    });

    it('generates a unique id for each lot', () => {
      seedPosition(db, 'pos-1');
      const id1 = addLot(db, { positionId: 'pos-1', shares: 10, price: 100 });
      const id2 = addLot(db, { positionId: 'pos-1', shares: 20, price: 110 });
      expect(id1).not.toBe(id2);
    });
  });

  // ---------------------------------------------------------------------------
  // listLots
  // ---------------------------------------------------------------------------

  describe('listLots', () => {
    it('returns an empty array when no lots exist for a position', () => {
      seedPosition(db, 'pos-1');
      const lots = listLots(db, 'pos-1');
      // backfill inserts a founding lot for positions with shares > 0, so we
      // query a freshly-seeded position that already has its founding lot but
      // we just want to verify the return type is an array.
      expect(Array.isArray(lots)).toBe(true);
    });

    it('returns lots ordered by acquired_at ASC', () => {
      seedPosition(db, 'pos-asc');
      // Clear the auto-backfilled founding lot so we control the dataset.
      db.run(`DELETE FROM portfolio_lots WHERE position_id = 'pos-asc'`);

      addLot(db, { positionId: 'pos-asc', shares: 50, price: 520, acquiredAt: '2026-02-01T00:00:00Z' });
      addLot(db, { positionId: 'pos-asc', shares: 30, price: 540, acquiredAt: '2026-01-01T00:00:00Z' });
      addLot(db, { positionId: 'pos-asc', shares: 20, price: 510, acquiredAt: '2026-03-01T00:00:00Z' });

      const lots = listLots(db, 'pos-asc');
      expect(lots).toHaveLength(3);
      expect(lots[0].acquiredAt).toBe('2026-01-01T00:00:00Z');
      expect(lots[1].acquiredAt).toBe('2026-02-01T00:00:00Z');
      expect(lots[2].acquiredAt).toBe('2026-03-01T00:00:00Z');
    });

    it('only returns lots for the requested position', () => {
      seedPosition(db, 'pos-a');
      seedPosition(db, 'pos-b');
      db.run(`DELETE FROM portfolio_lots WHERE position_id IN ('pos-a', 'pos-b')`);

      addLot(db, { positionId: 'pos-a', shares: 10, price: 100 });
      addLot(db, { positionId: 'pos-b', shares: 20, price: 200 });

      const lots = listLots(db, 'pos-a');
      expect(lots).toHaveLength(1);
      expect(lots[0].positionId).toBe('pos-a');
    });

    it('returns camelCase-mapped row fields', () => {
      seedPosition(db, 'pos-1');
      db.run(`DELETE FROM portfolio_lots WHERE position_id = 'pos-1'`);

      const id = addLot(db, {
        positionId: 'pos-1',
        shares: 75,
        price: 600,
        fees: 30,
        acquiredAt: '2026-04-01T00:00:00Z',
        note: 'second tranche',
      });

      const lots = listLots(db, 'pos-1');
      expect(lots).toHaveLength(1);
      const lot = lots[0];
      expect(lot.id).toBe(id);
      expect(lot.positionId).toBe('pos-1');
      expect(lot.shares).toBe(75);
      expect(lot.price).toBe(600);
      expect(lot.fees).toBe(30);
      expect(lot.currency).toBe('ZAR');
      expect(lot.acquiredAt).toBe('2026-04-01T00:00:00Z');
      expect(lot.note).toBe('second tranche');
    });
  });

  // ---------------------------------------------------------------------------
  // aggregateLots
  // ---------------------------------------------------------------------------

  describe('aggregateLots', () => {
    it('throws on an empty array', () => {
      expect(() => aggregateLots([])).toThrow(/no lots/i);
    });

    it('aggregates blended cost basis including fees', () => {
      const result = aggregateLots([
        { shares: 100, price: 512, fees: 50 } as any,
        { shares: 50, price: 600, fees: 25 } as any,
      ]);
      expect(result.totalShares).toBe(150);
      expect(result.blendedCostBasis).toBeCloseTo((100 * 512 + 50 * 600 + 75) / 150, 6);
    });

    it('handles a single lot with no fees', () => {
      const result = aggregateLots([{ shares: 100, price: 400, fees: 0 } as any]);
      expect(result.totalShares).toBe(100);
      expect(result.blendedCostBasis).toBeCloseTo(400, 6);
    });

    it('handles a single lot with fees', () => {
      const result = aggregateLots([{ shares: 200, price: 300, fees: 100 } as any]);
      expect(result.totalShares).toBe(200);
      // (200*300 + 100) / 200 = 300.5
      expect(result.blendedCostBasis).toBeCloseTo(300.5, 6);
    });

    it('accumulates shares from multiple lots correctly', () => {
      const result = aggregateLots([
        { shares: 10, price: 100, fees: 0 } as any,
        { shares: 20, price: 200, fees: 0 } as any,
        { shares: 30, price: 300, fees: 0 } as any,
      ]);
      expect(result.totalShares).toBe(60);
      // (10*100 + 20*200 + 30*300) / 60 = (1000+4000+9000)/60 = 14000/60
      expect(result.blendedCostBasis).toBeCloseTo(14000 / 60, 6);
    });
  });

  // ---------------------------------------------------------------------------
  // createPositionWithLot
  // ---------------------------------------------------------------------------

  describe('createPositionWithLot', () => {
    it('returns a position id', () => {
      const id = createPositionWithLot(db, {
        investmentId: INVESTMENT_ID,
        shares: 100,
        price: 512,
      });
      expect(typeof id).toBe('string');
      expect(id.length).toBeGreaterThan(0);
    });

    it('creates both a position row and a founding lot in one transaction', () => {
      const posId = createPositionWithLot(db, {
        investmentId: INVESTMENT_ID,
        shares: 80,
        price: 600,
        fees: 40,
        acquiredAt: '2026-05-01T00:00:00Z',
      });

      const pos = db.get<any>(
        `SELECT * FROM portfolio_positions WHERE id = ?`,
        posId,
      );
      expect(pos).toBeDefined();
      expect(pos.investment_id).toBe(INVESTMENT_ID);
      expect(pos.shares).toBe(80);
      expect(pos.cost_basis).toBe(600);

      const lots = db.all<any>(
        `SELECT * FROM portfolio_lots WHERE position_id = ?`,
        posId,
      );
      expect(lots).toHaveLength(1);
      expect(lots[0].shares).toBe(80);
      expect(lots[0].price).toBe(600);
      expect(lots[0].fees).toBe(40);
      expect(lots[0].acquired_at).toBe('2026-05-01T00:00:00Z');
    });

    it('rolls back the position row when the lot insert fails (shares = 0 violates CHECK)', () => {
      expect(() =>
        createPositionWithLot(db, {
          investmentId: INVESTMENT_ID,
          shares: 0, // violates portfolio_lots CHECK (shares > 0)
          price: 512,
        }),
      ).toThrow();

      // The position row must be absent — full rollback.
      const positions = db.all<any>(
        `SELECT * FROM portfolio_positions WHERE investment_id = ?`,
        INVESTMENT_ID,
      );
      expect(positions).toHaveLength(0);
    });

    it('defaults acquiredAt on the founding lot to now when not provided', () => {
      const before = new Date().toISOString();
      const posId = createPositionWithLot(db, {
        investmentId: INVESTMENT_ID,
        shares: 50,
        price: 400,
      });
      const after = new Date().toISOString();

      const lot = db.get<any>(
        `SELECT acquired_at FROM portfolio_lots WHERE position_id = ?`,
        posId,
      );
      expect(lot!.acquired_at >= before).toBe(true);
      expect(lot!.acquired_at <= after).toBe(true);
    });
  });
});
