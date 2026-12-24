import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Download,
  FileText,
  Layers,
  Menu,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { AblationView } from './components/AblationView.tsx';
import { OptimizerView } from './components/OptimizerView.tsx';
import { PipelineView } from './components/PipelineView.tsx';
import { QualitativeEngineView } from './components/QualitativeEngineView.tsx';
import { RegimeEngineView } from './components/RegimeEngineView.tsx';
import { BUILD_SCHEDULE } from './data/pythonPipeline.ts';
import { DEFAULT_MODEL_CONFIG, runWalkForwardAblation } from './quant/backtest.ts';
import { loadRealMarketDataset, INITIAL_QUALITATIVE_CORPUS } from './quant/dataset.ts';
import type { ModelConfig, QualitativeDocument } from './quant/types.ts';

type WorkspaceSection = 'ablation' | 'hmm' | 'qualitative' | 'optimizer' | 'pipeline';

const NAV_ITEMS: Array<{
  id: WorkspaceSection;
  label: string;
  breadcrumb: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'ablation', label: 'Walk-Forward Ablation', breadcrumb: 'Walk-Forward Ablation', icon: BarChart3 },
  { id: 'hmm', label: 'Layer 1 · HMM Regimes', breadcrumb: 'Layer 1 / HMM Regime Engine', icon: Activity },
  { id: 'qualitative', label: 'Layer 2 · Qual NLP & Ω', breadcrumb: 'Layer 2 / Qualitative View Engine', icon: FileText },
  { id: 'optimizer', label: 'Layer 3 · BL Optimizer', breadcrumb: 'Layer 3 / BL & CVaR Optimizer', icon: SlidersHorizontal },
  { id: 'pipeline', label: 'Python Pipeline & Plan', breadcrumb: 'Python Pipeline & 17-Day Plan', icon: Layers },
];

// v3: default corpus is now the Local FinBERT-scored FOMC/EDGAR corpus with fixed MD&A extraction;
// older v1/v2 caches must not override it.
const DOCS_STORAGE_KEY = 'regimebl_custom_docs_v3';
const SCHEDULE_STORAGE_KEY = 'regimebl_schedule_v1';

export default function App() {
  const [activeSection, setActiveSection] = useState<WorkspaceSection>('ablation');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [config, setConfig] = useState<ModelConfig>(DEFAULT_MODEL_CONFIG);

  const [documents, setDocuments] = useState<QualitativeDocument[]>(() => {
    try {
      const saved = localStorage.getItem(DOCS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // Fallback to default curated corpus
    }
    return INITIAL_QUALITATIVE_CORPUS;
  });

  const [completedMilestones, setCompletedMilestones] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem(SCHEDULE_STORAGE_KEY);
      if (saved) return JSON.parse(saved);
    } catch {
      // Ignore storage error
    }
    const init: Record<string, boolean> = {};
    for (const m of BUILD_SCHEDULE) {
      if (m.defaultDone) init[m.id] = true;
    }
    return init;
  });

  useEffect(() => {
    try {
      localStorage.setItem(DOCS_STORAGE_KEY, JSON.stringify(documents));
    } catch {
      // Ignore storage quota errors
    }
  }, [documents]);

  useEffect(() => {
    try {
      localStorage.setItem(SCHEDULE_STORAGE_KEY, JSON.stringify(completedMilestones));
    } catch {
      // Ignore storage quota errors
    }
  }, [completedMilestones]);

  // REAL monthly market data 2018-01..2026-11 (see data/summary.json)
  const marketData = useMemo(() => loadRealMarketDataset(), []);

  // Re-run full strict walk-forward 4-way ablation whenever parameters or corpus change
  const backtest = useMemo(
    () => runWalkForwardAblation(marketData, documents, config),
    [marketData, documents, config]
  );

  const [selectedDate, setSelectedDate] = useState<string>('2026-11');

  const handleAddDocument = (doc: QualitativeDocument) => {
    setDocuments((prev) => [doc, ...prev]);
  };

  const handleRemoveDocument = (id: string) => {
    setDocuments((prev) => prev.filter((d) => d.id !== id));
  };

  const handleToggleMilestone = (id: string) => {
    setCompletedMilestones((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleInspectDate = (date: string) => {
    setSelectedDate(date);
    setActiveSection('hmm');
  };

  const handleExportCsv = () => {
    const headers = [
      'date',
      'regime',
      'p_bull_pct',
      'p_trans_pct',
      'p_stress_pct',
      'vix',
      'yield_spread_10y2y',
      'spy_wealth',
      'equal_weight_wealth',
      'static_mvo_wealth',
      'hmm_quant_wealth',
      'full_hybrid_wealth',
      'hybrid_defensive_weight_pct',
    ];
    const rows = backtest.series.map((p) =>
      [
        p.date,
        `"${p.regime}"`,
        p.pBull,
        p.pTrans,
        p.pStress,
        p.vix,
        p.yieldSpread,
        p.spyWealth,
        p.equalWeightWealth,
        p.staticMvoWealth,
        p.hmmQuantWealth,
        p.fullHybridWealth,
        p.hybridDefensiveWeight,
      ].join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `regimebl_ablation_backtest_${config.transactionCostBps}bps.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeNav = NAV_ITEMS.find((item) => item.id === activeSection) ?? NAV_ITEMS[0];

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop Left Sidebar (248px) */}
      <aside className="hidden lg:flex lg:flex-col w-[248px] shrink-0 bg-white border-r border-slate-200 sticky top-0 h-screen">
        <div className="h-14 px-5 flex items-center border-b border-slate-200">
          <span className="text-base font-bold tracking-tight text-slate-900 font-display whitespace-nowrap">
            RegimeBL
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Workspace navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = item.id === activeSection;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveSection(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-blue-50 text-blue-800'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-blue-700' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Quiet model metadata footer — zero pills, zero fake telemetry */}
        <div className="p-4 border-t border-slate-200 text-[11px] text-slate-500 space-y-1.5">
          <div className="font-medium text-slate-700">Hybrid Asset Universe</div>
          <div>10 US Equities · SPY · TLT · GLD</div>
          <div className="font-mono tabular-nums text-slate-600 pt-1">
            Current: {backtest.latestSnapshot.regime}
          </div>
          <div className="font-mono tabular-nums text-slate-500">
            {documents.length} point-in-time filings
          </div>
        </div>
      </aside>

      {/* Mobile Drawer Navigation */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-64 max-w-[80vw] bg-white h-full flex flex-col border-r border-slate-200">
            <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200">
              <span className="text-base font-bold tracking-tight text-slate-900 font-display">
                RegimeBL
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close menu"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = item.id === activeSection;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveSection(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-xs font-medium rounded-md transition-colors ${
                      isActive
                        ? 'bg-blue-50 text-blue-800'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-blue-700' : 'text-slate-400'}`} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Strict Top Bar Contract: Breadcrumb Left — Clean Single-Line Nav/Spacer — 1 Primary Action Right */}
        <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-8 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden p-1.5 -ml-1.5 text-slate-600 hover:text-slate-900 rounded-md"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 truncate">
              <span className="font-semibold text-slate-900 lg:hidden">RegimeBL</span>
              <span className="lg:hidden" aria-hidden="true">/</span>
              <span className="font-medium text-slate-900 truncate">{activeNav.breadcrumb}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </div>
        </header>

        {/* Main Scroll Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1360px] w-full mx-auto">
          {activeSection === 'ablation' && (
            <AblationView
              backtest={backtest}
              config={config}
              onConfigChange={setConfig}
              onInspectDate={handleInspectDate}
            />
          )}

          {activeSection === 'hmm' && (
            <RegimeEngineView
              backtest={backtest}
              marketData={marketData}
              selectedDate={selectedDate}
              onSelectDate={setSelectedDate}
            />
          )}

          {activeSection === 'qualitative' && (
            <QualitativeEngineView
              documents={documents}
              latestSnapshot={backtest.latestSnapshot}
              onAddDocument={handleAddDocument}
              onRemoveDocument={handleRemoveDocument}
            />
          )}

          {activeSection === 'optimizer' && (
            <OptimizerView
              backtest={backtest}
              marketData={marketData}
              config={config}
              selectedDate={selectedDate}
              onSelectDate={setSelectedDate}
            />
          )}

          {activeSection === 'pipeline' && (
            <PipelineView
              completedMilestones={completedMilestones}
              onToggleMilestone={handleToggleMilestone}
            />
          )}
        </main>
      </div>
    </div>
  );
}
