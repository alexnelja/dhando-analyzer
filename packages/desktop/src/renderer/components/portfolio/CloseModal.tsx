import React, { useState } from 'react';
import type { HoldingView } from '@dhando/core';

interface CloseModalProps {
  holding: HoldingView;
  onConfirm: (exitPrice: number, notes?: string) => void | Promise<void>;
  onCancel: () => void;
  busy?: boolean;
}

/**
 * Close-position modal. Exit price pre-fills from the holding's current
 * price; notes are optional and feed the journal post-mortem. The Tetlock
 * quadrant appears in History after the close (no live preview by design).
 */
export function CloseModal({ holding, onConfirm, onCancel, busy = false }: CloseModalProps) {
  const [exitPrice, setExitPrice] = useState(String(holding.currentPrice));
  const [notes, setNotes] = useState('');

  const price = Number(exitPrice);
  const valid = Number.isFinite(price) && price > 0;

  function confirm() {
    if (!valid || busy) return;
    void onConfirm(price, notes.trim() ? notes.trim() : undefined);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="bg-white rounded-xl shadow-lg border border-gray-200 p-6 w-96">
        <h3 className="text-sm font-semibold text-gray-800 mb-1">Close Position</h3>
        <p className="text-xs text-gray-500 mb-4">
          Closing <span className="font-medium text-gray-700">{holding.name}</span>
          {holding.ticker && <span className="text-gray-400"> ({holding.ticker})</span>}
        </p>

        <label htmlFor="close-exit-price" className="block text-xs font-medium text-gray-600 mb-1">
          Exit Price (ZAR per share)
        </label>
        <input
          id="close-exit-price"
          type="number"
          min="0"
          step="0.01"
          value={exitPrice}
          onChange={(e) => setExitPrice(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') confirm();
            if (e.key === 'Escape') onCancel();
          }}
          autoFocus
          className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-orange-400 mb-3"
        />

        <label htmlFor="close-notes" className="block text-xs font-medium text-gray-600 mb-1">
          What happened / lessons (optional)
        </label>
        <textarea
          id="close-notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={3}
          className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-orange-400 mb-4 resize-none"
          placeholder="Thesis outcome, surprises, what you'd do differently…"
        />

        <div className="flex gap-3">
          <button
            onClick={confirm}
            disabled={!valid || busy}
            className="px-4 py-2 text-sm text-white rounded-lg hover:opacity-90 disabled:opacity-50"
            style={{ backgroundColor: '#d97757' }}
          >
            {busy ? 'Closing…' : 'Confirm Close'}
          </button>
          <button
            onClick={onCancel}
            className="px-4 py-2 text-sm text-gray-600 border border-gray-200 rounded-lg hover:border-gray-300"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
