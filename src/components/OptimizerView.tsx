import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { TICKERS, UNIVERSE } from '../quant/dataset.ts';
import { portfolioRiskStats, solveMeanVarianceWithTurnover, solveStressCVaR } from '../quant/optimizer.ts';
import type {
  BacktestOutput,
  ModelConfig,
  MonthlyMarketPoint,
} from '../quant/types.ts';

interface OptimizerViewProps {
  backtest: BacktestOutput;
  marketData: MonthlyMarketPoint[];
  config: ModelConfig;
  selectedDate: string;
  onSelectDate: (date: string) => void;
}

export const OptimizerView: React.FC<OptimizerViewProps> = ({
  backtest,
  marketData,
  config,
  selectedDate,
  onSelectDate,
}) => {
  const [simulateStress, setSimulateStress] = useState(false);

  const snapshot = useMemo(() => {
    return (
      backtest.snapshots.find((s) => s.date === selectedDate) ??
      backtest.latestSnapshot
    );
  }, [backtest.snapshots, backtest.latestSnapshot, selectedDate]);

  const causalScenarios = useMemo(() => {
    const idx = marketData.findIndex((pt) => pt.date === snapshot.date);
    const slice = idx > 0 ? marketData.slice(0, idx) : marketData;
    return slice.map((pt) => TICKERS.map((tk) => pt.returns[tk]));
  }, [marketData, snapshot.date]);

  const activeSolution = useMemo(() => {
    if (!simulateStress) {
      return {
        weightsHybrid: snapshot.weightsHybrid,
        weightsQuant: snapshot.weightsQuantOnly,
        objective: snapshot.objectiveUsed,
        expectedReturn: snapshot.portfolioExpectedReturn,
        expectedVol: snapshot.portfolioExpectedVol,
        cvar95: snapshot.portfolioCVaR95,
      };
    }

    const wHybridStress = solveStressCVaR(
      snapshot.posteriorReturns,
      snapshot.posteriorCov,
      causalScenarios,
      snapshot.weightsHybrid,
      config
    );
    const wQuantStress = solveStressCVaR(
      snapshot.priorReturns,
      snapshot.priorCov,
      causalScenarios,
      snapshot.weightsQuantOnly,
      config
    );
    const stats = portfolioRiskStats(
      wHybridStress,
      snapshot.posteriorReturns,
      snapshot.posteriorCov,
      causalScenarios
    );
    return {
      weightsHybrid: wHybridStress,
      weightsQuant: wQuantStress,
      objective: 'Min 95% CVaR (Simulated Stress Override)' as const,
      expectedReturn: stats.expectedReturn,
      expectedVol: stats.expectedVol,
      cvar95: stats.cvar95,
    };
  }, [snapshot, simulateStress, causalScenarios, config]);

  const returnShiftData = useMemo(() => {
    return UNIVERSE.map((asset, i) => ({
      ticker: asset.ticker,
      prior: Number((snapshot.priorReturns[i] * 100).toFixed(2)),
      posterior: Number((snapshot.posteriorReturns[i] * 100).toFixed(2)),
      shift: Number(((snapshot.posteriorReturns[i] - snapshot.priorReturns[i]) * 100).toFixed(2)),
    }));
  }, [snapshot]);

  const allocationData = useMemo(() => {
    return UNIVERSE.map((asset, i) => ({
      ticker: asset.ticker,
      role: asset.role,
      hybrid: Number((activeSolution.weightsHybrid[i] * 100).toFixed(1)),
      quantOnly: Number((activeSolution.weightsQuant[i] * 100).toFixed(1)),
      staticMvo: Number((snapshot.weightsStaticMVO[i] * 100).toFixed(1)),
    }));
  }, [activeSolution, snapshot]);

  const defensiveWeight = useMemo(() => {
    const tltIdx = TICKERS.indexOf('TLT');
    const gldIdx = TICKERS.indexOf('GLD');
    return (activeSolution.weightsHybrid[tltIdx] + activeSolution.weightsHybrid[gldIdx]) * 100;
  }, [activeSolution]);

  const equityWeight = useMemo(() => {
    return UNIVERSE.reduce(
      (sum, a, i) => (a.role === 'equity' ? sum + activeSolution.weightsHybrid[i] * 100 : sum),
      0
    );
  }, [activeSolution]);

  const isStressObjective = activeSolution.objective.includes('CVaR');

  // Also calculate pure MVO comparison for quick contrast (using strictly causal scenarios)
  const mvoAltCVaR = useMemo(() => {
    const wMvo = solveMeanVarianceWithTurnover(
      snapshot.posteriorReturns,
      snapshot.posteriorCov,
      snapshot.weightsHybrid,
      config
    );
    return portfolioRiskStats(wMvo, snapshot.posteriorReturns, snapshot.posteriorCov, causalScenarios).cvar95;
  }, [snapshot, causalScenarios, config]);

  return (
    <div className="space-y-8">
      {/* Header & Objective Mode Controls */}
      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-100">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Layer 3: Regime-Conditional Black-Litterman & CVaR Optimizer
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Computes posterior (μ_BL, Σ_BL) and switches between Mean-Variance (Bull/Transitional) and 95% CVaR Minimization (Stress).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <select
              aria-label="Select rebalance date"
              value={selectedDate}
              onChange={(e) => onSelectDate(e.target.value)}
              className="text-xs font-mono tabular-nums bg-slate-50 border border-slate-300 rounded-md px-3 py-1.5 text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              {backtest.snapshots.map((s) => (
                <option key={s.date} value={s.date}>
                  {s.date} ({s.regime})
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setSimulateStress(false)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  !simulateStress
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Filtered Regime
              </button>
              <button
                type="button"
                onClick={() => setSimulateStress(true)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  simulateStress
                    ? 'bg-red-700 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Simulate Stress CVaR
              </button>
            </div>
          </div>
        </div>

        {/* Active Portfolio Summary Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 pt-5">
          <div>
            <div className="text-xs text-slate-500">Active Solver Objective</div>
            <div
              className={`mt-1 text-sm font-semibold ${
                isStressObjective ? 'text-red-700' : 'text-blue-700'
              }`}
            >
              {activeSolution.objective}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {isStressObjective
                ? `Equity cap ${(config.stressMaxEquityWeight * 100).toFixed(0)}% · TLT+GLD ≥ ${(config.stressDefensiveFloor * 100).toFixed(0)}%`
                : `Equity cap ${(config.maxEquityWeight * 100).toFixed(0)}% · L1 penalty ${config.turnoverPenalty.toFixed(2)} · ${(config.rebalanceDeadband * 100).toFixed(0)}% deadband`}
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500">Posterior Expected Return / Vol</div>
            <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900">
              {(activeSolution.expectedReturn * 100).toFixed(2)}% / {(activeSolution.expectedVol * 100).toFixed(1)}%
            </div>
            <div className="mt-0.5 text-xs font-mono tabular-nums text-slate-500">
              Ex-ante Sharpe {((activeSolution.expectedReturn - 0.025) / Math.max(activeSolution.expectedVol, 0.01)).toFixed(2)}
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500">Monthly 95% CVaR (Tail Loss)</div>
            <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900">
              {(activeSolution.cvar95 * 100).toFixed(2)}%
            </div>
            <div className="mt-0.5 text-xs font-mono tabular-nums text-slate-500">
              vs {(mvoAltCVaR * 100).toFixed(2)}% unconstrained MVO
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500">Asset Class Allocation Split</div>
            <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900">
              {defensiveWeight.toFixed(1)}% Defensive
            </div>
            <div className="mt-0.5 text-xs font-mono tabular-nums text-slate-500">
              {equityWeight.toFixed(1)}% Single Equities · {(100 - defensiveWeight - equityWeight).toFixed(1)}% SPY
            </div>
          </div>
        </div>
      </section>

      {/* Two Charts: Prior vs Posterior Return Shift & Optimal Weight Allocation */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-6">
          <div className="pb-4 border-b border-slate-100">
            <h3 className="text-sm font-semibold text-slate-900">
              Black-Litterman Return Attribution: Prior Πₖ vs. Posterior μ_BL
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Annualized expected excess returns (%) showing exact qualitative view pull after Ω shrinkage
            </p>
          </div>

          <div className="flex items-center gap-5 py-3 text-xs text-slate-600">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-slate-300 inline-block" /> Equilibrium Prior Πₖ
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-blue-700 inline-block" /> BL Posterior μ_BL
            </span>
          </div>

          <div className="h-[290px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={returnShiftData} margin={{ top: 8, right: 8, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="ticker"
                  tick={{ fontSize: 11, fill: '#334155', fontFamily: 'IBM Plex Mono' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono' }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => `${v}%`}
                  width={42}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    borderColor: '#cbd5e1',
                    borderRadius: '6px',
                    fontSize: '12px',
                    fontFamily: 'IBM Plex Mono',
                  }}
                  formatter={(val: unknown, name: unknown) => [`${Number(val).toFixed(2)}%`, String(name)]}
                />
                <ReferenceLine y={0} stroke="#94a3b8" />
                <Bar dataKey="prior" name="Prior Πₖ" fill="#cbd5e1" radius={[2, 2, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="posterior" name="Posterior μ_BL" fill="#1d4ed8" radius={[2, 2, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-6">
          <div className="pb-4 border-b border-slate-100">
            <h3 className="text-sm font-semibold text-slate-900">
              Optimal Portfolio Weights: Hybrid BL vs. HMM Quant-Only
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Active tilts driven by high-conviction qualitative views & stress-regime TLT/GLD rotation
            </p>
          </div>

          <div className="flex items-center gap-5 py-3 text-xs text-slate-600">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" /> HMM Quant-Only (%)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-blue-700 inline-block" /> Full Hybrid BL (%)
            </span>
          </div>

          <div className="h-[290px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={allocationData} margin={{ top: 8, right: 8, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="ticker"
                  tick={{ fontSize: 11, fill: '#334155', fontFamily: 'IBM Plex Mono' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono' }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => `${v}%`}
                  width={42}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    borderColor: '#cbd5e1',
                    borderRadius: '6px',
                    fontSize: '12px',
                    fontFamily: 'IBM Plex Mono',
                  }}
                  formatter={(val: unknown, name: unknown) => [`${Number(val).toFixed(1)}%`, String(name)]}
                />
                <Bar dataKey="quantOnly" name="HMM Quant-Only" fill="#16a34a" radius={[2, 2, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="hybrid" name="Full Hybrid BL" fill="#1d4ed8" radius={[2, 2, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Complete 13-Asset Allocation Ledger */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              13-Asset Hybrid Universe Allocation Ledger
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Side-by-side decomposition from market prior Πₖ through Black-Litterman posterior μ_BL to final constrained weights
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-medium text-slate-500">
                <th className="py-3 pl-6 pr-4">Asset</th>
                <th className="py-3 px-3">Sector / Role</th>
                <th className="py-3 px-3 text-right">Prior Πₖ</th>
                <th className="py-3 px-3 text-right">Posterior μ_BL</th>
                <th className="py-3 px-3 text-right">BL Shift (Δμ)</th>
                <th className="py-3 px-3 text-right">Quant Weight</th>
                <th className="py-3 px-3 text-right">Hybrid Weight</th>
                <th className="py-3 pl-3 pr-6 text-right">Active Tilt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs font-mono tabular-nums">
              {UNIVERSE.map((asset, i) => {
                const prior = snapshot.priorReturns[i] * 100;
                const post = snapshot.posteriorReturns[i] * 100;
                const dMu = post - prior;
                const wQ = activeSolution.weightsQuant[i] * 100;
                const wH = activeSolution.weightsHybrid[i] * 100;
                const dW = wH - wQ;

                return (
                  <tr key={asset.ticker} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 pl-6 pr-4">
                      <span className="font-semibold text-slate-900">{asset.ticker}</span>
                      <span className="ml-2 font-sans text-slate-500">{asset.name}</span>
                    </td>
                    <td className="py-3 px-3 font-sans text-slate-600">
                      {asset.sector} · {asset.role === 'defensive' ? 'Defensive' : asset.role === 'benchmark' ? 'Benchmark' : 'Equity'}
                    </td>
                    <td className="py-3 px-3 text-right text-slate-600">{prior.toFixed(2)}%</td>
                    <td className="py-3 px-3 text-right font-semibold text-slate-900">
                      {post.toFixed(2)}%
                    </td>
                    <td
                      className={`py-3 px-3 text-right ${
                        Math.abs(dMu) < 0.05
                          ? 'text-slate-400'
                          : dMu > 0
                            ? 'text-emerald-700'
                            : 'text-red-700'
                      }`}
                    >
                      {dMu >= 0 ? '+' : ''}
                      {dMu.toFixed(2)}%
                    </td>
                    <td className="py-3 px-3 text-right text-slate-700">{wQ.toFixed(1)}%</td>
                    <td className="py-3 px-3 text-right font-semibold text-blue-800">
                      {wH.toFixed(1)}%
                    </td>
                    <td
                      className={`py-3 pl-3 pr-6 text-right ${
                        Math.abs(dW) < 0.1
                          ? 'text-slate-400'
                          : dW > 0
                            ? 'text-emerald-700'
                            : 'text-red-700'
                      }`}
                    >
                      {dW >= 0 ? '+' : ''}
                      {dW.toFixed(1)}%
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
