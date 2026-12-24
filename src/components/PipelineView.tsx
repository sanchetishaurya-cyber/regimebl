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
  const [activeFileId, setActiveFileId] = useState<string>(PYTHON_PIPELINE_FILES[0].id);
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
    a.download = activeFile.filename.split('/').pop()?.replace(/\s+/g, '_') || 'pipeline.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-8">
      {/* Reproducible Pipeline & Commands Explorer */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Reproducible Data, FinBERT &amp; Backtest Pipeline
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Actual zero-cost commands and architecture implemented in this repository (Yahoo Finance, U.S. Treasury, FOMC, SEC EDGAR, local ProsusAI/finbert, TypeScript quant core)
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
                  Copy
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

      {/* Implementation & Audit Ledger + Honest Limitations Disclosure */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Implementation &amp; Causality Audit Checklist
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Verified milestones implemented in this repository (reproducible offline via bun run ablation &amp; bun run sensitivity)
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-emerald-700 font-medium">
              {completedCount}/{BUILD_SCHEDULE.length} verified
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
                        {done ? 'Verified' : 'Pending'}
                      </span>
                    </div>
                    <div
                      className={`mt-1 text-sm font-semibold ${
                        done ? 'text-slate-900' : 'text-slate-700'
                      }`}
                    >
                      {item.title}
                    </div>
                    <p className="mt-1 text-xs text-slate-600 leading-relaxed">{item.deliverable}</p>
                    <p className="mt-1.5 text-xs text-blue-800">
                      Audit note: {item.econometricsTip}
                    </p>
                  </div>
                </label>
              );
            })}
          </div>
        </div>

        {/* Honest Methodological Limitations & Disclosures */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div className="pb-4 border-b border-slate-100">
            <h3 className="text-sm font-semibold text-slate-900">
              Honest Limitations &amp; Econometric Disclosures
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Educational research prototype — not investment advice; all data public
            </p>
          </div>

          <div className="space-y-4 text-xs leading-relaxed text-slate-600">
            <div>
              <h4 className="font-semibold text-slate-900">
                1. Point-in-Time EDGAR Lag &amp; 16:00 ET Acceptance Cutoff
              </h4>
              <p className="mt-1">
                10-Q/10-K reports arrive 30–60 days after quarter-end, and SEC filings accepted at or after 16:00 ET on a month-end trading day are deferred to the next rebalance. While eliminating look-ahead bias, public mega-cap filings are largely priced in before month-end.
              </p>
            </div>

            <div className="pt-3 border-t border-slate-100">
              <h4 className="font-semibold text-slate-900">
                2. Universe Survivorship Bias vs. Causal Priors
              </h4>
              <p className="mt-1">
                Prior weights and betas are now strictly causal (36m rolling inverse-vol &amp; rolling OLS), removing ex-post 2026 weight leakage. However, the 10-stock universe itself is fixed ex-post from today&apos;s liquid large-caps, inflating absolute CAGRs (especially Static MVO).
              </p>
            </div>

            <div className="pt-3 border-t border-slate-100">
              <h4 className="font-semibold text-slate-900">
                3. Same-Close Execution, Flat Costs &amp; HMM Saturation
              </h4>
              <p className="mt-1">
                Monthly rebalancing assumes execution at the same month-end close that produces HMM features, uses flat linear costs (12 bps/side = 24 bps round-trip) without market impact or taxes, and diagonal Gaussian HMM probabilities tend to saturate near 0%/100%.
              </p>
            </div>

            <div className="pt-3 border-t border-slate-100">
              <h4 className="font-semibold text-slate-900">
                4. Honest Null FinBERT Alpha &amp; Attribution
              </h4>
              <p className="mt-1">
                On this 83-month real sample, local ProsusAI/finbert (Apache 2.0, Araci 2019) did not outperform HMM Quant-Only net of costs (12.60% vs 12.91% CAGR, IR −0.75). Analyst revisions were dropped for lack of a free point-in-time source. Built with AI assistance (Google AI Studio/Gemini, Muse, Antigravity) under human direction.
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
