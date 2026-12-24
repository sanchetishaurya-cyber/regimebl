import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { RotateCcw } from 'lucide-react';
import type { BacktestOutput, ModelConfig } from '../quant/types.ts';
import { DEFAULT_MODEL_CONFIG } from '../quant/backtest.ts';

interface AblationViewProps {
  backtest: BacktestOutput;
  config: ModelConfig;
  onConfigChange: (next: ModelConfig) => void;
  onInspectDate: (date: string) => void;
}

const fmtPct = (v: number, digits = 1) => `${(v * 100).toFixed(digits)}%`;
const fmtNum = (v: number, digits = 2) => v.toFixed(digits);

export const AblationView: React.FC<AblationViewProps> = ({
  backtest,
  config,
  onConfigChange,
  onInspectDate,
}) => {
  const [chartTab, setChartTab] = useState<'wealth' | 'drawdown' | 'defensive'>('wealth');

  const hybridMetric = useMemo(
    () => backtest.metrics.find((m) => m.id === 'full_hybrid')!,
    [backtest.metrics]
  );
  const quantMetric = useMemo(
    () => backtest.metrics.find((m) => m.id === 'hmm_quant')!,
    [backtest.metrics]
  );
  const spyMetric = useMemo(
    () => backtest.metrics.find((m) => m.id === 'spy')!,
    [backtest.metrics]
  );

  const stressMonths = useMemo(
    () => backtest.series.filter((p) => p.regime === 'High-Vol Stress').length,
    [backtest.series]
  );

  return (
    <div className="space-y-8">
      {/* Top 4 KPI Summary Strip — Single-elevation clean divider layout, zero nested cards */}
      <section className="bg-white border border-slate-200 rounded-lg">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Full Hybrid Sharpe (Net)</div>
            <div className="mt-1.5 flex items-baseline gap-2.5">
              <span className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
                {fmtNum(hybridMetric.sharpe)}
              </span>
              <span
                className={`text-xs font-mono tabular-nums ${
                  hybridMetric.sharpe - spyMetric.sharpe >= 0 ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {hybridMetric.sharpe - spyMetric.sharpe >= 0 ? '+' : ''}
                {fmtNum(hybridMetric.sharpe - spyMetric.sharpe)} vs SPY
              </span>
            </div>
            <div className="mt-1 text-xs text-slate-500">
              CAGR {fmtPct(hybridMetric.cagr)} · Vol {fmtPct(hybridMetric.annualizedVol)}
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Information Ratio vs. Quant-Only</div>
            <div className="mt-1.5 flex items-baseline gap-2.5">
              <span
                className={`text-2xl font-semibold font-mono tabular-nums ${
                  (hybridMetric.informationRatioVsQuant ?? 0) >= 0 ? 'text-blue-700' : 'text-amber-700'
                }`}
              >
                {hybridMetric.informationRatioVsQuant !== null
                  ? `${hybridMetric.informationRatioVsQuant >= 0 ? '+' : ''}${fmtNum(hybridMetric.informationRatioVsQuant)}`
                  : '—'}
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                FinBERT BL active increment
              </span>
            </div>
            <div className="mt-1 text-xs text-slate-500">
              HMM Quant Sharpe {fmtNum(quantMetric.sharpe)} · {config.transactionCostBps} bps/side
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Max Drawdown Protection</div>
            <div className="mt-1.5 flex items-baseline gap-2.5">
              <span className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
                {fmtPct(hybridMetric.maxDrawdown)}
              </span>
              <span
                className={`text-xs font-mono tabular-nums ${
                  hybridMetric.maxDrawdown >= spyMetric.maxDrawdown ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                vs {fmtPct(spyMetric.maxDrawdown)} SPY
              </span>
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Calmar {fmtNum(hybridMetric.calmar)} · {stressMonths} stress months detected
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Annualized Turnover & Cost Drag</div>
            <div className="mt-1.5 flex items-baseline gap-2.5">
              <span className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
                {fmtPct(hybridMetric.annualizedTurnover, 0)}
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                -{fmtPct(hybridMetric.totalCostDrag, 2)} cum. drag
              </span>
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Drifted weights · {(config.rebalanceDeadband * 100).toFixed(0)}% no-trade band
            </div>
          </div>
        </div>
      </section>

      {/* Honest Empirical Finding & Methodological Rigor Callout */}
      <section className="bg-slate-900 text-slate-100 border border-slate-800 rounded-lg px-5 py-4 text-xs leading-relaxed">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="font-semibold text-white">
              Honest Empirical Finding — Point-in-Time Rigor Over Hindsight Curves
            </div>
            <p className="text-slate-300">
              Under strictly causal expanding-window HMM, causal 36m inverse-vol prior weights &amp; betas, drifted-weight turnover ({config.transactionCostBps} bps/side), and 16:00 ET SEC EDGAR acceptance cutoffs, real FinBERT FOMC + MD&amp;A views do <strong className="text-white">not</strong> outperform HMM Quant-Only net of costs (IR{' '}
              <span className="font-mono text-amber-300">
                {hybridMetric.informationRatioVsQuant !== null
                  ? `${hybridMetric.informationRatioVsQuant >= 0 ? '+' : ''}${fmtNum(hybridMetric.informationRatioVsQuant)}`
                  : '—'}
              </span>
              ). Disagreement-driven Ω shrinkage keeps active drag small while HMM CVaR switching cuts volatility ({fmtPct(hybridMetric.annualizedVol)} vs {fmtPct(spyMetric.annualizedVol)} SPY) and drawdown ({fmtPct(hybridMetric.maxDrawdown)} vs {fmtPct(spyMetric.maxDrawdown)} SPY).
            </p>
          </div>
          <div className="shrink-0 font-mono text-[11px] text-slate-300 bg-slate-800/80 border border-slate-700 rounded-md px-3 py-2">
            <div>Zero paid APIs · Local ProsusAI/finbert</div>
            <div className="text-slate-400">Educational research only · Not financial advice</div>
          </div>
        </div>
      </section>

      {/* Main Focal Anchor: 4-Way Walk-Forward Performance Chart + Live Parameter Sidebar */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-8 bg-white border border-slate-200 rounded-lg p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-100">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Walk-Forward Ablation Backtest (2020–2026)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Expanding-window HMM · Causal rolling priors · 16:00 ET filing cutoff · Net of {config.transactionCostBps} bps/side ({config.transactionCostBps * 2} bps round-trip)
              </p>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0 self-start">
              <button
                type="button"
                onClick={() => setChartTab('wealth')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  chartTab === 'wealth'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Growth of $100
              </button>
              <button
                type="button"
                onClick={() => setChartTab('drawdown')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  chartTab === 'drawdown'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Drawdowns
              </button>
              <button
                type="button"
                onClick={() => setChartTab('defensive')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  chartTab === 'defensive'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Defensive Rotation
              </button>
            </div>
          </div>

          {/* Series legend strip */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 py-3 text-xs text-slate-600">
            {chartTab === 'wealth' && (
              <>
                <span className="flex items-center gap-2 font-medium text-slate-900">
                  <span className="w-3 h-0.5 bg-blue-700 inline-block" /> Full Hybrid (HMM + Qual BL)
                </span>
                <span className="flex items-center gap-2">
                  <span className="w-3 h-0.5 bg-emerald-700 inline-block" /> HMM Quant-Only
                </span>
                <span className="flex items-center gap-2">
                  <span className="w-3 h-0.5 bg-amber-600 inline-block" /> Static MVO
                </span>
                <span className="flex items-center gap-2">
                  <span className="w-3 h-0.5 bg-slate-400 inline-block" /> SPY Benchmark
                </span>
              </>
            )}
            {chartTab === 'drawdown' && (
              <>
                <span className="flex items-center gap-2 font-medium text-slate-900">
                  <span className="w-3 h-0.5 bg-blue-700 inline-block" /> Full Hybrid Drawdown (%)
                </span>
                <span className="flex items-center gap-2">
                  <span className="w-3 h-0.5 bg-emerald-700 inline-block" /> HMM Quant-Only (%)
                </span>
                <span className="flex items-center gap-2">
                  <span className="w-3 h-0.5 bg-red-600 inline-block" /> SPY Drawdown (%)
                </span>
              </>
            )}
            {chartTab === 'defensive' && (
              <>
                <span className="flex items-center gap-2 font-medium text-slate-900">
                  <span className="w-3 h-0.5 bg-blue-700 inline-block" /> Hybrid TLT + GLD Weight (%)
                </span>
                <span className="flex items-center gap-2">
                  <span className="w-3 h-0.5 bg-red-600 inline-block" /> HMM P(High-Vol Stress) (%)
                </span>
              </>
            )}
          </div>

          <div className="h-[340px] w-full mt-1">
            <ResponsiveContainer width="100%" height="100%">
              {chartTab === 'wealth' ? (
                <LineChart
                  data={backtest.series}
                  margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
                  onClick={(state) => {
                    if (state && typeof state.activeLabel === 'string') {
                      onInspectDate(state.activeLabel);
                    }
                  }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono' }}
                    tickLine={false}
                    axisLine={{ stroke: '#cbd5e1' }}
                    minTickGap={36}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono' }}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v) => `$${v}`}
                    width={52}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#ffffff',
                      borderColor: '#cbd5e1',
                      borderRadius: '6px',
                      fontSize: '12px',
                      fontFamily: 'IBM Plex Mono',
                    }}
                    formatter={(val: unknown, name: unknown) => [
                      `$${Number(val).toFixed(1)}`,
                      String(name),
                    ]}
                  />
                  <Line
                    type="monotone"
                    dataKey="spyWealth"
                    name="SPY Benchmark"
                    stroke="#94a3b8"
                    strokeWidth={1.6}
                    strokeDasharray="4 3"
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="staticMvoWealth"
                    name="Static MVO"
                    stroke="#d97706"
                    strokeWidth={1.7}
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="hmmQuantWealth"
                    name="HMM Quant-Only"
                    stroke="#15803d"
                    strokeWidth={2}
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="fullHybridWealth"
                    name="Full Hybrid (BL)"
                    stroke="#1d4ed8"
                    strokeWidth={2.5}
                    dot={false}
                  />
                </LineChart>
              ) : chartTab === 'drawdown' ? (
                <AreaChart data={backtest.series} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono' }}
                    tickLine={false}
                    axisLine={{ stroke: '#cbd5e1' }}
                    minTickGap={36}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono' }}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v) => `${v}%`}
                    width={48}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#ffffff',
                      borderColor: '#cbd5e1',
                      borderRadius: '6px',
                      fontSize: '12px',
                      fontFamily: 'IBM Plex Mono',
                    }}
                    formatter={(val: unknown, name: unknown) => [
                      `${Number(val).toFixed(1)}%`,
                      String(name),
                    ]}
                  />
                  <Area
                    type="monotone"
                    dataKey="spyDrawdown"
                    name="SPY Drawdown"
                    stroke="#dc2626"
                    fill="#fee2e2"
                    fillOpacity={0.55}
                    strokeWidth={1.5}
                  />
                  <Area
                    type="monotone"
                    dataKey="hmmQuantDrawdown"
                    name="HMM Quant-Only"
                    stroke="#15803d"
                    fill="#dcfce7"
                    fillOpacity={0.35}
                    strokeWidth={1.8}
                  />
                  <Area
                    type="monotone"
                    dataKey="fullHybridDrawdown"
                    name="Full Hybrid (BL)"
                    stroke="#1d4ed8"
                    fill="#dbeafe"
                    fillOpacity={0.45}
                    strokeWidth={2.2}
                  />
                </AreaChart>
              ) : (
                <AreaChart data={backtest.series} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono' }}
                    tickLine={false}
                    axisLine={{ stroke: '#cbd5e1' }}
                    minTickGap={36}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono' }}
                    tickLine={false}
                    axisLine={false}
                    domain={[0, 100]}
                    tickFormatter={(v) => `${v}%`}
                    width={48}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#ffffff',
                      borderColor: '#cbd5e1',
                      borderRadius: '6px',
                      fontSize: '12px',
                      fontFamily: 'IBM Plex Mono',
                    }}
                    formatter={(val: unknown, name: unknown) => [
                      `${Number(val).toFixed(1)}%`,
                      String(name),
                    ]}
                  />
                  <Area
                    type="monotone"
                    dataKey="pStress"
                    name="P(High-Vol Stress)"
                    stroke="#dc2626"
                    fill="#fee2e2"
                    fillOpacity={0.55}
                    strokeWidth={1.6}
                  />
                  <Area
                    type="monotone"
                    dataKey="hybridDefensiveWeight"
                    name="TLT + GLD Weight"
                    stroke="#1d4ed8"
                    fill="#dbeafe"
                    fillOpacity={0.5}
                    strokeWidth={2.2}
                  />
                </AreaChart>
              )}
            </ResponsiveContainer>
          </div>
        </div>

        {/* Live Backtest Hyperparameter Controls */}
        <div className="xl:col-span-4 bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div className="flex items-center justify-between pb-4 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Ablation Controls</h3>
              <p className="text-xs text-slate-500 mt-0.5">Recomputes full {backtest.series.length}-month walk-forward</p>
            </div>
            <button
              type="button"
              onClick={() => onConfigChange(DEFAULT_MODEL_CONFIG)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 px-2.5 py-1.5 rounded-md border border-slate-200 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </button>
          </div>

          <div className="space-y-4">
            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <label htmlFor="tx-cost" className="font-medium text-slate-700">
                  Transaction Costs (bps)
                </label>
                <span className="font-mono tabular-nums text-slate-900">
                  {config.transactionCostBps} bps
                </span>
              </div>
              <input
                id="tx-cost"
                type="range"
                min={0}
                max={30}
                step={1}
                value={config.transactionCostBps}
                onChange={(e) =>
                  onConfigChange({ ...config, transactionCostBps: Number(e.target.value) })
                }
                className="w-full accent-blue-700 cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <label htmlFor="omega-scale" className="font-medium text-slate-700">
                  Disagreement → Ω Shrinkage (λ)
                </label>
                <span className="font-mono tabular-nums text-slate-900">
                  {config.disagreementScaleLambda.toFixed(1)}×
                </span>
              </div>
              <input
                id="omega-scale"
                type="range"
                min={0.5}
                max={10}
                step={0.5}
                value={config.disagreementScaleLambda}
                onChange={(e) =>
                  onConfigChange({ ...config, disagreementScaleLambda: Number(e.target.value) })
                }
                className="w-full accent-blue-700 cursor-pointer"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Higher λ inflates Ω more aggressively when qualitative streams conflict.
              </p>
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <label htmlFor="stress-floor" className="font-medium text-slate-700">
                  Stress Defensive Floor (TLT + GLD)
                </label>
                <span className="font-mono tabular-nums text-slate-900">
                  {Math.round(config.stressDefensiveFloor * 100)}%
                </span>
              </div>
              <input
                id="stress-floor"
                type="range"
                min={0}
                max={0.65}
                step={0.05}
                value={config.stressDefensiveFloor}
                onChange={(e) =>
                  onConfigChange({ ...config, stressDefensiveFloor: Number(e.target.value) })
                }
                className="w-full accent-blue-700 cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <label htmlFor="deadband" className="font-medium text-slate-700">
                  No-Trade Band (L1 Deadband)
                </label>
                <span className="font-mono tabular-nums text-slate-900">
                  {(config.rebalanceDeadband * 100).toFixed(0)}%
                </span>
              </div>
              <input
                id="deadband"
                type="range"
                min={0}
                max={0.08}
                step={0.01}
                value={config.rebalanceDeadband}
                onChange={(e) =>
                  onConfigChange({ ...config, rebalanceDeadband: Number(e.target.value) })
                }
                className="w-full accent-blue-700 cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <label htmlFor="bl-tau" className="font-medium text-slate-700">
                  Black-Litterman Prior Scaling (τ)
                </label>
                <span className="font-mono tabular-nums text-slate-900">
                  {config.tau.toFixed(2)}
                </span>
              </div>
              <input
                id="bl-tau"
                type="range"
                min={0.01}
                max={0.2}
                step={0.01}
                value={config.tau}
                onChange={(e) => onConfigChange({ ...config, tau: Number(e.target.value) })}
                className="w-full accent-blue-700 cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <label htmlFor="view-alpha" className="font-medium text-slate-700">
                  View Alpha Scale (Max Annual Tilt)
                </label>
                <span className="font-mono tabular-nums text-slate-900">
                  ±{(config.viewAlphaScale * 100).toFixed(1)}%
                </span>
              </div>
              <input
                id="view-alpha"
                type="range"
                min={0.01}
                max={0.05}
                step={0.005}
                value={config.viewAlphaScale}
                onChange={(e) =>
                  onConfigChange({ ...config, viewAlphaScale: Number(e.target.value) })
                }
                className="w-full accent-blue-700 cursor-pointer"
              />
            </div>

            <div className="pt-3 border-t border-slate-100">
              <div className="text-xs font-medium text-slate-700 mb-2.5">
                Active Qualitative Streams (Ablation Switches)
              </div>
              <div className="space-y-2">
                {(
                  [
                    ['enableMacroStream', 'Macroeconomic (FOMC Statements)'],
                    ['enableLeadershipStream', 'Leadership (SEC EDGAR 10-K/10-Q MD&A)'],
                    ['enableAnalystStream', 'Analysts (dropped: no free point-in-time source)'],
                  ] as const
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex items-center justify-between text-xs text-slate-700 cursor-pointer py-1"
                  >
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={config[key]}
                      onChange={(e) =>
                        onConfigChange({ ...config, [key]: e.target.checked })
                      }
                      className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600 cursor-pointer"
                    />
                  </label>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Full 4-Way Rigor Evaluation Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              4-Way Model Ablation Matrix (2020-01 to 2026-11, real data)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              13-asset universe · Causal 36m inverse-vol prior · Drifted-weight turnover · {config.transactionCostBps} bps/side ({config.transactionCostBps * 2} bps round-trip) · {(config.rebalanceDeadband * 100).toFixed(0)}% deadband
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            n = {backtest.series.length} monthly periods
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-medium text-slate-500">
                <th className="py-3 pl-6 pr-4">Model Variant</th>
                <th className="py-3 px-3 text-right">CAGR</th>
                <th className="py-3 px-3 text-right">Ann. Vol</th>
                <th className="py-3 px-3 text-right">Sharpe</th>
                <th className="py-3 px-3 text-right">Sortino</th>
                <th className="py-3 px-3 text-right">Max DD</th>
                <th className="py-3 px-3 text-right">Calmar</th>
                <th className="py-3 px-3 text-right">Turnover/yr</th>
                <th className="py-3 px-3 text-right">Net Return</th>
                <th className="py-3 pl-3 pr-6 text-right">IR vs. Quant</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {backtest.metrics.map((m) => {
                const isHybrid = m.id === 'full_hybrid';
                return (
                  <tr
                    key={m.id}
                    className={`transition-colors hover:bg-slate-50/80 ${
                      isHybrid ? 'bg-blue-50/40 font-medium' : ''
                    }`}
                  >
                    <td className="py-3.5 pl-6 pr-4">
                      <div className={isHybrid ? 'text-blue-900 font-semibold' : 'text-slate-900 font-medium'}>
                        {m.name}
                      </div>
                      <div className="text-[11px] text-slate-500 font-normal mt-0.5">
                        {m.description}
                      </div>
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-900">
                      {fmtPct(m.cagr)}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-700">
                      {fmtPct(m.annualizedVol)}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {fmtNum(m.sharpe)}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-700">
                      {fmtNum(m.sortino)}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-red-700">
                      {fmtPct(m.maxDrawdown)}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-700">
                      {fmtNum(m.calmar)}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-600">
                      {fmtPct(m.annualizedTurnover, 0)}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-900">
                      {fmtPct(m.netTotalReturn, 1)}
                    </td>
                    <td className="py-3.5 pl-3 pr-6 text-right font-mono tabular-nums">
                      {m.informationRatioVsQuant !== null ? (
                        <span
                          className={
                            m.informationRatioVsQuant >= 0
                              ? 'text-blue-700 font-semibold'
                              : 'text-red-700 font-semibold'
                          }
                        >
                          {m.informationRatioVsQuant >= 0 ? '+' : ''}
                          {fmtNum(m.informationRatioVsQuant)}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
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
