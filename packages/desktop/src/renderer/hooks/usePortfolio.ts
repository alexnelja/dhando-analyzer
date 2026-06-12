/**
 * `usePortfolio` — thin state container around the `window.dhando.portfolio.*`
 * IPC bridge.
 *
 * Fetches the dashboard and history on mount, exposes them as reactive state,
 * and provides mutation helpers that each refresh the data after completing.
 *
 * Design decisions:
 * - NO event-listener subscription — all mutations flow through this hook and
 *   call `refresh()` afterwards, so a change event bus is unnecessary.
 * - `createPosition` calls `createWithLot` (NOT `upsert`); a lot-less position
 *   breaks the dashboard assembler's average-cost calculation.
 * - All mutation arguments are typed as `unknown` at the IPC call site because
 *   the preload bridge uses `unknown` for forward-compat; callers supply
 *   properly-shaped objects.
 */

import { useCallback, useEffect, useState } from 'react';
import type { PortfolioDashboard, PortfolioHistoryEntry } from '@dhando/core';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface UsePortfolioResult {
  /** The assembled dashboard payload, or null while loading / on error. */
  dashboard: PortfolioDashboard | null;
  /** Closed-position history, newest first. */
  history: PortfolioHistoryEntry[];
  /** True during the initial fetch or any refresh in-flight. */
  loading: boolean;
  /** Error message from the most recent failed fetch, or null. */
  error: string | null;
  /** Re-fetch dashboard and history on demand. */
  refresh: () => Promise<void>;
  /**
   * Open a new position with its first lot.
   * Calls `window.dhando.portfolio.createWithLot` — never `upsert`.
   */
  createPosition: (input: unknown) => Promise<void>;
  /** Add a buy lot to an existing position. */
  addLot: (input: unknown) => Promise<void>;
  /** Push a manual price override for a ticker into the price cache. */
  overridePrice: (ticker: string, close: number) => Promise<void>;
  /** Close a position, recording the exit price and optional notes. */
  closePosition: (investmentId: string, exitPrice: number, notes?: string) => Promise<void>;
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

function portfolioApi() {
  return (window as any).dhando?.portfolio as typeof window.dhando.portfolio;
}

export function usePortfolio(): UsePortfolioResult {
  const [dashboard, setDashboard] = useState<PortfolioDashboard | null>(null);
  const [history, setHistory] = useState<PortfolioHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const api = portfolioApi();
      const [dash, hist] = await Promise.all([
        api.dashboard() as Promise<PortfolioDashboard>,
        api.history() as Promise<PortfolioHistoryEntry[]>,
      ]);
      setDashboard(dash);
      setHistory(hist);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // -------------------------------------------------------------------------
  // Mutations — each awaits the IPC call then triggers a refresh
  // -------------------------------------------------------------------------

  const createPosition = useCallback(
    async (input: unknown) => {
      await portfolioApi().createWithLot(input);
      await refresh();
    },
    [refresh],
  );

  const addLot = useCallback(
    async (input: unknown) => {
      await portfolioApi().addLot(input);
      await refresh();
    },
    [refresh],
  );

  const overridePrice = useCallback(
    async (ticker: string, close: number) => {
      await portfolioApi().overridePrice(ticker, close);
      await refresh();
    },
    [refresh],
  );

  const closePosition = useCallback(
    async (investmentId: string, exitPrice: number, notes?: string) => {
      await portfolioApi().close(investmentId, exitPrice, notes);
      await refresh();
    },
    [refresh],
  );

  return {
    dashboard,
    history,
    loading,
    error,
    refresh,
    createPosition,
    addLot,
    overridePrice,
    closePosition,
  };
}
