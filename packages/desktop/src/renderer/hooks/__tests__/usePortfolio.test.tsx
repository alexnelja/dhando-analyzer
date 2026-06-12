// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { usePortfolio } from '../usePortfolio.js';
import type { PortfolioDashboard, PortfolioHistoryEntry } from '@dhando/core';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const makeDashboard = (): PortfolioDashboard => ({
  holdings: [],
  summary: {
    totalPositions: 0,
    totalValue: 0,
    weightedCompositeScore: 0,
    redCount: 0,
    amberCount: 0,
    greenCount: 0,
    overallRisk: 'low',
    calibrationScore: null,
    isWellCalibrated: null,
  },
  alerts: [],
  rebalanceSignals: [],
  calibration: null,
});

const makeHistory = (): PortfolioHistoryEntry[] => [];

// ---------------------------------------------------------------------------
// Mock window.dhando
// ---------------------------------------------------------------------------

beforeEach(() => {
  (window as any).dhando = {
    portfolio: {
      dashboard: vi.fn(async () => makeDashboard()),
      history: vi.fn(async () => makeHistory()),
      createWithLot: vi.fn(async (_input: unknown) => 'pos-1'),
      addLot: vi.fn(async (_input: unknown) => 'lot-1'),
      overridePrice: vi.fn(async (_ticker: string, _close: number) => ({ ok: true })),
      close: vi.fn(async (_id: string, _exit: number, _notes?: string) => undefined),
      // upsert must NOT be called by usePortfolio; leave it undefined to catch accidental calls
      upsert: undefined,
    },
  };
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('usePortfolio', () => {
  it('starts in loading state, then transitions to loaded with dashboard + history', async () => {
    const { result } = renderHook(() => usePortfolio());

    // Should immediately be loading
    expect(result.current.loading).toBe(true);
    expect(result.current.dashboard).toBeNull();
    expect(result.current.history).toEqual([]);

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.dashboard).not.toBeNull();
    expect(Array.isArray(result.current.history)).toBe(true);
    expect((window as any).dhando.portfolio.dashboard).toHaveBeenCalledTimes(1);
    expect((window as any).dhando.portfolio.history).toHaveBeenCalledTimes(1);
  });

  it('captures error when dashboard() rejects', async () => {
    (window as any).dhando.portfolio.dashboard.mockRejectedValueOnce(
      new Error('db connection failed'),
    );

    const { result } = renderHook(() => usePortfolio());

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.error).toBe('db connection failed');
    expect(result.current.dashboard).toBeNull();
  });

  it('captures error when history() rejects', async () => {
    (window as any).dhando.portfolio.history.mockRejectedValueOnce(
      new Error('history boom'),
    );

    const { result } = renderHook(() => usePortfolio());

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.error).toBe('history boom');
  });

  it('clears error on successful refresh after a prior error', async () => {
    (window as any).dhando.portfolio.dashboard.mockRejectedValueOnce(new Error('transient'));

    const { result } = renderHook(() => usePortfolio());
    await waitFor(() => expect(result.current.error).toBe('transient'));

    await act(async () => {
      await result.current.refresh();
    });

    expect(result.current.error).toBeNull();
    expect(result.current.loading).toBe(false);
  });

  it('refresh() refetches both dashboard and history', async () => {
    const { result } = renderHook(() => usePortfolio());
    await waitFor(() => expect(result.current.loading).toBe(false));

    const dashMock = (window as any).dhando.portfolio.dashboard;
    const histMock = (window as any).dhando.portfolio.history;
    expect(dashMock).toHaveBeenCalledTimes(1);
    expect(histMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.refresh();
    });

    expect(dashMock).toHaveBeenCalledTimes(2);
    expect(histMock).toHaveBeenCalledTimes(2);
  });

  it('exposes all required properties and methods', async () => {
    const { result } = renderHook(() => usePortfolio());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect('dashboard' in result.current).toBe(true);
    expect('history' in result.current).toBe(true);
    expect('loading' in result.current).toBe(true);
    expect('error' in result.current).toBe(true);
    expect(typeof result.current.refresh).toBe('function');
    expect(typeof result.current.createPosition).toBe('function');
    expect(typeof result.current.addLot).toBe('function');
    expect(typeof result.current.overridePrice).toBe('function');
    expect(typeof result.current.closePosition).toBe('function');
  });

  // -------------------------------------------------------------------------
  // createPosition — must call createWithLot, NOT upsert
  // -------------------------------------------------------------------------

  it('createPosition calls createWithLot (never upsert) and refreshes', async () => {
    const { result } = renderHook(() => usePortfolio());
    await waitFor(() => expect(result.current.loading).toBe(false));

    const dashMock = (window as any).dhando.portfolio.dashboard;
    const cwlMock = (window as any).dhando.portfolio.createWithLot;
    expect(dashMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.createPosition({ investmentId: 'inv-1', shares: 10, price: 50 });
    });

    expect(cwlMock).toHaveBeenCalledWith({ investmentId: 'inv-1', shares: 10, price: 50 });
    // upsert must never be called
    expect((window as any).dhando.portfolio.upsert).toBeUndefined();
    // dashboard refetched after mutation
    expect(dashMock).toHaveBeenCalledTimes(2);
  });

  // -------------------------------------------------------------------------
  // addLot — calls addLot and refreshes
  // -------------------------------------------------------------------------

  it('addLot calls portfolio.addLot and refreshes', async () => {
    const { result } = renderHook(() => usePortfolio());
    await waitFor(() => expect(result.current.loading).toBe(false));

    const dashMock = (window as any).dhando.portfolio.dashboard;
    const addLotMock = (window as any).dhando.portfolio.addLot;
    expect(dashMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.addLot({ positionId: 'pos-1', shares: 5, price: 55 });
    });

    expect(addLotMock).toHaveBeenCalledWith({ positionId: 'pos-1', shares: 5, price: 55 });
    expect(dashMock).toHaveBeenCalledTimes(2);
  });

  // -------------------------------------------------------------------------
  // overridePrice — calls overridePrice and refreshes
  // -------------------------------------------------------------------------

  it('overridePrice calls portfolio.overridePrice and refreshes', async () => {
    const { result } = renderHook(() => usePortfolio());
    await waitFor(() => expect(result.current.loading).toBe(false));

    const dashMock = (window as any).dhando.portfolio.dashboard;
    const ovMock = (window as any).dhando.portfolio.overridePrice;
    expect(dashMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.overridePrice('AAPL', 175.5);
    });

    expect(ovMock).toHaveBeenCalledWith('AAPL', 175.5);
    expect(dashMock).toHaveBeenCalledTimes(2);
  });

  // -------------------------------------------------------------------------
  // closePosition — calls close and refreshes
  // -------------------------------------------------------------------------

  it('closePosition calls portfolio.close and refreshes', async () => {
    const { result } = renderHook(() => usePortfolio());
    await waitFor(() => expect(result.current.loading).toBe(false));

    const dashMock = (window as any).dhando.portfolio.dashboard;
    const closeMock = (window as any).dhando.portfolio.close;
    expect(dashMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.closePosition('inv-1', 60, 'took profit');
    });

    expect(closeMock).toHaveBeenCalledWith('inv-1', 60, 'took profit');
    expect(dashMock).toHaveBeenCalledTimes(2);
  });

  it('closePosition works without optional notes', async () => {
    const { result } = renderHook(() => usePortfolio());
    await waitFor(() => expect(result.current.loading).toBe(false));

    const closeMock = (window as any).dhando.portfolio.close;

    await act(async () => {
      await result.current.closePosition('inv-2', 45);
    });

    expect(closeMock).toHaveBeenCalledWith('inv-2', 45, undefined);
  });

  // -------------------------------------------------------------------------
  // No event listener registration
  // -------------------------------------------------------------------------

  it('does not call any onChanged / addEventListener IPC listener', async () => {
    // If the hook were to call dhando.financials.onChanged or ipcRenderer.on,
    // they'd have to be on window.dhando — verify no "on*" method is called.
    const onAnything = vi.fn();
    const origDhando = (window as any).dhando;
    const proxied = new Proxy(origDhando, {
      get(target, prop) {
        const val = Reflect.get(target, prop) as unknown;
        if (typeof prop === 'string' && prop.startsWith('on')) {
          return (...args: unknown[]) => {
            onAnything(prop, ...args);
            return typeof val === 'function' ? (val as (...a: unknown[]) => unknown)(...args) : val;
          };
        }
        return val;
      },
    });
    (window as any).dhando = proxied;

    const { result } = renderHook(() => usePortfolio());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(onAnything).not.toHaveBeenCalled();

    // Restore
    (window as any).dhando = origDhando;
  });
});
