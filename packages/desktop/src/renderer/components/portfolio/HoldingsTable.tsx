import React, { useState } from 'react';
import type { HoldingView, FactorView, FactorStatus, RebalanceSignal } from '@dhando/core';
import { formatZAR, formatPct } from '../../lib/format';

const DOT_COLORS: Record<FactorStatus, string> = {
  green: '#788c5d',
  amber: '#d97757',
  red: '#e05252',
  unknown: '#c8c2b8',
};

/** Factors whose raw value is a 0–1 ratio and must be shown as a percentage. */
const RATIO_FACTORS = new Set(['Margin of Safety', 'Kelly Drift']);

const MINUS = '−';

/** Format a 0–1 weight delta as percentage points, e.g. 0.04 → "4.0pp". */
function formatPp(fraction: number): string {
  return `${(Math.abs(fraction) * 100).toFixed(1)}pp`;
}

function factorTitle(f: FactorView): string {
  if (f.status === 'unknown') return `${f.name}: no data`;
  const value = RATIO_FACTORS.has(f.name) ? formatPct(f.value) : f.value.toFixed(2);
  return `${f.name}: ${value}`;
}

function FactorDots({ factors }: { factors: FactorView[] }) {
  return (
    <span className="inline-flex items-center gap-1">
      {factors.map((f) => (
        <span
          key={f.name}
          data-factor-dot
          className={`dot-${f.status} inline-block w-2 h-2 rounded-full shrink-0`}
          title={factorTitle(f)}
          style={{ backgroundColor: DOT_COLORS[f.status] }}
        />
      ))}
    </span>
  );
}

interface LotFormState {
  shares: string;
  price: string;
  fees: string;
  date: string;
}

const EMPTY_LOT_FORM: LotFormState = { shares: '', price: '', fees: '', date: '' };

export interface AddLotInput {
  positionId: string;
  shares: number;
  price: number;
  fees?: number;
  acquiredAt?: string;
}

interface HoldingsTableProps {
  holdings: HoldingView[];
  rebalanceSignals: RebalanceSignal[];
  onAddLot: (input: AddLotInput) => void | Promise<void>;
  onOverridePrice: (ticker: string, close: number) => void | Promise<void>;
  onCloseRequest: (holding: HoldingView) => void;
}

/**
 * One row per active holding: ticker, 8 traffic-light dots, return, weight,
 * drift badge. Click a row to expand its lots, blended basis, add-lot form,
 * price override, and close button.
 */
export function HoldingsTable({
  holdings,
  rebalanceSignals,
  onAddLot,
  onOverridePrice,
  onCloseRequest,
}: HoldingsTableProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [lotForm, setLotForm] = useState<LotFormState>(EMPTY_LOT_FORM);
  const [overrideInput, setOverrideInput] = useState('');

  const signalByInvestment = new Map(rebalanceSignals.map((s) => [s.investmentId, s]));

  function toggle(positionId: string) {
    setExpandedId((cur) => (cur === positionId ? null : positionId));
    setLotForm(EMPTY_LOT_FORM);
    setOverrideInput('');
  }

  function submitLot(holding: HoldingView) {
    const shares = Number(lotForm.shares);
    const price = Number(lotForm.price);
    if (!(shares > 0) || !(price > 0)) return;
    const fees = Number(lotForm.fees);
    void onAddLot({
      positionId: holding.positionId,
      shares,
      price,
      fees: fees > 0 ? fees : 0,
      acquiredAt: lotForm.date ? `${lotForm.date}T00:00:00.000Z` : undefined,
    });
    setLotForm(EMPTY_LOT_FORM);
  }

  function submitOverride(holding: HoldingView) {
    const close = Number(overrideInput);
    if (!holding.ticker || !(close > 0)) return;
    void onOverridePrice(holding.ticker, close);
    setOverrideInput('');
  }

  if (holdings.length === 0) {
    return (
      <div className="bg-white rounded-xl border border-gray-200/60 p-8 text-center text-sm text-gray-400 mb-6">
        No positions. Add your first position above.
      </div>
    );
  }

  return (
    <div className="bg-white rounded-xl border border-gray-200/60 overflow-hidden mb-6">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-gray-100 text-left text-xs text-gray-400">
            <th className="px-4 py-3 font-medium">Holding</th>
            <th className="px-4 py-3 font-medium">Factors</th>
            <th className="px-4 py-3 font-medium text-right">Return</th>
            <th className="px-4 py-3 font-medium text-right">Weight</th>
            <th className="px-4 py-3 font-medium text-right">Drift</th>
          </tr>
        </thead>
        <tbody>
          {holdings.map((h) => {
            const signal = signalByInvestment.get(h.investmentId);
            const actionRequired = signal !== undefined && signal.action !== 'none';
            const expanded = expandedId === h.positionId;
            return (
              <React.Fragment key={h.positionId}>
                <tr
                  className="border-b border-gray-50 cursor-pointer hover:bg-gray-50/60"
                  onClick={() => toggle(h.positionId)}
                >
                  <td className="px-4 py-3">
                    <span className="font-medium text-gray-800">{h.ticker ?? h.name}</span>
                    {h.ticker && <span className="ml-2 text-xs text-gray-400">{h.name}</span>}
                    {h.priceStale && (
                      <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200">
                        stale
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <FactorDots factors={h.factors} />
                  </td>
                  <td
                    className="px-4 py-3 text-right font-medium"
                    style={{ color: h.metrics.returnPct >= 0 ? '#788c5d' : '#e05252' }}
                  >
                    {formatPct(h.metrics.returnPct)}
                  </td>
                  <td className="px-4 py-3 text-right text-gray-600">
                    {formatPct(h.metrics.currentWeight)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {actionRequired && signal ? (
                      <span className="text-xs font-medium" style={{ color: '#d97757' }}>
                        ⚠ {signal.action} {signal.action === 'trim' ? MINUS : '+'}
                        {formatPp(signal.drift)}
                      </span>
                    ) : (
                      <span className="text-xs text-gray-300">—</span>
                    )}
                  </td>
                </tr>

                {expanded && (
                  <tr className="border-b border-gray-100 bg-gray-50/40">
                    <td colSpan={5} className="px-4 py-4">
                      {/* Lots */}
                      <div className="mb-3">
                        <div className="text-xs font-semibold text-gray-600 mb-2">Lots</div>
                        {h.lots.length === 0 ? (
                          <div className="text-xs text-gray-400">No lot records (legacy position).</div>
                        ) : (
                          <table className="text-xs text-gray-600">
                            <thead>
                              <tr className="text-gray-400">
                                <th className="pr-6 py-1 text-left font-medium">Date</th>
                                <th className="pr-6 py-1 text-right font-medium">Shares</th>
                                <th className="pr-6 py-1 text-right font-medium">Price</th>
                                <th className="pr-6 py-1 text-right font-medium">Fees</th>
                              </tr>
                            </thead>
                            <tbody>
                              {h.lots.map((lot) => (
                                <tr key={lot.id}>
                                  <td className="pr-6 py-1">{lot.acquiredAt.slice(0, 10)}</td>
                                  <td className="pr-6 py-1 text-right">{lot.shares.toLocaleString()}</td>
                                  <td className="pr-6 py-1 text-right">{formatZAR(lot.price)}</td>
                                  <td className="pr-6 py-1 text-right">{formatZAR(lot.fees)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                        <div className="text-xs text-gray-500 mt-2">
                          Blended basis: <span className="font-medium text-gray-700">{formatZAR(h.costBasis)}</span>
                          <span className="mx-2 text-gray-300">·</span>
                          Current: <span className="font-medium text-gray-700">{formatZAR(h.currentPrice)}</span>
                        </div>
                      </div>

                      {/* Add lot */}
                      <div className="flex items-end gap-2 mb-3">
                        <div>
                          <label htmlFor={`lot-shares-${h.positionId}`} className="block text-[10px] text-gray-400 mb-0.5">
                            Lot shares
                          </label>
                          <input
                            id={`lot-shares-${h.positionId}`}
                            type="number"
                            value={lotForm.shares}
                            onChange={(e) => setLotForm((f) => ({ ...f, shares: e.target.value }))}
                            className="w-20 border border-gray-200 rounded px-2 py-1 text-xs focus:outline-none focus:border-orange-400"
                          />
                        </div>
                        <div>
                          <label htmlFor={`lot-price-${h.positionId}`} className="block text-[10px] text-gray-400 mb-0.5">
                            Lot price
                          </label>
                          <input
                            id={`lot-price-${h.positionId}`}
                            type="number"
                            value={lotForm.price}
                            onChange={(e) => setLotForm((f) => ({ ...f, price: e.target.value }))}
                            className="w-24 border border-gray-200 rounded px-2 py-1 text-xs focus:outline-none focus:border-orange-400"
                          />
                        </div>
                        <div>
                          <label htmlFor={`lot-fees-${h.positionId}`} className="block text-[10px] text-gray-400 mb-0.5">
                            Lot fees
                          </label>
                          <input
                            id={`lot-fees-${h.positionId}`}
                            type="number"
                            value={lotForm.fees}
                            onChange={(e) => setLotForm((f) => ({ ...f, fees: e.target.value }))}
                            className="w-20 border border-gray-200 rounded px-2 py-1 text-xs focus:outline-none focus:border-orange-400"
                          />
                        </div>
                        <div>
                          <label htmlFor={`lot-date-${h.positionId}`} className="block text-[10px] text-gray-400 mb-0.5">
                            Lot date
                          </label>
                          <input
                            id={`lot-date-${h.positionId}`}
                            type="date"
                            value={lotForm.date}
                            onChange={(e) => setLotForm((f) => ({ ...f, date: e.target.value }))}
                            className="border border-gray-200 rounded px-2 py-1 text-xs focus:outline-none focus:border-orange-400"
                          />
                        </div>
                        <button
                          onClick={() => submitLot(h)}
                          className="px-3 py-1 text-xs text-white rounded hover:opacity-90"
                          style={{ backgroundColor: '#d97757' }}
                        >
                          Add lot
                        </button>
                      </div>

                      {/* Price override + close */}
                      <div className="flex items-end gap-2">
                        <div>
                          <label htmlFor={`override-${h.positionId}`} className="block text-[10px] text-gray-400 mb-0.5">
                            Override price
                          </label>
                          <input
                            id={`override-${h.positionId}`}
                            type="number"
                            value={overrideInput}
                            disabled={!h.ticker}
                            placeholder={h.ticker ? '' : 'no ticker'}
                            onChange={(e) => setOverrideInput(e.target.value)}
                            className="w-24 border border-gray-200 rounded px-2 py-1 text-xs focus:outline-none focus:border-orange-400 disabled:bg-gray-50"
                          />
                        </div>
                        <button
                          onClick={() => submitOverride(h)}
                          disabled={!h.ticker}
                          className="px-3 py-1 text-xs text-gray-600 border border-gray-200 rounded hover:border-gray-300 disabled:opacity-50"
                        >
                          Set
                        </button>
                        <div className="flex-1" />
                        <button
                          onClick={() => onCloseRequest(h)}
                          className="px-3 py-1 text-xs rounded border border-gray-200 text-gray-500 hover:text-gray-700 hover:border-gray-300"
                        >
                          Close position
                        </button>
                      </div>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
