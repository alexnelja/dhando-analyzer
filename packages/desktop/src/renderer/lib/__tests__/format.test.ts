/**
 * Unit tests for format.ts helpers.
 *
 * Tests ZAR formatting and existing percentage/number formatters.
 * Run with: pnpm --filter @dhando/desktop test -- format
 */

import { describe, it, expect } from 'vitest';
import { formatZAR, formatPct, formatNumber, formatMultiple, formatPp } from '../format';

describe('formatZAR', () => {
  it('formats positive integers with space-separated thousands and R prefix', () => {
    expect(formatZAR(1234567)).toBe('R 1 234 567');
  });

  it('rounds to nearest integer (standard rounding)', () => {
    expect(formatZAR(1234567.4)).toBe('R 1 234 567');
    expect(formatZAR(1234567.6)).toBe('R 1 234 568');
  });

  it('formats zero', () => {
    expect(formatZAR(0)).toBe('R 0');
  });

  it('formats negative amounts with minus prefix', () => {
    expect(formatZAR(-2500.6)).toBe('-R 2 501');
  });

  it('formats small amounts without thousands separator', () => {
    expect(formatZAR(999)).toBe('R 999');
    expect(formatZAR(500)).toBe('R 500');
  });

  it('uses plain space as thousands separator (not narrow no-break space)', () => {
    const result = formatZAR(1000000);
    // Verify no narrow no-break space (U+202F) is present
    expect(result).not.toContain(' ');
    // Verify plain space separator in the digits portion (slice removes the 'R ' prefix,
    // whose plain space would make a whole-string assertion a tautology)
    expect(result.slice(2)).toContain(' ');
  });
});

describe('formatPct', () => {
  it('formats 0.35 as 35.0%', () => {
    expect(formatPct(0.35)).toBe('35.0%');
  });

  it('formats 1.0 as 100.0%', () => {
    expect(formatPct(1.0)).toBe('100.0%');
  });

  it('formats 0 as 0.0%', () => {
    expect(formatPct(0)).toBe('0.0%');
  });

  it('supports custom decimal places', () => {
    expect(formatPct(0.6234, 2)).toBe('62.34%');
  });

  it('formats 0.182 as 18.2% (characterization test)', () => {
    expect(formatPct(0.182)).toBe('18.2%');
  });
});

describe('formatNumber', () => {
  it('formats billions', () => {
    expect(formatNumber(1000000000)).toBe('1.0B');
  });

  it('formats millions', () => {
    expect(formatNumber(100000000)).toBe('100.0M');
  });

  it('formats thousands', () => {
    expect(formatNumber(100000)).toBe('100.0K');
  });

  it('formats small numbers as integers', () => {
    expect(formatNumber(500)).toBe('500');
  });

  it('handles negative values', () => {
    expect(formatNumber(-100000000)).toBe('-100.0M');
  });
});

describe('formatMultiple', () => {
  it('formats 4.5 as 4.5x', () => {
    expect(formatMultiple(4.5)).toBe('4.5x');
  });

  it('formats 1.0 as 1.0x', () => {
    expect(formatMultiple(1.0)).toBe('1.0x');
  });

  it('formats 0.5 as 0.5x', () => {
    expect(formatMultiple(0.5)).toBe('0.5x');
  });
});

describe('formatPp', () => {
  it('formats a 0–1 fraction as percentage points', () => {
    expect(formatPp(0.114)).toBe('11.4pp');
  });

  it('takes the absolute value of negative deltas (caller renders the sign)', () => {
    expect(formatPp(-0.04)).toBe('4.0pp');
  });

  it('formats zero', () => {
    expect(formatPp(0)).toBe('0.0pp');
  });
});
