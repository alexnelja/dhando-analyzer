import React from 'react';
import type { PortfolioHistoryEntry } from '@dhando/core';
import { formatZAR, formatPct } from '../../lib/format';

/** Chip styling per Tetlock quadrant (process / outcome). */
function quadrantColor(entry: PortfolioHistoryEntry): string {
  const { processQuality, outcomeQuality } = entry.postMortem;
  if (processQuality === 'good' && outcomeQuality === 'good') return '#788c5d';
  if (processQuality === 'good') return '#6a9bcc'; // good process, bad outcome — variance
  if (outcomeQuality === 'good') return '#d97757'; // poor process, good outcome — luck
  return '#e05252';
}

interface HistorySectionProps {
  history: PortfolioHistoryEntry[];
}

/**
 * Closed positions, collapsed by default. Each entry shows its Tetlock
 * quadrant chip and an expandable post-mortem.
 */
export function HistorySection({ history }: HistorySectionProps) {
  return (
    <details className="bg-white rounded-xl border border-gray-200/60 mb-6">
      <summary className="cursor-pointer select-none px-5 py-4 text-sm font-semibold text-gray-700">
        History — {history.length} closed position{history.length !== 1 ? 's' : ''}
      </summary>

      <div className="px-5 pb-5">
        {history.length === 0 ? (
          <p className="text-xs text-gray-400">No closed positions yet.</p>
        ) : (
          <ul className="space-y-3">
            {history.map((e) => {
              const color = quadrantColor(e);
              return (
                <li
                  key={`${e.investmentId}-${e.exitedAt}`}
                  className="border border-gray-100 rounded-lg p-3"
                >
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-medium text-gray-800">
                      {e.name}
                      {e.ticker && <span className="ml-1 text-gray-400">({e.ticker})</span>}
                    </span>
                    <span className="text-gray-400">
                      {e.enteredAt.slice(0, 10)} → {e.exitedAt.slice(0, 10)}
                    </span>
                    <span className="text-gray-500">
                      {formatZAR(e.entryPrice)} → {formatZAR(e.exitPrice)}
                    </span>
                    <span
                      className="font-medium"
                      style={{ color: e.postMortem.returnPct >= 0 ? '#788c5d' : '#e05252' }}
                    >
                      {formatPct(e.postMortem.returnPct)}
                    </span>
                    <span
                      className="ml-auto px-2 py-0.5 rounded-full text-[10px] font-medium"
                      style={{
                        color,
                        backgroundColor: `${color}14`,
                        border: `1px solid ${color}40`,
                      }}
                    >
                      {e.postMortem.quadrant}
                    </span>
                  </div>

                  <details className="mt-2">
                    <summary className="cursor-pointer select-none text-[11px] text-gray-400 hover:text-gray-600">
                      Post-mortem
                    </summary>
                    <div className="mt-2 space-y-1 text-xs text-gray-600">
                      <p>{e.postMortem.thesisReview}</p>
                      <p>
                        <span className="text-gray-400">Lessons: </span>
                        {e.postMortem.lessons}
                      </p>
                      {e.notes && (
                        <p>
                          <span className="text-gray-400">Notes: </span>
                          {e.notes}
                        </p>
                      )}
                      <p className="text-gray-400">
                        {/* Brier contribution is a score (0 best), not a ratio — shown as-is */}
                        Brier contribution: {e.postMortem.brierContribution.toFixed(3)} ·{' '}
                        {e.postMortem.holdingPeriodDays} days held
                      </p>
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </details>
  );
}
