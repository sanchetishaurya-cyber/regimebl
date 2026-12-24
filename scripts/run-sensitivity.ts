/**
 * Reproducible anti-overfitting sensitivity sweep for RegimeBL.
 * Reports the FULL parameter grid (turnoverPenalty, rebalanceDeadband,
 * viewAlphaScale, tau) rather than cherry-picking a single configuration.
 *
 * Run: bun run sensitivity
 */
import { DEFAULT_MODEL_CONFIG, runWalkForwardAblation } from '../src/quant/backtest.ts';
import { INITIAL_QUALITATIVE_CORPUS, loadRealMarketDataset } from '../src/quant/dataset.ts';
import type { ModelConfig } from '../src/quant/types.ts';

const data = loadRealMarketDataset();
const pct = (x: number) => `${(x * 100).toFixed(2)}%`;

function printHeader(title: string) {
  console.log(`\n### ${title}`);
  console.log('| Setting | Quant CAGR | Quant Sharpe | Quant MaxDD | Quant TO | Hybrid CAGR | Hybrid Sharpe | Hybrid MaxDD | Hybrid TO | IR vs Quant |');
  console.log('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
}

function runRow(label: string, overrides: Partial<ModelConfig>) {
  const cfg: ModelConfig = { ...DEFAULT_MODEL_CONFIG, ...overrides };
  const out = runWalkForwardAblation(data, INITIAL_QUALITATIVE_CORPUS, cfg);
  const q = out.metrics.find((m) => m.id === 'hmm_quant')!;
  const h = out.metrics.find((m) => m.id === 'full_hybrid')!;
  console.log(
    `| ${label} | ${pct(q.cagr)} | ${q.sharpe.toFixed(2)} | ${pct(q.maxDrawdown)} | ${q.annualizedTurnover.toFixed(2)}x | ` +
    `${pct(h.cagr)} | ${h.sharpe.toFixed(2)} | ${pct(h.maxDrawdown)} | ${h.annualizedTurnover.toFixed(2)}x | ${(h.informationRatioVsQuant ?? 0).toFixed(2)} |`
  );
}

console.log('RegimeBL Full Sensitivity Sweep (83 months 2020-01..2026-11, Local ProsusAI/finbert, 12 bps/side)');
console.log('NOTE: Reported in full to guard against parameter cherry-picking; DEFAULT_MODEL_CONFIG uses principled round values (tp=0.35, deadband=3%, alpha=3.0%, tau=0.05).');

printHeader('1. Turnover Penalty Sweep (deadband=0%, alpha=3.0%)');
for (const tp of [0.18, 0.35, 0.50, 0.75, 1.00]) {
  runRow(`turnoverPenalty=${tp.toFixed(2)}`, { turnoverPenalty: tp, rebalanceDeadband: 0.00, viewAlphaScale: 0.030 });
}

printHeader('2. No-Trade Deadband Sweep (turnoverPenalty=0.35, alpha=3.0%)');
for (const db of [0.00, 0.02, 0.03, 0.05, 0.08]) {
  runRow(`deadband=${(db * 100).toFixed(0)}%`, { turnoverPenalty: 0.35, rebalanceDeadband: db, viewAlphaScale: 0.030 });
}

printHeader('3. View Alpha Scale Sweep (turnoverPenalty=0.35, deadband=3%, tau=0.05)');
for (const alpha of [0.015, 0.025, 0.030, 0.048]) {
  runRow(`viewAlphaScale=+/-${(alpha * 100).toFixed(1)}%`, { turnoverPenalty: 0.35, rebalanceDeadband: 0.03, viewAlphaScale: alpha, tau: 0.05 });
}

printHeader('4. Black-Litterman Tau Sweep (turnoverPenalty=0.35, deadband=3%, alpha=3.0%)');
for (const tau of [0.025, 0.05, 0.10]) {
  runRow(`tau=${tau.toFixed(3)}`, { turnoverPenalty: 0.35, rebalanceDeadband: 0.03, viewAlphaScale: 0.030, tau });
}
