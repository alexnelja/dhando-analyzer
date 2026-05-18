/**
 * Tests verifying that the 9 Pabrai "Dhandho" rules produce documented scores
 * on known inputs, and that composite aggregation behaves correctly.
 *
 * All metric values here use the same unit as the YAML rules:
 *   - Fractions where YAML says fraction (e.g. intrinsic_value_discount: 0.3)
 *   - Integers/raw scores where YAML says so (e.g. moat_score: 3, years_operating: 5)
 */
import { describe, it, expect } from 'vitest';
import { evaluateRule } from '../../src/rules-engine/evaluator.js';
import { runEngine } from '../../src/rules-engine/engine.js';
import type { Rule } from '../../src/models/rule.js';

// ---------------------------------------------------------------------------
// Fixtures — one Rule object for each Pabrai principle, mirroring the YAML
// ---------------------------------------------------------------------------

function makePabraiRule(
  id: string,
  name: string,
  metric: string,
  operator: Rule['conditions'][number]['operator'],
  value: number,
): Rule {
  return {
    id,
    name,
    version: 1,
    category: 'quality',
    type: 'scoring',
    sourceType: 'book',
    sourceDetail: 'Pabrai - The Dhandho Investor',
    description: name,
    conditions: [{ metric, operator, value, weight: 1.0 }],
    weight: 1.0,
    active: true,
    activeFrom: new Date('2024-01-01'),
    activeTo: null,
    createdAt: new Date('2024-01-01'),
    timesFired: 0,
    timesCorrect: 0,
    believabilityScore: 0.5,
  };
}

// Mirrors rules/pabrai-9-principles.yaml exactly
const RULE_1  = makePabraiRule('p1',  'Dhandho #1: Existing Business',                 'years_operating',          'gte', 5);
const RULE_2  = makePabraiRule('p2',  'Dhandho #2: Simple Business / Slow Industry',   'industry_change_rate',     'lte', 0.1);
const RULE_3  = makePabraiRule('p3',  'Dhandho #3: Distressed Business',               'distress_permanence_score','lte', 3.5);
const RULE_4  = makePabraiRule('p4',  'Dhandho #4: Durable Competitive Advantage',     'moat_score',               'gte', 3);
const RULE_5  = makePabraiRule('p5',  'Dhandho #5: Few Big Bets',                      'kelly_position',           'gte', 0.1);
const RULE_6  = makePabraiRule('p6',  'Dhandho #6: Fixate on Arbitrage',               'arbitrage_spread',         'gte', 0.05);
const RULE_7  = makePabraiRule('p7',  'Dhandho #7: Margin of Safety (30% minimum)',    'intrinsic_value_discount', 'gte', 0.3);
const RULE_8  = makePabraiRule('p8',  'Dhandho #8: Low Risk, High Uncertainty',        'uncertainty_score',        'gte', 6);
const RULE_9  = makePabraiRule('p9',  'Dhandho #9: Copycat, Not Innovator',            'innovation_score',         'lte', 3);

const ALL_PABRAI_RULES = [RULE_1, RULE_2, RULE_3, RULE_4, RULE_5, RULE_6, RULE_7, RULE_8, RULE_9];

// ---------------------------------------------------------------------------
// "Ideal" investment context: every metric exactly at the documented threshold
// ---------------------------------------------------------------------------

const IDEAL_CONTEXT: Record<string, number> = {
  years_operating:          5,     // exactly gte 5 → pass
  industry_change_rate:     0.1,   // exactly lte 0.1 → pass
  distress_permanence_score:3.5,   // exactly lte 3.5 → pass
  moat_score:               3,     // exactly gte 3 → pass
  kelly_position:           0.1,   // exactly gte 0.1 → pass
  arbitrage_spread:         0.05,  // exactly gte 0.05 (5%) → pass
  intrinsic_value_discount: 0.30,  // exactly gte 0.30 (30%) → pass
  uncertainty_score:        6,     // exactly gte 6 → pass
  innovation_score:         3,     // exactly lte 3 → pass
};

// ---------------------------------------------------------------------------
// Individual rule score tests
// ---------------------------------------------------------------------------

describe('Dhandho #7 — Margin of Safety', () => {
  it('passes when discount is exactly at the 30% threshold', () => {
    const result = evaluateRule(RULE_7, { intrinsic_value_discount: 0.30 });
    expect(result.result).toBe('pass');
    expect(result.weightedScore).toBe(1.0);
  });

  it('passes when discount exceeds the threshold (e.g. 45%)', () => {
    const result = evaluateRule(RULE_7, { intrinsic_value_discount: 0.45 });
    expect(result.result).toBe('pass');
    expect(result.weightedScore).toBe(1.0);
  });

  it('fails when discount is below the threshold (e.g. 29%)', () => {
    const result = evaluateRule(RULE_7, { intrinsic_value_discount: 0.29 });
    expect(result.result).toBe('fail');
    expect(result.weightedScore).toBe(0);
  });

  it('condition detail shows the 0.30 threshold and the actual value', () => {
    const result = evaluateRule(RULE_7, { intrinsic_value_discount: 0.45 });
    expect(result.conditionResults[0].threshold).toBe(0.30);
    expect(result.conditionResults[0].actual).toBeCloseTo(0.45, 10);
    expect(result.conditionResults[0].passed).toBe(true);
  });
});

describe('Dhandho #5 — Few Big Bets (Kelly position >= 10%)', () => {
  it('passes when kelly position is exactly 10%', () => {
    const result = evaluateRule(RULE_5, { kelly_position: 0.10 });
    expect(result.result).toBe('pass');
  });

  it('fails when kelly position is below 10%', () => {
    const result = evaluateRule(RULE_5, { kelly_position: 0.09 });
    expect(result.result).toBe('fail');
  });
});

describe('Dhandho #6 — Fixate on Arbitrage (spread >= 5%)', () => {
  it('passes when spread is exactly 5%', () => {
    const result = evaluateRule(RULE_6, { arbitrage_spread: 0.05 });
    expect(result.result).toBe('pass');
  });

  it('fails when spread is below 5%', () => {
    const result = evaluateRule(RULE_6, { arbitrage_spread: 0.04 });
    expect(result.result).toBe('fail');
  });
});

describe('Dhandho #2 — Slow-Changing Industry (change rate <= 10%)', () => {
  it('passes when change rate is exactly at threshold', () => {
    const result = evaluateRule(RULE_2, { industry_change_rate: 0.10 });
    expect(result.result).toBe('pass');
  });

  it('fails when change rate exceeds threshold', () => {
    const result = evaluateRule(RULE_2, { industry_change_rate: 0.11 });
    expect(result.result).toBe('fail');
  });
});

// ---------------------------------------------------------------------------
// Aggregation: all 9 principles via runEngine
// ---------------------------------------------------------------------------

describe('Pabrai 9-principles — full aggregation', () => {
  it('all 9 rules pass on ideal context → compositeScore = 1.0', () => {
    const result = runEngine(ALL_PABRAI_RULES, IDEAL_CONTEXT);
    expect(result.blocked).toBe(false);
    expect(result.hardGateFails).toHaveLength(0);
    expect(result.scoringResults).toHaveLength(9);
    expect(result.compositeScore).toBeCloseTo(1.0, 5);
  });

  it('all 9 rules fail on empty context → compositeScore = 0.0', () => {
    const result = runEngine(ALL_PABRAI_RULES, {});
    expect(result.compositeScore).toBeCloseTo(0.0, 5);
    // scoring rules with all conditions failing → weightedScore = 0 → fail, still in scoringResults
    expect(result.scoringResults).toHaveLength(9);
    expect(result.blocked).toBe(false); // these are scoring, not hard_gate
  });

  it('compositeScore is weighted average of individual weightedScores', () => {
    // Only RULE_7 passes (MoS present and passing); other metrics absent → fail
    const partialContext: Record<string, number> = {
      intrinsic_value_discount: 0.40,
    };
    const result = runEngine(ALL_PABRAI_RULES, partialContext);

    // 1 rule passes (weightedScore=1.0), 8 rules fail (weightedScore=0)
    // all rule.weight = 1.0 → compositeScore = 1.0/9 ≈ 0.1111
    expect(result.compositeScore).toBeCloseTo(1 / 9, 5);
  });

  it('compositeScore for 3 of 9 rules passing = 3/9', () => {
    const context: Record<string, number> = {
      intrinsic_value_discount: 0.40, // rule 7 passes
      years_operating:          10,   // rule 1 passes
      moat_score:               4,    // rule 4 passes
    };
    const result = runEngine(ALL_PABRAI_RULES, context);
    expect(result.compositeScore).toBeCloseTo(3 / 9, 5);
  });

  it('scoring rules never appear in hardGateFails even when all fail', () => {
    const result = runEngine(ALL_PABRAI_RULES, {});
    expect(result.hardGateFails).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Mixed hard_gate + scoring scenario
// ---------------------------------------------------------------------------

describe('hard_gate + Pabrai scoring — mixed rule set', () => {
  it('hard_gate block prevents investment even when all scoring rules pass', () => {
    const hardGate: Rule = {
      ...RULE_7,
      id: 'hg-1',
      type: 'hard_gate',
      conditions: [{ metric: 'debt_to_equity', operator: 'lte', value: 2.0, weight: 1.0 }],
    };

    const result = runEngine([hardGate, ...ALL_PABRAI_RULES], {
      ...IDEAL_CONTEXT,
      debt_to_equity: 3.0, // fails hard gate
    });

    expect(result.blocked).toBe(true);
    expect(result.hardGateFails).toHaveLength(1);
    expect(result.hardGateFails[0].ruleId).toBe('hg-1');
    // compositeScore is still computed for scoring rules
    expect(result.compositeScore).toBeCloseTo(1.0, 5);
  });
});
