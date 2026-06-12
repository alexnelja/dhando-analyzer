import React from 'react';
import type { PortfolioDashboard } from '@dhando/core';
import { formatZAR, formatPct } from '../../lib/format';
import { TrafficLight, type TrafficLightStatus } from '../TrafficLight';

const RISK_LIGHT: Record<'low' | 'medium' | 'high', TrafficLightStatus> = {
  low: 'green',
  medium: 'amber',
  high: 'red',
};

interface SummaryStripProps {
  dashboard: PortfolioDashboard;
}

/**
 * Top-of-page summary: total value, return %, overall risk light, calibration
 * badge, actionable rebalance-signal count, and a stale-price notice.
 */
export function SummaryStrip({ dashboard }: SummaryStripProps) {
  const { holdings, summary, rebalanceSignals } = dashboard;

  const totalCost = holdings.reduce((sum, h) => sum + h.costBasis * h.shares, 0);
  const returnPct = totalCost > 0 ? (summary.totalValue - totalCost) / totalCost : null;
  const signalCount = rebalanceSignals.filter((s) => s.action !== 'none').length;
  const staleHoldings = holdings.filter((h) => h.priceStale);

  return (
    <div className="mb-6">
      <div className="grid grid-cols-5 gap-4">
        <div className="bg-white rounded-xl border border-gray-200/60 p-4">
          <div className="text-xs text-gray-500 mb-1">Total Value</div>
          <div className="text-lg font-semibold text-gray-900">{formatZAR(summary.totalValue)}</div>
        </div>
        <div className="bg-white rounded-xl border border-gray-200/60 p-4">
          <div className="text-xs text-gray-500 mb-1">Return</div>
          <div
            className="text-lg font-semibold"
            style={{ color: (returnPct ?? 0) >= 0 ? '#788c5d' : '#e05252' }}
          >
            {returnPct === null ? '—' : formatPct(returnPct)}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-gray-200/60 p-4">
          <div className="text-xs text-gray-500 mb-1">Overall Risk</div>
          <div className="mt-1">
            <TrafficLight status={RISK_LIGHT[summary.overallRisk]} label={summary.overallRisk} />
          </div>
        </div>
        <div className="bg-white rounded-xl border border-gray-200/60 p-4">
          <div className="text-xs text-gray-500 mb-1">Calibration</div>
          <div className="text-lg font-semibold text-gray-900">
            {summary.calibrationScore === null ? '—' : formatPct(summary.calibrationScore)}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-gray-200/60 p-4">
          <div className="text-xs text-gray-500 mb-1">Rebalance</div>
          <div
            className="text-lg font-semibold"
            style={{ color: signalCount > 0 ? '#d97757' : '#788c5d' }}
          >
            {signalCount > 0 ? `⚠ ${signalCount} signal${signalCount !== 1 ? 's' : ''}` : 'In balance'}
          </div>
        </div>
      </div>

      {staleHoldings.length > 0 && (
        <div
          className="mt-3 rounded-lg px-4 py-2 text-xs"
          style={{ backgroundColor: 'rgba(217,119,87,0.08)', color: '#b05c3f', border: '1px solid rgba(217,119,87,0.25)' }}
        >
          Stale prices — no market quote for{' '}
          {staleHoldings.map((h) => h.ticker ?? h.name).join(', ')}; valued from a proxy
          (intrinsic value or cost basis).
        </div>
      )}
    </div>
  );
}
