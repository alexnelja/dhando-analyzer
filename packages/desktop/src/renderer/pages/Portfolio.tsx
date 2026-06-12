import React, { useEffect, useState } from 'react';
import type { HoldingView } from '@dhando/core';
import { usePortfolio } from '../hooks/usePortfolio';
import { listWatchlist, type InvestmentRow } from '../lib/ipc';
import { formatZAR } from '../lib/format';
import { SummaryStrip } from '../components/portfolio/SummaryStrip';
import { HoldingsTable, type AddLotInput } from '../components/portfolio/HoldingsTable';
import { AlertsRow } from '../components/portfolio/AlertsRow';
import { CalibrationSection } from '../components/portfolio/CalibrationSection';
import { HistorySection } from '../components/portfolio/HistorySection';
import { CloseModal } from '../components/portfolio/CloseModal';

/**
 * Portfolio dashboard — single scrolling page ("layout A"):
 * summary strip → holdings (traffic lights + lots) → MoS/rebalance alerts →
 * Brier calibration → closed-position history.
 *
 * All data flows through usePortfolio(); new positions go through
 * createPosition (atomic position + founding lot) — never the legacy upsert.
 */
export function Portfolio() {
  const {
    dashboard,
    history,
    loading,
    error,
    refresh,
    createPosition,
    addLot,
    overridePrice,
    closePosition,
  } = usePortfolio();

  const [investments, setInvestments] = useState<InvestmentRow[]>([]);
  const [showAddForm, setShowAddForm] = useState(false);
  const [addForm, setAddForm] = useState({ investmentId: '', price: 0, shares: 0, fees: 0 });
  const [saving, setSaving] = useState(false);
  const [closingHolding, setClosingHolding] = useState<HoldingView | null>(null);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    listWatchlist()
      .then(setInvestments)
      .catch((err) => console.error(err));
  }, []);

  async function handleAddPosition() {
    if (!addForm.investmentId || addForm.price <= 0 || addForm.shares <= 0) return;
    setSaving(true);
    try {
      await createPosition({
        investmentId: addForm.investmentId,
        shares: addForm.shares,
        price: addForm.price,
        fees: addForm.fees > 0 ? addForm.fees : 0,
      });
      setShowAddForm(false);
      setAddForm({ investmentId: '', price: 0, shares: 0, fees: 0 });
    } catch (err) {
      console.error(err);
    } finally {
      setSaving(false);
    }
  }

  async function handleAddLot(input: AddLotInput) {
    try {
      await addLot(input);
    } catch (err) {
      console.error(err);
    }
  }

  async function handleOverridePrice(ticker: string, close: number) {
    try {
      await overridePrice(ticker, close);
    } catch (err) {
      console.error(err);
    }
  }

  async function handleConfirmClose(exitPrice: number, notes?: string) {
    if (!closingHolding) return;
    setClosing(true);
    try {
      await closePosition(closingHolding.investmentId, exitPrice, notes);
      setClosingHolding(null);
    } catch (err) {
      console.error(err);
    } finally {
      setClosing(false);
    }
  }

  return (
    <div className="p-8 max-w-6xl">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">Portfolio</h1>
          <p className="text-gray-500 mt-1 text-sm">
            Holdings, traffic lights, rebalancing signals, and calibration
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => void refresh()}
            disabled={loading}
            className="px-4 py-2 rounded-lg text-sm font-medium border transition-colors hover:opacity-90 disabled:opacity-50"
            style={{ color: '#6a9bcc', borderColor: 'rgba(106,155,204,0.4)', backgroundColor: 'rgba(106,155,204,0.06)' }}
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
          <button
            onClick={() => setShowAddForm((v) => !v)}
            className="px-4 py-2 rounded-lg text-sm font-medium text-white hover:opacity-90"
            style={{ backgroundColor: '#d97757' }}
          >
            + Add Position
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Add position form — submits via createPosition (position + founding lot) */}
      {showAddForm && (
        <div className="bg-white rounded-xl border border-gray-200/60 p-5 mb-6">
          <h3 className="text-sm font-semibold text-gray-700 mb-4">Add Position</h3>
          <div className="grid grid-cols-4 gap-4 mb-4">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Investment</label>
              <select
                value={addForm.investmentId}
                onChange={(e) => setAddForm((f) => ({ ...f, investmentId: e.target.value }))}
                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-orange-400"
              >
                <option value="">Select...</option>
                {investments.map((inv) => (
                  <option key={inv.id} value={inv.id}>{inv.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Entry Price (ZAR per share)</label>
              <input
                type="number"
                value={addForm.price || ''}
                onChange={(e) => setAddForm((f) => ({ ...f, price: Number(e.target.value) }))}
                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-orange-400"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Shares</label>
              <input
                type="number"
                value={addForm.shares || ''}
                onChange={(e) => setAddForm((f) => ({ ...f, shares: Number(e.target.value) }))}
                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-orange-400"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Fees (ZAR, optional)</label>
              <input
                type="number"
                value={addForm.fees || ''}
                onChange={(e) => setAddForm((f) => ({ ...f, fees: Number(e.target.value) }))}
                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-orange-400"
              />
            </div>
          </div>

          {addForm.price > 0 && addForm.shares > 0 && (
            <div className="mb-4 text-xs text-gray-500">
              Total cost:{' '}
              <span className="font-medium text-gray-700">
                {formatZAR(addForm.price * addForm.shares + addForm.fees)}
              </span>
            </div>
          )}

          <div className="flex gap-3">
            <button
              onClick={() => void handleAddPosition()}
              disabled={saving}
              className="px-4 py-2 text-sm text-white rounded-lg hover:opacity-90 disabled:opacity-50"
              style={{ backgroundColor: '#d97757' }}
            >
              {saving ? 'Saving…' : 'Add Position'}
            </button>
            <button
              onClick={() => setShowAddForm(false)}
              className="px-4 py-2 text-sm text-gray-600 border border-gray-200 rounded-lg hover:border-gray-300"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {loading && !dashboard ? (
        <div className="flex items-center justify-center py-16 text-gray-400 text-sm">Loading…</div>
      ) : dashboard ? (
        <>
          <SummaryStrip dashboard={dashboard} />
          <HoldingsTable
            holdings={dashboard.holdings}
            rebalanceSignals={dashboard.rebalanceSignals}
            onAddLot={handleAddLot}
            onOverridePrice={handleOverridePrice}
            onCloseRequest={setClosingHolding}
          />
          <AlertsRow
            alerts={dashboard.alerts}
            holdings={dashboard.holdings}
            rebalanceSignals={dashboard.rebalanceSignals}
          />
          <CalibrationSection calibration={dashboard.calibration} />
          <HistorySection history={history} />
        </>
      ) : null}

      {closingHolding && (
        <CloseModal
          holding={closingHolding}
          busy={closing}
          onConfirm={handleConfirmClose}
          onCancel={() => setClosingHolding(null)}
        />
      )}
    </div>
  );
}
