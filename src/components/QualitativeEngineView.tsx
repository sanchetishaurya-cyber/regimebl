import React, { useMemo, useState } from 'react';
import { Loader2, Plus, Sparkles, Trash2 } from 'lucide-react';
import { SAMPLE_EXTRACTION_PRESETS, TICKERS } from '../quant/dataset.ts';
import { scoreTextWithLexicon } from '../quant/qualitative.ts';
import type {
  BlackLittermanSnapshot,
  QualitativeDocument,
  QualitativeStream,
} from '../quant/types.ts';

interface QualitativeEngineViewProps {
  documents: QualitativeDocument[];
  latestSnapshot: BlackLittermanSnapshot;
  onAddDocument: (doc: QualitativeDocument) => void;
  onRemoveDocument: (id: string) => void;
}

export const QualitativeEngineView: React.FC<QualitativeEngineViewProps> = ({
  documents,
  latestSnapshot,
  onAddDocument,
  onRemoveDocument,
}) => {
  const [streamFilter, setStreamFilter] = useState<'All' | QualitativeStream>('All');
  const [searchQuery, setSearchQuery] = useState('');

  // Live Extractor Form State
  const [stream, setStream] = useState<QualitativeStream>('Leadership');
  const [ticker, setTicker] = useState<string>('AAPL');
  const [source, setSource] = useState<string>('SEC 10-Q MD&A');
  const [periodEndDate, setPeriodEndDate] = useState<string>('2026-09-30');
  const [filingDate, setFilingDate] = useState<string>('2026-11-04');
  const [excerptText, setExcerptText] = useState<string>(SAMPLE_EXTRACTION_PRESETS[1].text);
  const [isExtracting, setIsExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [lastRationale, setLastRationale] = useState<string | null>(null);

  const filteredDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...documents]
      .sort((a, b) => b.filingDate.localeCompare(a.filingDate))
      .filter((d) => (streamFilter === 'All' ? true : d.stream === streamFilter))
      .filter((d) =>
        q
          ? d.ticker.toLowerCase().includes(q) ||
            d.headline.toLowerCase().includes(q) ||
            d.source.toLowerCase().includes(q) ||
            d.excerpt.toLowerCase().includes(q)
          : true
      );
  }, [documents, streamFilter, searchQuery]);

  const applyPreset = (idx: number) => {
    const p = SAMPLE_EXTRACTION_PRESETS[idx];
    setStream(p.stream);
    setTicker(p.ticker);
    setSource(p.source);
    setPeriodEndDate(p.periodEndDate);
    setFilingDate(p.filingDate);
    setExcerptText(p.text);
    setExtractError(null);
    setLastRationale(null);
  };

  const handleLexiconExtract = () => {
    setExtractError(null);
    if (excerptText.trim().length < 20) {
      setExtractError('Enter at least 20 characters to score with the Loughran-McDonald lexicon.');
      return;
    }
    const res = scoreTextWithLexicon(excerptText);
    const newDoc: QualitativeDocument = {
      id: `lex-${Date.now()}`,
      stream,
      source: source.trim() || 'Public Filing',
      ticker: stream === 'Macro' ? 'MACRO' : ticker,
      periodEndDate,
      filingDate,
      headline: `${stream === 'Macro' ? 'Macro' : ticker} ${source} scored via Loughran-McDonald Lexicon`,
      excerpt: excerptText.trim(),
      sentimentScore: res.sentimentScore,
      confidence: res.confidence,
      hedgingIndex: res.hedgingIndex,
      citedPhrases: res.citedPhrases,
      scorerMethod: 'Loughran-McDonald Lexicon',
    };
    onAddDocument(newDoc);
    setLastRationale(
      `Deterministic lexicon score: sentiment ${res.sentimentScore >= 0 ? '+' : ''}${res.sentimentScore}, hedging ${res.hedgingIndex}. Added to corpus and recomputed (P, Q, Ω).`
    );
  };

  const handleGeminiExtract = async () => {
    setExtractError(null);
    setLastRationale(null);
    if (excerptText.trim().length < 25) {
      setExtractError('Enter at least 25 characters for structured LLM extraction.');
      return;
    }
    setIsExtracting(true);
    try {
      const resp = await fetch('/api/qualitative/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: excerptText.trim(),
          stream,
          ticker: stream === 'Macro' ? 'MACRO' : ticker,
          source: source.trim() || 'Public Filing',
        }),
      });
      const contentType = resp.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        setExtractError(
          'Live LLM extraction requires running the local Express server (bun run dev) with GEMINI_API_KEY set. On this static demo, click "Score with Lexicon Fallback" — the 382-document corpus is already pre-scored with local ProsusAI/finbert.'
        );
        return;
      }
      const data = await resp.json();
      if (!resp.ok) {
        setExtractError(data.error || 'Structured extraction failed.');
        return;
      }

      const newDoc: QualitativeDocument = {
        id: `llm-${Date.now()}`,
        stream,
        source: source.trim() || 'Public Filing',
        ticker: stream === 'Macro' ? 'MACRO' : ticker,
        periodEndDate,
        filingDate,
        headline: data.headline,
        excerpt: excerptText.trim(),
        sentimentScore: data.sentimentScore,
        confidence: data.confidence,
        hedgingIndex: data.hedgingIndex,
        citedPhrases: data.citedPhrases,
        scorerMethod: 'Gemini Structured JSON',
      };
      onAddDocument(newDoc);
      setLastRationale(data.rationale || 'Structured JSON extracted and injected into Black-Litterman (P, Q, Ω).');
    } catch {
      setExtractError(
        'Live LLM extraction requires the local Express server (bun run dev) + GEMINI_API_KEY. Use "Score with Lexicon Fallback" in static/offline mode.'
      );
    } finally {
      setIsExtracting(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Live Disagreement -> Omega Matrix Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Active Black-Litterman View Matrix (P, Q, Ω) — {latestSnapshot.date}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              When Leadership MD&A tone and the Macro FOMC tone disagree, Ωᵢᵢ inflates and Shrinkage Pull drops automatically toward prior Πₖ.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {latestSnapshot.views.length} active views
          </span>
        </div>

        {latestSnapshot.views.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No qualitative views are currently active for {latestSnapshot.date}. Enable streams in Ablation Controls or extract a new filing below.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-medium text-slate-500">
                  <th className="py-3 pl-6 pr-4">View Row (Pᵢ)</th>
                  <th className="py-3 px-3 text-right">Macro</th>
                  <th className="py-3 px-3 text-right">Leadership</th>
                  <th className="py-3 px-3 text-right">Analyst</th>
                  <th className="py-3 px-3 text-right">Composite</th>
                  <th className="py-3 px-3 text-right">Disagreement</th>
                  <th className="py-3 px-3 text-right">View Qᵢ (Ann.)</th>
                  <th className="py-3 px-3 text-right">Uncertainty Ωᵢᵢ</th>
                  <th className="py-3 pl-3 pr-6 text-right">Pull toward Q</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs font-mono tabular-nums">
                {latestSnapshot.views.map((v) => {
                  const highDisagree = v.disagreement >= 0.45;
                  return (
                    <tr key={v.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3.5 pl-6 pr-4 font-sans font-medium text-slate-900">
                        {v.label}
                      </td>
                      <td className="py-3.5 px-3 text-right text-slate-600">
                        {v.macroScore !== null ? `${v.macroScore >= 0 ? '+' : ''}${v.macroScore.toFixed(2)}` : '—'}
                      </td>
                      <td className="py-3.5 px-3 text-right text-slate-700">
                        {v.leadershipScore !== null ? `${v.leadershipScore >= 0 ? '+' : ''}${v.leadershipScore.toFixed(2)}` : '—'}
                      </td>
                      <td className="py-3.5 px-3 text-right text-slate-700">
                        {v.analystScore !== null ? `${v.analystScore >= 0 ? '+' : ''}${v.analystScore.toFixed(2)}` : '—'}
                      </td>
                      <td
                        className={`py-3.5 px-3 text-right font-semibold ${
                          v.compositeScore >= 0 ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {v.compositeScore >= 0 ? '+' : ''}
                        {v.compositeScore.toFixed(2)}
                      </td>
                      <td className="py-3.5 px-3 text-right">
                        <span className={highDisagree ? 'text-amber-700 font-semibold' : 'text-slate-700'}>
                          {(v.disagreement * 100).toFixed(0)}%
                        </span>
                        {highDisagree && (
                          <span className="ml-1.5 font-sans text-[11px] text-amber-700">
                            Shrinks → Πₖ
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-3 text-right font-semibold text-slate-900">
                        {(v.expectedExcessReturnQ * 100).toFixed(2)}%
                      </td>
                      <td className="py-3.5 px-3 text-right text-slate-600">
                        {v.omegaVariance.toFixed(4)}
                      </td>
                      <td className="py-3.5 pl-3 pr-6 text-right">
                        <div className="inline-flex items-center gap-2">
                          <div className="w-14 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className={`h-full ${highDisagree ? 'bg-amber-500' : 'bg-blue-700'}`}
                              style={{ width: `${Math.round(v.shrinkageWeight * 100)}%` }}
                            />
                          </div>
                          <span className="text-slate-800 w-9 text-right">
                            {Math.round(v.shrinkageWeight * 100)}%
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Split Panel: Live Structured Extractor (Left) + Point-in-Time Cited Corpus (Right) */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div className="pb-4 border-b border-slate-100">
            <h3 className="text-sm font-semibold text-slate-900">
              Extract New Qualitative View (Live Pipeline)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Score any FOMC release, SEC 10-K/10-Q MD&A excerpt, or analyst note via structured JSON or deterministic Loughran-McDonald lexicon.
            </p>
          </div>

          {/* Preset selector buttons */}
          <div>
            <div className="text-xs font-medium text-slate-600 mb-2">Load Filing Preset</div>
            <div className="flex flex-wrap gap-1.5">
              {SAMPLE_EXTRACTION_PRESETS.map((preset, idx) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => applyPreset(idx)}
                  className="px-2.5 py-1 text-xs text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ext-stream" className="block text-xs font-medium text-slate-700 mb-1">
                Text Stream
              </label>
              <select
                id="ext-stream"
                value={stream}
                onChange={(e) => {
                  const next = e.target.value as QualitativeStream;
                  setStream(next);
                  if (next === 'Macro') setTicker('MACRO');
                  else if (ticker === 'MACRO') setTicker('MSFT');
                }}
                className="w-full text-xs bg-white border border-slate-300 rounded-md px-2.5 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="Macro">Macro (FOMC / Beige Book)</option>
                <option value="Leadership">Leadership (SEC MD&A)</option>
                <option value="Analyst">Analyst (Consensus / 8-K)</option>
              </select>
            </div>

            <div>
              <label htmlFor="ext-ticker" className="block text-xs font-medium text-slate-700 mb-1">
                Target Asset
              </label>
              <select
                id="ext-ticker"
                value={stream === 'Macro' ? 'MACRO' : ticker}
                disabled={stream === 'Macro'}
                onChange={(e) => setTicker(e.target.value)}
                className="w-full text-xs font-mono bg-white border border-slate-300 rounded-md px-2.5 py-2 text-slate-900 disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {stream === 'Macro' ? (
                  <option value="MACRO">MACRO (Cross-Asset)</option>
                ) : (
                  TICKERS.filter((t) => !['SPY', 'TLT', 'GLD'].includes(t)).map((tk) => (
                    <option key={tk} value={tk}>
                      {tk}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ext-period" className="block text-xs font-medium text-slate-700 mb-1">
                Period End Date
              </label>
              <input
                id="ext-period"
                type="date"
                value={periodEndDate}
                onChange={(e) => setPeriodEndDate(e.target.value)}
                className="w-full text-xs font-mono bg-white border border-slate-300 rounded-md px-2.5 py-1.5 text-slate-900"
              />
            </div>
            <div>
              <label htmlFor="ext-filing" className="block text-xs font-medium text-slate-700 mb-1">
                Filing Date (Point-in-Time)
              </label>
              <input
                id="ext-filing"
                type="date"
                value={filingDate}
                onChange={(e) => setFilingDate(e.target.value)}
                className="w-full text-xs font-mono bg-white border border-slate-300 rounded-md px-2.5 py-1.5 text-slate-900"
              />
            </div>
          </div>

          <div>
            <label htmlFor="ext-source" className="block text-xs font-medium text-slate-700 mb-1">
              Source Citation
            </label>
            <input
              id="ext-source"
              type="text"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder="e.g., SEC 10-Q MD&A or FOMC Statement"
              className="w-full text-xs bg-white border border-slate-300 rounded-md px-2.5 py-2 text-slate-900"
            />
          </div>

          <div>
            <label htmlFor="ext-text" className="block text-xs font-medium text-slate-700 mb-1">
              Filing / Transcript Excerpt
            </label>
            <textarea
              id="ext-text"
              rows={5}
              value={excerptText}
              onChange={(e) => setExcerptText(e.target.value)}
              placeholder="Paste an FOMC paragraph, 10-K/10-Q MD&A section, or analyst revision summary..."
              className="w-full text-xs leading-relaxed bg-white border border-slate-300 rounded-md p-3 text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          {extractError && (
            <div className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md">
              {extractError}
            </div>
          )}

          {lastRationale && (
            <div className="p-3 text-xs text-blue-900 bg-blue-50 border border-blue-200 rounded-md">
              {lastRationale}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleGeminiExtract}
              disabled={isExtracting}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {isExtracting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              {isExtracting ? 'Extracting JSON...' : 'Extract with Structured LLM'}
            </button>

            <button
              type="button"
              onClick={handleLexiconExtract}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Score with Lexicon Fallback
            </button>
          </div>
          <p className="text-[11px] text-slate-500">
            Note: Live LLM extraction requires the local server (<code className="font-mono">bun run dev</code>) + <code className="font-mono">GEMINI_API_KEY</code>. The Lexicon Fallback and 382-doc <code className="font-mono">ProsusAI/finbert</code> corpus run 100% statically in the browser.
          </p>
        </div>

        {/* Point-in-Time Document Corpus */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Point-in-Time Qualitative Corpus ({filteredDocs.length})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Every view is strictly indexed by Filing Date rather than Period-End Date
              </p>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter ticker or text..."
                className="text-xs bg-slate-50 border border-slate-200 rounded-md px-3 py-1.5 w-44 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="px-6 py-2.5 border-b border-slate-100 bg-slate-50/50 flex items-center gap-1">
            {(['All', 'Macro', 'Leadership', 'Analyst'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStreamFilter(tab)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  streamFilter === tab
                    ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="divide-y divide-slate-100 max-h-[620px] overflow-y-auto">
            {filteredDocs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No documents match the current filter.
              </div>
            ) : (
              filteredDocs.map((doc) => (
                <article key={doc.id} className="p-5 hover:bg-slate-50/50 transition-colors">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                        <span className="font-mono font-semibold text-slate-900">{doc.ticker}</span>
                        <span aria-hidden="true">·</span>
                        <span>{doc.stream}</span>
                        <span aria-hidden="true">·</span>
                        <span>{doc.source}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          Filed {doc.filingDate} (Period {doc.periodEndDate})
                        </span>
                      </div>
                      <h4 className="mt-1 text-sm font-semibold text-slate-900">{doc.headline}</h4>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right font-mono tabular-nums">
                        <div
                          className={`text-sm font-semibold ${
                            doc.sentimentScore >= 0 ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {doc.sentimentScore >= 0 ? '+' : ''}
                          {doc.sentimentScore.toFixed(2)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Hedge {(doc.hedgingIndex * 100).toFixed(0)}%
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onRemoveDocument(doc.id)}
                        title="Remove document from corpus"
                        aria-label={`Remove ${doc.headline}`}
                        className="p-1.5 text-slate-400 hover:text-red-700 rounded-md hover:bg-red-50 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <p className="mt-2 text-xs text-slate-600 leading-relaxed">{doc.excerpt}</p>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
                      <span className="font-medium text-slate-700">Cited evidence:</span>
                      {doc.citedPhrases.map((phrase, i) => (
                        <React.Fragment key={i}>
                          <span className="italic text-slate-700">“{phrase}”</span>
                          {i < doc.citedPhrases.length - 1 && <span aria-hidden="true">·</span>}
                        </React.Fragment>
                      ))}
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-slate-700">{doc.scorerMethod}</span>
                      {doc.finbertProbs && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-slate-500">
                            FinBERT P+ {(doc.finbertProbs.pos * 100).toFixed(0)}% / P− {(doc.finbertProbs.neg * 100).toFixed(0)}% / P0 {(doc.finbertProbs.neu * 100).toFixed(0)}% ({doc.finbertProbs.chunks}ch)
                          </span>
                        </>
                      )}
                      {doc.acceptanceDateTime && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-slate-500">
                            EDGAR {doc.acceptanceDateTime.slice(0, 16).replace('T', ' ')}Z
                          </span>
                        </>
                      )}
                    </div>
                  </article>
                ))
              )}
            </div>
          </div>
        </section>
      </div>
    );
  };
