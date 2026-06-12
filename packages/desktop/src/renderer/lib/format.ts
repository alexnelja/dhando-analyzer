/**
 * Format ZAR currency with R prefix and space-separated thousands: 1234567 → "R 1 234 567".
 * Negative values render as "-R 2 501" (minus before R, absolute value formatted).
 */
export function formatZAR(value: number): string {
  const isNegative = value < 0;
  const absValue = Math.abs(value);
  const rounded = Math.round(absValue);
  const formatted = rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return isNegative ? `-R ${formatted}` : `R ${formatted}`;
}

/** Format a decimal as percentage: 0.08 → "8.0%" */
export function formatPct(value: number, decimals: number = 1): string {
  return `${(value * 100).toFixed(decimals)}%`;
}

/** Parse percentage input back to decimal: "8" → 0.08, "8%" → 0.08 */
export function parsePctInput(input: string): number {
  const cleaned = input.replace('%', '').trim();
  return parseFloat(cleaned) / 100;
}

/** Format large numbers with abbreviation: 100000000 → "100.0M" */
export function formatNumber(value: number): string {
  if (Math.abs(value) >= 1e9) return `${(value / 1e9).toFixed(1)}B`;
  if (Math.abs(value) >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
  if (Math.abs(value) >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
  return value.toFixed(0);
}

/** Format a ratio for display: 4.5 → "4.5x" */
export function formatMultiple(value: number): string {
  return `${value.toFixed(1)}x`;
}

/**
 * Format a 0–1 fraction delta as percentage points (absolute value),
 * e.g. 0.114 → "11.4pp", -0.04 → "4.0pp". Callers render the sign themselves.
 */
export function formatPp(fraction: number): string {
  return `${(Math.abs(fraction) * 100).toFixed(1)}pp`;
}
