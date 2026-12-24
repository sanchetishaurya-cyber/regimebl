import React, { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { BUILD_SCHEDULE, PYTHON_PIPELINE_FILES } from '../data/pythonPipeline.ts';

interface PipelineViewProps {
  completedMilestones: Record<string, boolean>;
  onToggleMilestone: (id: string) => void;
}

export const PipelineView: React.FC<PipelineViewProps> = ({
  completedMilestones,
  onToggleMilestone,
}) => {
  const [activeFileId, setActiveFileId] = useState<string>(PYTHON_PIPELINE_FILES[1].id);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activeFile =
    PYTHON_PIPELINE_FILES.find((f) => f.id === activeFileId) ?? PYTHON_PIPELINE_FILES[0];

  const completedCount = BUILD_SCHEDULE.filter((m) => completedMilestones[m.id]).length;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.code);
      setCopiedId(activeFile.id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Clipboard fallback ignored gracefully
    }
  };

  const handleDownload = () => {
    const blob = new Blob([activeFile.code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeFile.filename.split('/').pop() || 'script.py';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-8">
      {/* Reproducible Python Starter Code Explorer */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Reproducible Python Repository Starter Pipeline
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Ready-to-run modules implementing yfinance + FRED + SEC EDGAR + hmmlearn + cvxpy for your local repo
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {copiedId === activeFile.id ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-700" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy File
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12">
          <div className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50/50 divide-y divide-slate-100">
            {PYTHON_PIPELINE_FILES.map((file) => {
              const selected = file.id === activeFile.id;
              return (
                <button
                  key={file.id}
                  type="button"
                  onClick={() => setActiveFileId(file.id)}
                  className={`w-full text-left px-4 py-3.5 transition-colors ${
                    selected
                      ? 'bg-white text-blue-800 font-semibold'
                      : 'text-slate-700 hover:bg-slate-100/80'
                  }`}
                >
                  <div className="font-mono text-xs truncate">{file.filename}</div>
                  <div className="text-[11px] font-normal text-slate-500 mt-0.5 truncate">
                    {file.milestone}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="lg:col-span-9 flex flex-col">
            <div className="px-5 py-3 border-b border-slate-100 text-xs text-slate-600 bg-white">
              {activeFile.summary}
            </div>
            <pre className="p-5 bg-slate-900 text-slate-100 font-mono text-xs leading-relaxed overflow-x-auto max-h-[460px]">
              <code>{activeFile.code}</code>
            </pre>
          </div>
        </div>
      </section>

      {/* 17-Day Build Schedule + Honest Limitations Disclosure */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                17-Day Build Schedule (Dec 25 – Jan 10)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Interactive checklist saved locally — focused on shipping the quant core and ablation before UI polish
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-600">
              {completedCount}/{BUILD_SCHEDULE.length} completed
            </span>
          </div>

          <div className="divide-y divide-slate-100">
            {BUILD_SCHEDULE.map((item) => {
              const done = Boolean(completedMilestones[item.id]);
              return (
                <label
                  key={item.id}
                  className="flex items-start gap-3.5 p-5 hover:bg-slate-50/70 transition-colors cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={done}
                    onChange={() => onToggleMilestone(item.id)}
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600 cursor-pointer shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                      <span className="font-mono font-medium text-slate-700">{item.dates}</span>
                      <span aria-hidden="true">·</span>
                      <span className={done ? 'text-emerald-700 font-medium' : 'text-slate-500'}>
                        {done ? 'Completed' : 'Planned'}
                      </span>
                    </div>
                    <div
                      className={`mt-1 text-sm font-semibold ${
                        done ? 'line-through text-slate-400' : 'text-slate-900'
                      }`}
                    >
                      {item.title}
                    </div>
                    <p className="mt-1 text-xs text-slate-600 leading-relaxed">{item.deliverable}</p>
                    <p className="mt-1.5 text-xs text-blue-800">
                      Econometrics rigor note: {item.econometricsTip}
                    </p>
                  </div>
                </label>
              );
            })}
          </div>
        </div>

        {/* Honest Methodological Limitations & Judge Rigor Defense */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div className="pb-4 border-b border-slate-100">
            <h3 className="text-sm font-semibold text-slate-900">
              Honest Limitations & Econometric Disclosures
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Include these exact disclosures in your README and presentation to maximize the 25% methodological rigor score
            </p>
          </div>

          <div className="space-y-4 text-xs leading-relaxed text-slate-600">
            <div>
              <h4 className="font-semibold text-slate-900">
                1. Point-in-Time Filing Lag (EDGAR Acceptance Date vs. Period-End)
              </h4>
              <p className="mt-1">
                10-Q and 10-K reports are filed 30–60 days after fiscal quarter-end. This architecture indexes every leadership document strictly by its SEC filing date so Q1 text never leaks into April portfolio weights, though it introduces genuine information lag.
              </p>
            </div>

            <div className="pt-3 border-t border-slate-100">
              <h4 className="font-semibold text-slate-900">
                2. Survivorship Bias in the 10-Stock Equity Universe
              </h4>
              <p className="mt-1">
                Selecting 10 highly liquid mega-cap US equities known in 2026 (such as NVDA, MSFT, COST) creates upward bias in absolute CAGR. Because all four ablation models run on the exact same universe, relative Sharpe, Max Drawdown, and Information Ratio vs. HMM Quant-Only remain valid comparative tests.
              </p>
            </div>

            <div className="pt-3 border-t border-slate-100">
              <h4 className="font-semibold text-slate-900">
                3. HMM Regime-Detection Lag During Sudden Exogenous Shocks
              </h4>
              <p className="mt-1">
                A monthly causal forward filter requires realized volatility and VIX elevation to enter the observation window before P(Stress) crosses the CVaR threshold. Sudden one-week crashes (such as March 2020) are partially absorbed before defensive rotation to TLT/GLD completes.
              </p>
            </div>

            <div className="pt-3 border-t border-slate-100">
              <h4 className="font-semibold text-slate-900">
                4. Scope Discipline for a 2nd-Year Econometrics Team
              </h4>
              <p className="mt-1">
                Cache every API pull (yfinance, FRED, EDGAR, FinBERT/LLM JSON) to local JSON/Parquet early. Build Macro FOMC + Leadership MD&A first, keep the Loughran-McDonald lexicon scorer as a deterministic fallback, and treat the Analyst stream as an ablation add-on.
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
