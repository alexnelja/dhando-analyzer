/**
 * Full thesis-capture round-trip:
 *   createRule (crud) → runEngine → captureDecisionSnapshot → getDecisionSnapshot → deep equality
 *
 * These tests require better-sqlite3 native bindings.  They fail on Node 26
 * because the .node file was never compiled for v8 ABI 147.  See NOTES.md.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createDatabase, type DatabaseConnection } from '../../src/data/db.js';
import { createRule, listActiveRules, softDeleteRule } from '../../src/rules-engine/crud.js';
import { runEngine } from '../../src/rules-engine/engine.js';
import {
  captureDecisionSnapshot,
  getDecisionSnapshot,
  type SnapshotScenario,
} from '../../src/rules-engine/snapshots.js';
import type { RuleDocument } from '../../src/rules-engine/yaml-parser.js';

// ---------------------------------------------------------------------------
// YAML-shaped rule docs to persist (values match pabrai-9-principles.yaml)
// ---------------------------------------------------------------------------

const MOS_RULE_DOC: RuleDocument = {
  name:          'Dhandho #7: Margin of Safety',
  category:      'valuation',
  type:          'scoring',
  source_type:   'book',
  source_detail: 'Pabrai - The Dhandho Investor, Ch. 8',
  description:   'Only buy when discount to intrinsic value >= 30%',
  weight:        1.0,
  conditions: [
    { metric: 'intrinsic_value_discount', operator: 'gte', value: 0.30, weight: 1.0 },
  ],
};

const MOAT_RULE_DOC: RuleDocument = {
  name:          'Dhandho #4: Durable Competitive Advantage',
  category:      'quality',
  type:          'scoring',
  source_type:   'book',
  source_detail: 'Pabrai - The Dhandho Investor, Ch. 5',
  description:   'Wide or narrow moat protects returns on capital',
  weight:        1.0,
  conditions: [
    { metric: 'moat_score', operator: 'gte', value: 3, weight: 1.0 },
  ],
};

// Scenarios expressed as percentages in the probability weights (0–1 range per YAML convention)
const SCENARIOS: SnapshotScenario[] = [
  { scenarioCase: 'base', revenueGrowth: 0.08, margin: 0.18, multiple: 14, probabilityWeight: 0.60, targetPrice: 52, expectedValue: 31.2 },
  { scenarioCase: 'bear', revenueGrowth: -0.03, margin: 0.10, multiple: 9, probabilityWeight: 0.20, targetPrice: 24, expectedValue: 4.8 },
  { scenarioCase: 'bull', revenueGrowth: 0.15, margin: 0.25, multiple: 20, probabilityWeight: 0.20, targetPrice: 80, expectedValue: 16.0 },
];

// ---------------------------------------------------------------------------
// DB helpers
// ---------------------------------------------------------------------------

function seedInvestment(db: DatabaseConnection, id: string): void {
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO investments (id, type, name, status, data_source, user_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    id, 'listed_stock', 'Acme Corp', 'screening', 'manual', 'solo-investor', now, now,
  );
}

let db: DatabaseConnection;

beforeEach(() => {
  db = createDatabase(':memory:');
  seedInvestment(db, 'inv-acme');
});

afterEach(() => {
  db.close();
});

// ---------------------------------------------------------------------------
// Round-trip: persist rules via crud, evaluate, snapshot, retrieve
// ---------------------------------------------------------------------------

describe('thesis-capture round-trip', () => {
  it('createRule → listActiveRules → rule is present with correct fields', () => {
    createRule(db, MOS_RULE_DOC, 'mos-1');
    const active = listActiveRules(db);
    expect(active).toHaveLength(1);
    const rule = active[0];
    expect(rule.id).toBe('mos-1');
    expect(rule.name).toBe('Dhandho #7: Margin of Safety');
    expect(rule.conditions[0].metric).toBe('intrinsic_value_discount');
    expect(rule.conditions[0].value).toBe(0.30);
  });

  it('runEngine result matches expectations for persisted rules', () => {
    createRule(db, MOS_RULE_DOC, 'mos-1');
    createRule(db, MOAT_RULE_DOC, 'moat-1');
    const rules = listActiveRules(db);

    // Both conditions satisfied: MoS=35%, moat=4
    const result = runEngine(rules, { intrinsic_value_discount: 0.35, moat_score: 4 });
    expect(result.blocked).toBe(false);
    expect(result.compositeScore).toBeCloseTo(1.0, 5);
    expect(result.scoringResults).toHaveLength(2);
    expect(result.scoringResults.every((sr) => sr.result === 'pass')).toBe(true);
  });

  it('snapshot preserves the exact rules used at evaluation time', () => {
    createRule(db, MOS_RULE_DOC, 'mos-1');
    const rules = listActiveRules(db);
    const engineResult = runEngine(rules, { intrinsic_value_discount: 0.35 });

    const snapshotId = captureDecisionSnapshot(
      db, 'inv-acme', rules, engineResult.allResults, 0.15, SCENARIOS,
    );

    const snapshot = getDecisionSnapshot(db, snapshotId);
    expect(snapshot).toBeDefined();

    // Rule identity preserved
    expect(snapshot!.activeRules).toHaveLength(1);
    expect(snapshot!.activeRules[0].id).toBe('mos-1');
    expect(snapshot!.activeRules[0].name).toBe('Dhandho #7: Margin of Safety');
    expect(snapshot!.activeRules[0].version).toBe(1);
    expect(snapshot!.activeRules[0].conditions[0].value).toBe(0.30);

    // Scores preserved
    expect(snapshot!.scores).toHaveLength(1);
    expect(snapshot!.scores[0].result).toBe('pass');
    expect(snapshot!.scores[0].conditionResults[0].actual).toBeCloseTo(0.35, 10);
  });

  it('snapshot preserves kelly position as a fraction (not percentage)', () => {
    createRule(db, MOS_RULE_DOC, 'mos-1');
    const rules = listActiveRules(db);
    const result = runEngine(rules, { intrinsic_value_discount: 0.40 });

    const id = captureDecisionSnapshot(db, 'inv-acme', rules, result.allResults, 0.12, []);
    const snapshot = getDecisionSnapshot(db, id);
    // 0.12 is 12% as a fraction — stored and retrieved as-is
    expect(snapshot!.kellyPosition).toBeCloseTo(0.12, 10);
  });

  it('snapshot round-trip is equal for scenarios (probabilityWeight stored as fraction)', () => {
    createRule(db, MOS_RULE_DOC, 'mos-1');
    const rules = listActiveRules(db);
    const result = runEngine(rules, { intrinsic_value_discount: 0.35 });

    const id = captureDecisionSnapshot(db, 'inv-acme', rules, result.allResults, 0.10, SCENARIOS);
    const snapshot = getDecisionSnapshot(db, id);

    expect(snapshot!.scenarios).toHaveLength(3);
    expect(snapshot!.scenarios[0].scenarioCase).toBe('base');
    expect(snapshot!.scenarios[0].probabilityWeight).toBeCloseTo(0.60, 10);
    expect(snapshot!.scenarios[1].probabilityWeight).toBeCloseTo(0.20, 10);
    expect(snapshot!.scenarios[2].probabilityWeight).toBeCloseTo(0.20, 10);
    // Weights sum to 1.0
    const total = snapshot!.scenarios.reduce((s, sc) => s + sc.probabilityWeight, 0);
    expect(total).toBeCloseTo(1.0, 10);
  });

  it('after softDelete, snapshot still preserves the original rule state', () => {
    createRule(db, MOS_RULE_DOC, 'mos-1');
    const rules = listActiveRules(db);
    const result = runEngine(rules, { intrinsic_value_discount: 0.35 });
    const id = captureDecisionSnapshot(db, 'inv-acme', rules, result.allResults, 0.10, []);

    // Delete the rule after snapshot
    softDeleteRule(db, 'mos-1');

    const snapshot = getDecisionSnapshot(db, id);
    // Snapshot preserves the rule as it was — even after deletion
    expect(snapshot!.activeRules).toHaveLength(1);
    expect(snapshot!.activeRules[0].id).toBe('mos-1');
  });
});
