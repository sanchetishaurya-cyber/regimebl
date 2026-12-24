import React, { useMemo } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { TICKERS, UNIVERSE } from '../quant/dataset.ts';
import type { BacktestOutput, MonthlyMarketPoint } from '../quant/types.ts';

interface RegimeEngineViewProps {
  backtest: BacktestOutput;
  marketData: MonthlyMarketPoint[];
  selectedDate: string;
  onSelectDate: (date: string) => void;
}

const REGIME_LABELS = ['Low-Vol Bull', 'Transitional', 'High-Vol Stress'] as const;

export const RegimeEngineView: React.FC<RegimeEngineViewProps> = ({
  backtest,
  marketData,
  selectedDate,
  onSelectDate,
}) => {
  const selectedSnapshotIdx = useMemo(() => {
    return backtest.snapshots.findIndex((s) => s.date === selectedDate);
  }, [backtest.snapshots, selectedDate]);

  const selectedSnapshot = useMemo(() => {
    return selectedSnapshotIdx >= 0
      ? backtest.snapshots[selectedSnapshotIdx]
      : backtest.latestSnapshot;
  }, [backtest.snapshots, backtest.latestSnapshot, selectedSnapshotIdx]);

  // regimeHistory[i] holds the causal HMM state at infoEndIdx (month t-1) used to form snapshots[i] (holding month t)
  const selectedRegimeState = useMemo(() => {
    if (selectedSnapshotIdx >= 0 && selectedSnapshotIdx < backtest.regimeHistory.length) {
      return backtest.regimeHistory[selectedSnapshotIdx];
    }
    return backtest.regimeHistory[backtest.regimeHistory.length - 1];
  }, [backtest.regimeHistory, selectedSnapshotIdx]);

  const selectedMarketPoint = useMemo(() => {
    return (
      marketData.find((m) => m.date === selectedRegimeState.date) ??
      marketData[marketData.length - 1]
    );
  }, [marketData, selectedRegimeState.date]);

  // Extract correlation sub-matrix (top 6 representative assets for crisp inspection)
  const sampleTickers = ['SPY', 'NVDA', 'MSFT', 'XOM', 'TLT', 'GLD'];
  const corrMatrix = useMemo(() => {
    const cov = selectedSnapshot.priorCov;
    return sampleTickers.map((t1) => {
      const i = TICKERS.indexOf(t1);
      return sampleTickers.map((t2) => {
        const j = TICKERS.indexOf(t2);
        const denom = Math.sqrt(Math.max(cov[i][i] * cov[j][j], 1e-8));
        return cov[i][j] / denom;
      });
    });
  }, [selectedSnapshot.priorCov]);

  const regimeColorText =
    selectedRegimeState.dominantRegime === 'Low-Vol Bull'
      ? 'text-emerald-700'
      : selectedRegimeState.dominantRegime === 'High-Vol Stress'
        ? 'text-red-700'
        : 'text-amber-700';

  return (
    <div className="space-y-8">
      {/* Date Scrubber + Causal Inspection Header */}
      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-100">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Layer 1: Causal 3-State Gaussian HMM Regime Engine
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Trained strictly on expanding window [2018-01 → {selectedRegimeState.date}] · Forward-filtered state probabilities P(Sₜ = k | x₁:ₜ)
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <label htmlFor="hmm-date-select" className="text-xs font-medium text-slate-600 whitespace-nowrap">
              Inspect Rebalance Date
            </label>
            <select
              id="hmm-date-select"
              value={selectedDate}
              onChange={(e) => onSelectDate(e.target.value)}
              className="text-xs font-mono tabular-nums bg-slate-50 border border-slate-300 rounded-md px-3 py-1.5 text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              {backtest.series.map((pt) => (
                <option key={pt.date} value={pt.date}>
                  {pt.date} — {pt.regime}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Selected Date State Probabilities Strip */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6 pt-5">
          <div>
            <div className="text-xs text-slate-500">Filtered Dominant Regime</div>
            <div className={`mt-1 text-lg font-semibold ${regimeColorText}`}>
              {selectedRegimeState.dominantRegime}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {selectedMarketPoint.macroRegimeNote}
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500">Posterior State Vector γₜ</div>
            <div className="mt-1.5 space-y-1.5 font-mono tabular-nums text-xs">
              <div className="flex justify-between">
                <span className="text-emerald-700">Low-Vol Bull</span>
                <span className="font-semibold text-slate-900">
                  {(selectedRegimeState.probabilities[0] * 100).toFixed(1)}%
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-amber-700">Transitional</span>
                <span className="font-semibold text-slate-900">
                  {(selectedRegimeState.probabilities[1] * 100).toFixed(1)}%
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-red-700">High-Vol Stress</span>
                <span className="font-semibold text-slate-900">
                  {(selectedRegimeState.probabilities[2] * 100).toFixed(1)}%
                </span>
              </div>
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500">Observable Macro Inputs (xₜ)</div>
            <div className="mt-1.5 space-y-1.5 font-mono tabular-nums text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600">21d Realized Vol</span>
                <span className="text-slate-900">{selectedMarketPoint.realizedVol21d.toFixed(1)}%</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">CBOE VIX Index</span>
                <span className="text-slate-900">{selectedMarketPoint.vix.toFixed(1)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">FRED 10Y–2Y Spread</span>
                <span className={selectedMarketPoint.yieldSpread10Y2Y < 0 ? 'text-red-700 font-medium' : 'text-slate-900'}>
                  {selectedMarketPoint.yieldSpread10Y2Y >= 0 ? '+' : ''}
                  {selectedMarketPoint.yieldSpread10Y2Y.toFixed(2)}%
                </span>
              </div>
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500">Expanding Window Diagnostics</div>
            <div className="mt-1.5 space-y-1.5 font-mono tabular-nums text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600">3M SPY Momentum</span>
                <span className={selectedMarketPoint.spyMomentum3m >= 0 ? 'text-emerald-700' : 'text-red-700'}>
                  {selectedMarketPoint.spyMomentum3m >= 0 ? '+' : ''}
                  {selectedMarketPoint.spyMomentum3m.toFixed(1)}%
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">HMM Log-Likelihood</span>
                <span className="text-slate-900">{selectedRegimeState.logLikelihood.toFixed(1)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Covariance Estimator</span>
                <span className="text-slate-900">Shrinkage Σₖ</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Stacked Regime Probability Timeline + Macro Observable Chart */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-6">
          <div className="flex items-center justify-between pb-4 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Filtered Regime Probability Timeline (2020–2026)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Click any month on the chart to inspect its causal Σₖ and prior Πₖ
              </p>
            </div>
          </div>

          <div className="flex items-center gap-5 py-3 text-xs text-slate-600">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" /> Low-Vol Bull
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block" /> Transitional
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-red-600 inline-block" /> High-Vol Stress
            </span>
          </div>

          <div className="h-[270px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={backtest.series}
                stackOffset="expand"
                margin={{ top: 8, right: 8, left: 0, bottom: 4 }}
                onClick={(state) => {
                  if (state && typeof state.activeLabel === 'string') {
                    onSelectDate(state.activeLabel);
                  }
                }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono' }}
                  tickLine={false}
                  minTickGap={36}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono' }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => `${Math.round(v * 100)}%`}
                  width={44}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    borderColor: '#cbd5e1',
                    borderRadius: '6px',
                    fontSize: '12px',
                    fontFamily: 'IBM Plex Mono',
                  }}
                  formatter={(v: unknown, name: unknown) => [`${Number(v).toFixed(1)}%`, String(name)]}
                />
                <ReferenceLine x={selectedDate} stroke="#0f172a" strokeWidth={1.5} strokeDasharray="3 3" />
                <Area
                  type="monotone"
                  dataKey="pBull"
                  name="Low-Vol Bull"
                  stackId="1"
                  stroke="#15803d"
                  fill="#16a34a"
                  fillOpacity={0.68}
                  isAnimationActive={false}
                />
                <Area
                  type="monotone"
                  dataKey="pTrans"
                  name="Transitional"
                  stackId="1"
                  stroke="#d97706"
                  fill="#f59e0b"
                  fillOpacity={0.62}
                  isAnimationActive={false}
                />
                <Area
                  type="monotone"
                  dataKey="pStress"
                  name="High-Vol Stress"
                  stackId="1"
                  stroke="#dc2626"
                  fill="#ef4444"
                  fillOpacity={0.72}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-6">
          <div className="flex items-center justify-between pb-4 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Macro & Volatility Inputs (VIX & FRED T10Y2Y)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Observable series fed into Gaussian emission densities at each walk-forward step
              </p>
            </div>
          </div>

          <div className="flex items-center gap-5 py-3 text-xs text-slate-600">
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-slate-900 inline-block" /> VIX Level (left)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-blue-700 inline-block" /> 10Y–2Y Spread % (right)
            </span>
          </div>

          <div className="h-[270px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={backtest.series} margin={{ top: 8, right: 8, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono' }}
                  tickLine={false}
                  minTickGap={36}
                />
                <YAxis
                  yAxisId="left"
                  tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono' }}
                  tickLine={false}
                  axisLine={false}
                  width={36}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  tick={{ fontSize: 11, fill: '#1d4ed8', fontFamily: 'IBM Plex Mono' }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => `${v}%`}
                  width={44}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    borderColor: '#cbd5e1',
                    borderRadius: '6px',
                    fontSize: '12px',
                    fontFamily: 'IBM Plex Mono',
                  }}
                />
                <ReferenceLine yAxisId="right" y={0} stroke="#94a3b8" strokeDasharray="3 3" />
                <Line
                  yAxisId="left"
                  type="monotone"
                  dataKey="vix"
                  name="VIX"
                  stroke="#0f172a"
                  strokeWidth={1.8}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="yieldSpread"
                  name="10Y–2Y Spread (%)"
                  stroke="#1d4ed8"
                  strokeWidth={1.8}
                  dot={false}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Learned Transition Matrix A, Emission Centroids, and Regime-Conditional Correlation Matrix */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-6 space-y-6">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Learned Markov Transition Matrix A ({selectedRegimeState.date})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Row-stochastic monthly transition probabilities P(Sₜ = j | Sₜ₋₁ = i)
            </p>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 text-left font-medium">From \ To</th>
                    <th className="py-2 text-right font-medium">Bull</th>
                    <th className="py-2 text-right font-medium">Trans.</th>
                    <th className="py-2 text-right font-medium">Stress</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {selectedRegimeState.transitionMatrix.map((row, i) => (
                    <tr key={REGIME_LABELS[i]}>
                      <td className="py-2.5 font-sans font-medium text-slate-800">
                        {REGIME_LABELS[i]}
                      </td>
                      {row.map((prob, j) => (
                        <td
                          key={j}
                          className={`py-2.5 text-right ${
                            i === j ? 'font-semibold text-slate-900' : 'text-slate-600'
                          }`}
                        >
                          {(prob * 100).toFixed(1)}%
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100">
            <h3 className="text-sm font-semibold text-slate-900">
              State Emission Centroids (μₖ)
            </h3>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 text-left font-medium">Regime</th>
                    <th className="py-2 text-right font-medium">Vol %</th>
                    <th className="py-2 text-right font-medium">VIX</th>
                    <th className="py-2 text-right font-medium">3M Mom</th>
                    <th className="py-2 text-right font-medium">10Y–2Y</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {selectedRegimeState.means.map((m, i) => (
                    <tr key={REGIME_LABELS[i]}>
                      <td className="py-2 font-sans font-medium text-slate-800">
                        {REGIME_LABELS[i]}
                      </td>
                      <td className="py-2 text-right text-slate-800">{m[0].toFixed(1)}%</td>
                      <td className="py-2 text-right text-slate-800">{m[1].toFixed(1)}</td>
                      <td className={`py-2 text-right ${m[2] >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                        {m[2] >= 0 ? '+' : ''}
                        {m[2].toFixed(1)}%
                      </td>
                      <td className="py-2 text-right text-slate-700">
                        {m[3] >= 0 ? '+' : ''}
                        {m[3].toFixed(2)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Regime-Conditional Correlation & Equilibrium Prior Table */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-6 space-y-6">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Regime-Conditional Correlation Snapshot (from Σₖ)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Key asset cross-correlations conditioned on {selectedRegimeState.dominantRegime} probabilities
            </p>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-xs border-collapse font-mono tabular-nums">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 text-left font-sans font-medium">Asset</th>
                    {sampleTickers.map((tk) => (
                      <th key={tk} className="py-2 text-right font-medium">
                        {tk}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sampleTickers.map((tk, i) => (
                    <tr key={tk}>
                      <td className="py-2.5 font-semibold text-slate-900">{tk}</td>
                      {corrMatrix[i].map((val, j) => {
                        const bg =
                          i === j
                            ? 'bg-slate-100 text-slate-900 font-semibold'
                            : val > 0.45
                              ? 'bg-blue-50 text-blue-900'
                              : val < -0.1
                                ? 'bg-emerald-50 text-emerald-900'
                                : 'text-slate-600';
                        return (
                          <td key={j} className={`py-2.5 px-2 text-right ${bg}`}>
                            {val.toFixed(2)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100">
            <h3 className="text-sm font-semibold text-slate-900">
              Implied Equilibrium Prior Returns (Πₖ = δ Σₖ w_prior · Causal 36m Inv-Vol)
            </h3>
            <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-2.5 text-xs font-mono tabular-nums">
              {UNIVERSE.map((asset, idx) => (
                <div key={asset.ticker} className="flex items-center justify-between py-1 border-b border-slate-100">
                  <span className="font-semibold text-slate-800">{asset.ticker}</span>
                  <span className="text-slate-700">
                    {(selectedSnapshot.priorReturns[idx] * 100).toFixed(2)}%
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
