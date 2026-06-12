/**
 * Lot Store — CRUD operations for the `portfolio_lots` table.
 *
 * Each buy event is recorded as an individual lot under a parent position.
 * The blended cost basis across all lots is derived via {@link aggregateLots}
 * using the average-cost method (total cost including fees / total shares).
 *
 * Use {@link createPositionWithLot} to atomically open a new position and
 * record its founding lot in a single transaction.
 */

import { randomUUID } from 'node:crypto';
import type { DatabaseConnection } from '../data/db.js';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** A single portfolio lot row as stored in the database. */
export interface PortfolioLotRow {
  /** UUID primary key. */
  id: string;
  /** Foreign key to the `portfolio_positions` table. */
  positionId: string;
  /** Number of shares purchased in this lot. */
  shares: number;
  /** Price per share paid (local currency). */
  price: number;
  /** Brokerage and other transaction fees for this lot. */
  fees: number;
  /** Currency of the lot (ISO 4217). Defaults to ZAR. */
  currency: string;
  /** ISO 8601 date-time the shares were acquired. */
  acquiredAt: string;
  /** Optional free-text note for this lot. */
  note: string | null;
}

/** Data required to insert a new lot. */
export interface PortfolioLotInsert {
  /** Foreign key to the `portfolio_positions` table. */
  positionId: string;
  /** Number of shares purchased. Must be > 0. */
  shares: number;
  /** Price per share paid. */
  price: number;
  /**
   * Brokerage and other transaction fees.
   * Defaults to 0 if not provided.
   */
  fees?: number;
  /**
   * ISO 8601 date-time the shares were acquired.
   * Defaults to the current instant if not provided.
   */
  acquiredAt?: string;
  /** Optional free-text note. */
  note?: string;
}

/** Data required to atomically open a position and record its founding lot. */
export interface CreatePositionWithLotInput {
  /** Foreign key to the `investments` table. */
  investmentId: string;
  /** Number of shares in the founding lot. Must be > 0. */
  shares: number;
  /** Price per share for the founding lot. */
  price: number;
  /**
   * Brokerage and other fees for the founding lot.
   * Defaults to 0 if not provided.
   */
  fees?: number;
  /**
   * ISO 8601 date-time of acquisition.
   * Defaults to the current instant if not provided.
   */
  acquiredAt?: string;
}

/** Result of {@link aggregateLots}. */
export interface LotAggregation {
  /** Sum of shares across all lots. */
  totalShares: number;
  /**
   * Blended (average) cost per share including fees:
   * `(Σ shares·price + Σ fees) / Σ shares`.
   */
  blendedCostBasis: number;
}

// ---------------------------------------------------------------------------
// Internal row shape
// ---------------------------------------------------------------------------

interface DbLotRow {
  id: string;
  position_id: string;
  shares: number;
  price: number;
  fees: number;
  currency: string;
  acquired_at: string;
  note: string | null;
}

function rowToLot(row: DbLotRow): PortfolioLotRow {
  return {
    id: row.id,
    positionId: row.position_id,
    shares: row.shares,
    price: row.price,
    fees: row.fees,
    currency: row.currency,
    acquiredAt: row.acquired_at,
    note: row.note,
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Insert a new lot under an existing position.
 *
 * @param db - Active database connection.
 * @param lot - Lot data to persist.
 * @returns The UUID of the newly-inserted row.
 */
export function addLot(db: DatabaseConnection, lot: PortfolioLotInsert): string {
  const id = randomUUID();
  const fees = lot.fees ?? 0;
  const acquiredAt = lot.acquiredAt ?? new Date().toISOString();

  db.run(
    `INSERT INTO portfolio_lots
       (id, position_id, shares, price, fees, currency, acquired_at, note)
     VALUES (?, ?, ?, ?, ?, 'ZAR', ?, ?)`,
    id,
    lot.positionId,
    lot.shares,
    lot.price,
    fees,
    acquiredAt,
    lot.note ?? null,
  );

  return id;
}

/**
 * List all lots for a position, ordered by acquisition date ascending.
 *
 * @param db - Active database connection.
 * @param positionId - The position whose lots to retrieve.
 * @returns Array of {@link PortfolioLotRow} ordered by `acquiredAt` ASC.
 */
export function listLots(db: DatabaseConnection, positionId: string): PortfolioLotRow[] {
  const rows = db.all<DbLotRow>(
    `SELECT * FROM portfolio_lots WHERE position_id = ? ORDER BY acquired_at ASC`,
    positionId,
  );
  return rows.map(rowToLot);
}

/**
 * Compute the blended (average) cost basis across an array of lots.
 *
 * Uses the average-cost method:
 * `blendedCostBasis = (Σ shares·price + Σ fees) / Σ shares`
 *
 * @param lots - Non-empty array of lot rows (or objects with at minimum
 *   `shares`, `price`, and `fees` fields).
 * @returns {@link LotAggregation} with `totalShares` and `blendedCostBasis`.
 * @throws {Error} If `lots` is an empty array.
 */
export function aggregateLots(
  lots: Pick<PortfolioLotRow, 'shares' | 'price' | 'fees'>[],
): LotAggregation {
  if (lots.length === 0) {
    throw new Error('aggregateLots: no lots provided — cannot derive cost basis from empty array');
  }

  let totalShares = 0;
  let totalCost = 0;

  for (const lot of lots) {
    totalShares += lot.shares;
    totalCost += lot.shares * lot.price + lot.fees;
  }

  return {
    totalShares,
    blendedCostBasis: totalCost / totalShares,
  };
}

/**
 * Atomically open a new portfolio position and insert its founding lot.
 *
 * Both writes succeed together or neither is persisted. The `portfolio_positions`
 * row is written with `cost_basis = price` and `shares = shares` because those
 * columns are NOT NULL; callers deriving live cost basis should use
 * `listLots` + `aggregateLots` instead.
 *
 * @param db - Active database connection.
 * @param input - Position and founding lot data.
 * @returns The UUID of the newly-created `portfolio_positions` row.
 * @throws If either insert fails (e.g. the lot's `shares = 0` violates the
 *   CHECK constraint) — both writes are rolled back.
 */
export function createPositionWithLot(
  db: DatabaseConnection,
  input: CreatePositionWithLotInput,
): string {
  const positionId = randomUUID();
  const acquiredAt = input.acquiredAt ?? new Date().toISOString();
  const fees = input.fees ?? 0;

  const run = db.sqlite.transaction(() => {
    // Write the position anchor row.
    db.run(
      `INSERT INTO portfolio_positions
         (id, investment_id, cost_basis, shares, entered_at)
       VALUES (?, ?, ?, ?, ?)`,
      positionId,
      input.investmentId,
      input.price,
      input.shares,
      acquiredAt,
    );

    // Write the founding lot (may throw if shares <= 0, rolling back the position).
    db.run(
      `INSERT INTO portfolio_lots
         (id, position_id, shares, price, fees, currency, acquired_at, note)
       VALUES (?, ?, ?, ?, ?, 'ZAR', ?, NULL)`,
      randomUUID(),
      positionId,
      input.shares,
      input.price,
      fees,
      acquiredAt,
    );
  });

  run();

  return positionId;
}
