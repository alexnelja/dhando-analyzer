import { Command } from 'commander';
import {
  createDatabase,
  getInvestmentById,
  upsertPosition,
  listActivePositions,
  getPosition,
  getLatestScore,
  generateRebalanceSignals,
  buildPortfolioDashboard,
  closePositionWithPostMortem,
} from '@dhando/core';
import type { RebalanceInput, FactorStatus } from '@dhando/core';
import { getDbPath } from './init.js';

/** ASCII badge for a traffic-light status ('unknown' = missing input data). */
function tlBadge(status: FactorStatus): string {
  switch (status) {
    case 'green':   return '[GREEN]';
    case 'amber':   return '[AMBER]';
    case 'red':     return '[RED]  ';
    case 'unknown': return '[ ?  ] ';
  }
}

/** Format a 0–1 ratio as a percentage string, e.g. 0.123 → "12.3%". */
function pct(fraction: number): string {
  return `${(fraction * 100).toFixed(1)}%`;
}

/** Traffic-light factors whose raw value is a 0–1 ratio, shown as %. */
const RATIO_FACTORS = new Set(['Margin of Safety', 'Kelly Drift']);

/**
 * Register all `dhando portfolio` sub-commands on the given Commander program.
 *
 * Sub-commands:
 *   - add         Upsert a portfolio position
 *   - list        List active positions with return %
 *   - dashboard   Traffic-light view of all active positions
 *   - rebalance   Kelly rebalancing signals
 *   - close       Close a position and optionally generate a post-mortem
 *
 * @param program - The root Commander Command instance.
 */
export function registerPortfolioCommands(program: Command): void {
  const port = program.command('portfolio').description('Manage portfolio positions');

  // ── add ──────────────────────────────────────────────────────────────────────
  port.command('add <id>')
    .description('Add or update a portfolio position for an investment')
    .requiredOption('--cost <price>', 'Average cost basis per share', parseFloat)
    .requiredOption('--shares <n>', 'Number of shares', parseFloat)
    .action((id: string, opts: { cost: number; shares: number }) => {
      const db = createDatabase(getDbPath());
      try {
        const inv = getInvestmentById(db, id);
        if (!inv) {
          console.error(`Investment not found: ${id}`);
          process.exitCode = 1;
          return;
        }
        const posId = upsertPosition(db, {
          investmentId: id,
          costBasis: opts.cost,
          shares: opts.shares,
        });
        console.log(`Position upserted for "${inv.name}" (id: ${posId})`);
        console.log(`  Cost basis: ${opts.cost}  Shares: ${opts.shares}`);
      } finally {
        db.close();
      }
    });

  // ── list ─────────────────────────────────────────────────────────────────────
  port.command('list')
    .description('List active positions with return %')
    .action(() => {
      const db = createDatabase(getDbPath());
      try {
        const positions = listActivePositions(db);
        if (positions.length === 0) {
          console.log('No active positions.');
          return;
        }

        const rows = positions.map((p) => {
          const inv = getInvestmentById(db, p.investmentId);
          const ivRow = getLatestScore(db, p.investmentId, 'altman_z');
          // Approximate current price from intrinsic value or fall back to cost.
          const currentPrice = inv?.intrinsic_value ?? p.costBasis;
          const returnPct = ((currentPrice - p.costBasis) / p.costBasis) * 100;
          return {
            name: inv?.name ?? p.investmentId,
            ticker: inv?.ticker ?? '-',
            cost: p.costBasis.toFixed(2),
            shares: p.shares,
            currentPrice: currentPrice.toFixed(2),
            returnPct: returnPct.toFixed(1) + '%',
            enteredAt: p.enteredAt.slice(0, 10),
            _stale: ivRow == null,
          };
        });

        console.table(rows.map(({ _stale, ...r }) => r));
        if (rows.some((r) => r._stale)) {
          console.log('  (!) Some positions lack score data — run `dhando screen <id>` first.');
        }
      } finally {
        db.close();
      }
    });

  // ── dashboard ─────────────────────────────────────────────────────────────────
  port.command('dashboard')
    .description('Traffic-light dashboard for all active positions')
    .action(() => {
      const db = createDatabase(getDbPath());
      try {
        const dash = buildPortfolioDashboard(db);
        if (dash.holdings.length === 0) {
          console.log('No active positions.');
          return;
        }

        console.log('\nPortfolio Traffic-Light Dashboard');
        console.log('═'.repeat(55));
        const totalCost = dash.holdings.reduce((sum, h) => sum + h.shares * h.costBasis, 0);
        const totalReturn = totalCost > 0 ? (dash.summary.totalValue - totalCost) / totalCost : 0;
        console.log(
          `  Total value: ${dash.summary.totalValue.toFixed(2)}` +
          ` | Return: ${pct(totalReturn)}` +
          ` | Weighted composite: ${dash.summary.weightedCompositeScore.toFixed(1)}` +
          ` | Risk: ${dash.summary.overallRisk}`,
        );
        if (dash.calibration) {
          console.log(
            `  Brier: ${dash.calibration.meanBrierScore.toFixed(4)}` +
            ` | Skill: ${pct(dash.calibration.skillScore)}` +
            ` | ${dash.summary.isWellCalibrated ? 'well calibrated' : 'needs calibration'}`,
          );
        }

        for (const h of dash.holdings) {
          const staleTag = h.priceStale ? ` [stale: ${h.priceSource}]` : '';
          console.log(`\n  ${tlBadge(h.overall)} ${h.name} (${h.ticker ?? 'n/a'})${staleTag}`);
          console.log(
            `  Composite: ${h.compositeScore?.toFixed(1) ?? 'n/a'}` +
            ` | Return: ${pct(h.metrics.returnPct)}` +
            ` | Weight: ${pct(h.metrics.currentWeight)}` +
            ` | Price: ${h.currentPrice.toFixed(2)}`,
          );
          for (const f of h.factors) {
            const value = f.status === 'unknown'
              ? 'no data'
              : RATIO_FACTORS.has(f.name) ? pct(f.value) : f.value.toFixed(2);
            console.log(`    ${tlBadge(f.status)} ${f.name.padEnd(20)} ${value}`);
          }
        }

        if (dash.alerts.length > 0) {
          console.log('\n  Margin-of-Safety Alerts');
          for (const a of dash.alerts) {
            console.log(`    ${tlBadge(a.status)} ${a.name.padEnd(30)} MoS: ${pct(a.currentMoS)} — ${a.message}`);
          }
        }

        const actionable = dash.rebalanceSignals.filter((s) => s.action !== 'none');
        if (actionable.length > 0) {
          console.log('\n  Rebalance Signals');
          for (const s of actionable) {
            console.log(
              `    ${s.action.toUpperCase().padEnd(5)} ${s.name.padEnd(30)} ` +
              `current: ${pct(s.currentWeight)}  optimal: ${pct(s.optimalWeight)}  [${s.urgency}]`,
            );
          }
        }
        console.log('');
      } finally {
        db.close();
      }
    });

  // ── rebalance ─────────────────────────────────────────────────────────────────
  port.command('rebalance')
    .description('Generate Kelly rebalancing signals for all active positions')
    .action(() => {
      const db = createDatabase(getDbPath());
      try {
        const positions = listActivePositions(db);
        if (positions.length === 0) {
          console.log('No active positions.');
          return;
        }

        // Compute total portfolio value (using cost basis as proxy for current value).
        const totalValue = positions.reduce((sum, p) => sum + p.costBasis * p.shares, 0);

        const rebalanceInputs: RebalanceInput[] = positions.map((p) => {
          const inv = getInvestmentById(db, p.investmentId);
          const kellyRow = getLatestScore(db, p.investmentId, 'composite');
          // Approximate Kelly optimal as composite / 200 (max half-Kelly ~50%).
          const kellyOptimal = Math.min((kellyRow?.value ?? 50) / 200, 0.25);
          const currentWeight = totalValue > 0 ? (p.costBasis * p.shares) / totalValue : 0;

          return {
            investmentId: p.investmentId,
            name: inv?.name ?? p.investmentId,
            currentWeight,
            kellyOptimal,
          };
        });

        const signals = generateRebalanceSignals(rebalanceInputs);

        console.log('\nKelly Rebalancing Signals');
        console.log('═'.repeat(55));
        for (const s of signals) {
          const urgencyTag = s.urgency === 'high' ? ' [!!]' : s.urgency === 'medium' ? ' [!]' : '';
          console.log(
            `  ${s.action.toUpperCase().padEnd(5)} ${s.name.padEnd(30)} ` +
            `current: ${pct(s.currentWeight)}  ` +
            `optimal: ${pct(s.optimalWeight)}` +
            urgencyTag,
          );
          if (s.urgency !== 'low') {
            console.log(`         ${s.message}`);
          }
        }
        console.log('');
      } finally {
        db.close();
      }
    });

  // ── close ─────────────────────────────────────────────────────────────────────
  port.command('close <id>')
    .description('Close a position and generate a post-mortem')
    .requiredOption('--price <exitPrice>', 'Exit price per share', parseFloat)
    .option('--notes <text>', 'Free-text note appended to the decision journal lessons')
    .action((id: string, opts: { price: number; notes?: string }) => {
      const db = createDatabase(getDbPath());
      try {
        const inv = getInvestmentById(db, id);
        if (!inv) {
          console.error(`Investment not found: ${id}`);
          process.exitCode = 1;
          return;
        }

        if (!getPosition(db, id)) {
          console.error(`No active position found for investment: ${id}`);
          process.exitCode = 1;
          return;
        }

        // Outside any try/catch: real errors from the core assembler surface naturally.
        const entry = closePositionWithPostMortem(db, {
          investmentId: id,
          exitPrice: opts.price,
          notes: opts.notes,
        });

        console.log(`Position closed for "${entry.name}" at price ${opts.price}`);

        const pm = entry.postMortem;
        console.log('\nPost-Mortem:');
        console.log(`  Return       : ${pct(pm.returnPct)}`);
        console.log(`  Held         : ${pm.holdingPeriodDays} days`);
        console.log(`  Quadrant     : ${pm.quadrant}`);
        console.log(`  Brier Score  : ${pm.brierContribution.toFixed(4)}`);
        console.log(`  Thesis Review: ${pm.thesisReview}`);
        console.log(`  Moat Change  : ${pm.moatChange}`);
        console.log(`  Lessons      : ${pm.lessons}`);
        if (entry.notes) {
          console.log(`  Notes        : ${entry.notes}`);
        }
      } finally {
        db.close();
      }
    });
}
