import { writeFileSync } from 'fs';
import { DEFAULT_MODEL_CONFIG, runWalkForwardAblation } from '../src/quant/backtest.ts';
import { INITIAL_QUALITATIVE_CORPUS, LEGACY_HAND_CURATED_CORPUS, loadRealMarketDataset } from '../src/quant/dataset.ts';
const data = loadRealMarketDataset();
const pct = (x: number) => (x * 100).toFixed(2) + '%';
function report(label: string, docs: typeof INITIAL_QUALITATIVE_CORPUS) {
  const out = runWalkForwardAblation(data, docs, DEFAULT_MODEL_CONFIG);
  const activeMonths = out.series.filter((p) => p.activeViewCount > 0).length;
  console.log(`\n## ${label}: ${docs.length} docs, views active ${activeMonths}/${out.series.length} backtest months`);
  console.log('| Strategy | CAGR | Vol | Sharpe | Sortino | MaxDD | Calmar | AnnTurnover | NetTotal | IR vs Quant |');
  for (const m of out.metrics) console.log(`| ${m.name} | ${pct(m.cagr)} | ${pct(m.annualizedVol)} | ${m.sharpe.toFixed(2)} | ${m.sortino.toFixed(2)} | ${pct(m.maxDrawdown)} | ${m.calmar.toFixed(2)} | ${m.annualizedTurnover.toFixed(2)}x | ${pct(m.netTotalReturn)} | ${m.informationRatioVsQuant == null ? '—' : m.informationRatioVsQuant.toFixed(2)} |`);
  return out;
}
const out = report('Real FOMC/EDGAR corpus (default)', INITIAL_QUALITATIVE_CORPUS);
console.log(`Real data ${data[0].date}..${data.at(-1)!.date} (${data.length} months); backtest ${out.series[0].date}..${out.series.at(-1)!.date} (${out.series.length} months), costs ${DEFAULT_MODEL_CONFIG.transactionCostBps}bps x2 on one-way turnover`);
console.log('Latest regime', out.latestSnapshot.date, out.latestSnapshot.regime, out.latestSnapshot.regimeProbs.map((x) => x.toFixed(3)));
const legacy = report('LEGACY hand-curated corpus (comparison only, hindsight-selected)', LEGACY_HAND_CURATED_CORPUS);
writeFileSync('data/ablation_real.json', JSON.stringify({
  generated_at: new Date().toISOString(), config: DEFAULT_MODEL_CONFIG,
  data_range: [data[0].date, data.at(-1)!.date],
  backtest_range: [out.series[0].date, out.series.at(-1)!.date],
  corpus: { documents: INITIAL_QUALITATIVE_CORPUS.length, source: 'data/qualitative_corpus.json' },
  metrics: out.metrics, series: out.series,
  legacy_hand_curated_metrics: legacy.metrics,
}, null, 2));
