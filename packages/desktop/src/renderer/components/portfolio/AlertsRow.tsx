import React from 'react';
import type { HoldingAlert, HoldingView, RebalanceSignal, TrafficLight } from '@dhando/core';
import { formatPct } from '../../lib/format';

const STATUS_COLORS: Record<TrafficLight, string> = {
  green: '#788c5d',
  amber: '#d97757',
  red: '#e05252',
};

const URGENCY_COLORS: Record<RebalanceSignal['urgency'], string> = {
  low: '#788c5d',
  medium: '#d97757',
  high: '#e05252',
};

const MINUS = '−';

/** Format a 0–1 delta as percentage points, e.g. 0.114 → "11.4pp". */
function formatPp(fraction: number): string {
  return `${(Math.abs(fraction) * 100).toFixed(1)}pp`;
}

interface AlertsRowProps {
  alerts: HoldingAlert[];
  holdings: HoldingView[];
  rebalanceSignals: RebalanceSignal[];
}

/**
 * MoS-erosion panel beside the rebalance panel. Original MoS is the
 * entry-time margin derived from intrinsic value vs blended cost basis.
 */
export function AlertsRow({ alerts, holdings, rebalanceSignals }: AlertsRowProps) {
  const holdingByInvestment = new Map(holdings.map((h) => [h.investmentId, h]));
  const actionable = rebalanceSignals.filter((s) => s.action !== 'none');

  return (
    <div className="grid grid-cols-2 gap-4 mb-6">
      {/* MoS erosion */}
      <div className="bg-white rounded-xl border border-gray-200/60 p-5">
        <h3 className="text-sm font-semibold text-gray-700 mb-3">Margin of Safety</h3>
        {alerts.length === 0 ? (
          <p className="text-xs text-gray-400">
            No MoS alerts — needs an intrinsic value and a live market price.
          </p>
        ) : (
          <ul className="space-y-2">
            {alerts.map((a) => {
              const h = holdingByInvestment.get(a.investmentId);
              const originalMoS =
                h && h.intrinsicValue != null && h.intrinsicValue > 0
                  ? Math.max(0, (h.intrinsicValue - h.costBasis) / h.intrinsicValue)
                  : null;
              const erosion = originalMoS !== null ? originalMoS - a.currentMoS : null;
              return (
                <li key={a.investmentId} className="flex items-center gap-2 text-xs">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: STATUS_COLORS[a.status] }}
                  />
                  <span className="font-medium text-gray-700 w-14">{h?.ticker ?? a.name}</span>
                  <span className="text-gray-600">
                    {originalMoS !== null ? formatPct(originalMoS) : '—'} → {formatPct(a.currentMoS)}
                  </span>
                  {erosion !== null && erosion !== 0 && (
                    <span
                      className="font-medium"
                      style={{ color: erosion > 0 ? STATUS_COLORS[a.status] : '#788c5d' }}
                    >
                      {erosion > 0 ? MINUS : '+'}
                      {formatPp(erosion)}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Rebalance signals */}
      <div className="bg-white rounded-xl border border-gray-200/60 p-5">
        <h3 className="text-sm font-semibold text-gray-700 mb-3">Rebalance</h3>
        {actionable.length === 0 ? (
          <p className="text-xs text-gray-400">No rebalancing needed — all weights within tolerance.</p>
        ) : (
          <ul className="space-y-2">
            {actionable.map((s) => {
              const h = holdingByInvestment.get(s.investmentId);
              return (
                <li key={s.investmentId} className="flex items-center gap-2 text-xs">
                  <span className="font-medium text-gray-700 w-14">{h?.ticker ?? s.name}</span>
                  <span className="capitalize text-gray-600">{s.action}</span>
                  <span className="text-gray-600">
                    {s.action === 'trim' ? MINUS : '+'}
                    {formatPp(s.drift)}
                  </span>
                  <span
                    className="ml-auto px-1.5 py-0.5 rounded text-[10px] font-medium capitalize"
                    style={{
                      color: URGENCY_COLORS[s.urgency],
                      backgroundColor: `${URGENCY_COLORS[s.urgency]}14`,
                      border: `1px solid ${URGENCY_COLORS[s.urgency]}40`,
                    }}
                  >
                    {s.urgency}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
