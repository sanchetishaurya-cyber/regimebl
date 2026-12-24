import { quadForm } from './linalg.ts';
import type { ModelConfig, QualitativeDocument, QualitativeStream, QualitativeViewRow } from './types.ts';
import { TICKERS, UNIVERSE } from './dataset.ts';

/**
 * Deterministic Loughran-McDonald Financial Sentiment Lexicon Fallback Scorer.
 * Guarantees 100% reproducibility even offline or without API access.
 */
const LM_POSITIVE = [
  'accommodative', 'accelerating', 'ahead', 'anchored', 'balanced', 'beat', 'comfortable',
  'confidence', 'disciplined', 'durable', 'exceeded', 'expand', 'expanding', 'expansion',
  'gains', 'grew', 'growth', 'high', 'improving', 'momentum', 'normalized', 'outperform',
  'positive', 'productivity', 'raised', 'rebounding', 'record', 'resilient', 'robust',
  'savings', 'solid', 'stability', 'stable', 'strengthened', 'strong', 'stronger',
  'substantial', 'supportive', 'surge', 'surging', 'sustainably', 'tailwinds', 'upbeat', 'upward',
];

const LM_NEGATIVE = [
  'bottlenecks', 'collapse', 'compressing', 'cuts', 'declined', 'deficits', 'delayed',
  'destocking', 'disrupted', 'downgraded', 'downside', 'duties', 'elevated', 'excess',
  'halt', 'harmed', 'headwinds', 'imbalances', 'inflationary', 'lowered', 'overcapacity',
  'pressure', 'pressured', 'pressures', 'restrictive', 'risks', 'slashes', 'slower',
  'softer', 'stubbornly', 'substitution', 'tariff', 'tightening', 'weak', 'widened',
];

const LM_UNCERTAINTY = [
  'anticipated', 'approximately', 'contingencies', 'dispersion', 'hedging', 'may',
  'might', 'moderate', 'modestly', 'roughly', 'uncertain', 'uncertainty', 'unprecedented',
  'vigilant', 'volatility',
];

export function scoreTextWithLexicon(text: string): {
  sentimentScore: number;
  confidence: number;
  hedgingIndex: number;
  citedPhrases: string[];
} {
  const tokens = text.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter(Boolean);
  let pos = 0;
  let neg = 0;
  let unc = 0;
  const matched: string[] = [];

  for (const tok of tokens) {
    if (LM_POSITIVE.includes(tok)) {
      pos++;
      if (!matched.includes(tok) && matched.length < 5) matched.push(tok);
    } else if (LM_NEGATIVE.includes(tok)) {
      neg++;
      if (!matched.includes(tok) && matched.length < 5) matched.push(tok);
    } else if (LM_UNCERTAINTY.includes(tok)) {
      unc++;
    }
  }

  const totalSignal = pos + neg;
  const rawSentiment = totalSignal > 0 ? (pos - neg) / (totalSignal + 1.5) : 0;
  const sentimentScore = Number(Math.max(-0.95, Math.min(0.95, rawSentiment * 1.15)).toFixed(2));
  const hedgingIndex = Number(Math.min(0.95, (unc + 0.5) / Math.max(4, totalSignal + unc + 1)).toFixed(2));
  const confidence = Number(Math.max(0.45, Math.min(0.92, 0.62 + 0.05 * totalSignal - 0.35 * hedgingIndex)).toFixed(2));

  return {
    sentimentScore,
    confidence,
    hedgingIndex,
    citedPhrases: matched.length > 0 ? matched : ['neutral financial language'],
  };
}

function monthsBetween(earlierYYYYMMDD: string, laterYYYYMM: string): number {
  const [y1, m1] = earlierYYYYMMDD.split('-').map(Number);
  const [y2, m2] = laterYYYYMM.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
}

const ET_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function isUnavailableAtMarketClose(acceptanceDateTime: string, cutoffYYYYMMDD: string): boolean {
  const dt = new Date(acceptanceDateTime);
  if (Number.isNaN(dt.getTime())) return false;
  const parts = ET_FORMATTER.formatToParts(dt);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const etDate = `${get('year')}-${get('month')}-${get('day')}`;
  const etHour = Number(get('hour')) % 24;
  if (etDate > cutoffYYYYMMDD) return true;
  if (etDate === cutoffYYYYMMDD && etHour >= 16) return true;
  return false;
}

/**
 * Strictly point-in-time document filter:
 * Includes ONLY documents available by the 16:00 ET market close on the rebalance
 * cutoff date (monthEndTradingDay when provided, else YYYY-MM-31), within a
 * 4-month (Macro) / 6-month (Leadership & Analyst) freshness window.
 */
export function getActiveDocumentsAtDate(
  documents: QualitativeDocument[],
  rebalanceDateYYYYMM: string,
  config: ModelConfig,
  rebalanceCutoffDateYYYYMMDD?: string
): QualitativeDocument[] {
  const allowedStreams = new Set<QualitativeStream>();
  if (config.enableMacroStream) allowedStreams.add('Macro');
  if (config.enableLeadershipStream) allowedStreams.add('Leadership');
  if (config.enableAnalystStream) allowedStreams.add('Analyst');

  const cutoff = rebalanceCutoffDateYYYYMMDD ?? `${rebalanceDateYYYYMM}-31`;
  return documents.filter((doc) => {
    if (!allowedStreams.has(doc.stream)) return false;
    if (doc.filingDate > cutoff) return false; // ZERO LOOK-AHEAD BIAS
    if (doc.acceptanceDateTime && isUnavailableAtMarketClose(doc.acceptanceDateTime, cutoff)) {
      return false; // Exclude post-16:00 ET filings on rebalance close day
    }
    const ageMonths = monthsBetween(doc.filingDate, rebalanceDateYYYYMM);
    const maxAge = doc.stream === 'Macro' ? 4 : 6;
    return ageMonths >= 0 && ageMonths <= maxAge;
  });
}

/**
 * Converts point-in-time qualitative documents into Black-Litterman matrices (P, Q, Omega).
 *
 * The Math Hook:
 * - Combined directional sentiment maps to expected excess return view Q_i.
 * - Cross-stream signal disagreement (e.g., bullish management MD&A vs. bearish analyst revisions)
 *   + hedging index directly inflates Omega_ii:
 *       Omega_ii = tau * (P_i Sigma_k P_i^T) * (1 + lambda_disagree * disagreement_i)
 *   causing the BL posterior to shrink automatically back toward the quantitative prior Pi_k.
 */
export function buildQualitativeViews(
  documents: QualitativeDocument[],
  rebalanceDateYYYYMM: string,
  priorReturns: number[],
  priorCov: number[][],
  config: ModelConfig,
  rebalanceCutoffDateYYYYMMDD?: string,
  causalSensitivities?: { betas: number[]; inflationSensitivities: number[] }
): QualitativeViewRow[] {
  const activeDocs = getActiveDocumentsAtDate(
    documents,
    rebalanceDateYYYYMM,
    config,
    rebalanceCutoffDateYYYYMMDD
  );
  if (activeDocs.length === 0) return [];

  const views: QualitativeViewRow[] = [];
  const N = TICKERS.length;
  const stockAlphaScale = config.viewAlphaScale;
  const macroAlphaScale = stockAlphaScale * (0.040 / 0.048);

  // 1. Macroeconomic View Row (FOMC / Beige Book -> Growth vs Defensive Relative Tilt)
  const macroDocs = activeDocs.filter((d) => d.stream === 'Macro');
  let decayedMacroScore = 0;
  if (macroDocs.length > 0) {
    // Take most recent macro statement
    const sortedMacro = [...macroDocs].sort((a, b) => b.filingDate.localeCompare(a.filingDate));
    const latestMacro = sortedMacro[0];
    const ageDecay = Math.exp(-0.14 * monthsBetween(latestMacro.filingDate, rebalanceDateYYYYMM));
    const score = latestMacro.sentimentScore * ageDecay;
    decayedMacroScore = score;

    // Relative macro tilt vector P_macro: long pro-cyclical equities, short/long defensive TLT/GLD
    const weights = new Array(N).fill(0);
    const proGrowth = ['MSFT', 'NVDA', 'AMZN', 'CAT', 'JPM'];
    const defensives = ['TLT', 'GLD', 'PG'];
    for (const tk of proGrowth) {
      const idx = TICKERS.indexOf(tk);
      if (idx >= 0) weights[idx] = 1 / proGrowth.length;
    }
    for (const tk of defensives) {
      const idx = TICKERS.indexOf(tk);
      if (idx >= 0) weights[idx] = -1 / defensives.length;
    }

    const priorViewReturn = weights.reduce((s, w, i) => s + w * priorReturns[i], 0);
    const expectedExcessReturnQ = priorViewReturn + score * macroAlphaScale;

    // Macro disagreement combines hedging index + inverse confidence
    const disagreement = Number(
      Math.min(1, latestMacro.hedgingIndex * 0.65 + (1 - latestMacro.confidence) * 0.8).toFixed(3)
    );
    const viewVar = Math.max(quadForm(weights, priorCov), 0.0025);
    const baseOmega = config.tau * viewVar;
    // Canonical He-Litterman baseline: Omega_ii = tau * (P Sigma P^T) * (1 + lambda * disagreement)
    const omegaVariance = baseOmega * (1.0 + config.disagreementScaleLambda * disagreement);
    const shrinkageWeight = baseOmega / (baseOmega + omegaVariance);

    views.push({
      id: `view-macro-${rebalanceDateYYYYMM}`,
      label: 'Macro Regime Tilt (Cyclicals vs. Defensives)',
      tickers: [...proGrowth, ...defensives],
      weights,
      macroScore: Number(score.toFixed(2)),
      leadershipScore: null,
      analystScore: null,
      compositeScore: Number(score.toFixed(2)),
      disagreement,
      expectedExcessReturnQ,
      omegaVariance,
      shrinkageWeight,
      documents: [latestMacro],
    });
  }

  // 2. Single-Stock Views fusing Leadership (SEC MD&A) + Analyst Streams + Age-Decayed Macro Context
  const macroBias = decayedMacroScore;

  for (let i = 0; i < N; i++) {
    const ticker = TICKERS[i];
    const asset = UNIVERSE[i];
    if (asset.role !== 'equity') continue;

    const tickerDocs = activeDocs.filter((d) => d.ticker === ticker);
    if (tickerDocs.length === 0) continue;

    const leadDocs = tickerDocs
      .filter((d) => d.stream === 'Leadership')
      .sort((a, b) => b.filingDate.localeCompare(a.filingDate));
    const analystDocs = tickerDocs
      .filter((d) => d.stream === 'Analyst')
      .sort((a, b) => b.filingDate.localeCompare(a.filingDate));

    const leadDoc = leadDocs[0] ?? null;
    const analystDoc = analystDocs[0] ?? null;

    const leadScore = leadDoc
      ? leadDoc.sentimentScore * Math.exp(-0.12 * monthsBetween(leadDoc.filingDate, rebalanceDateYYYYMM))
      : null;
    const analystScore = analystDoc
      ? analystDoc.sentimentScore * Math.exp(-0.16 * monthsBetween(analystDoc.filingDate, rebalanceDateYYYYMM))
      : null;

    // Strictly causal rolling beta & (GLD-TLT) inflation sensitivity proxy when provided
    const beta = causalSensitivities ? causalSensitivities.betas[i] : asset.beta;
    const inflSens = causalSensitivities
      ? causalSensitivities.inflationSensitivities[i]
      : asset.inflationSensitivity;
    const stockMacroScore =
      macroDocs.length > 0
        ? Math.max(-1, Math.min(1, macroBias * (0.65 * beta - 0.45 * inflSens)))
        : null;

    const available: number[] = [];
    const weightedScores: Array<{ val: number; w: number }> = [];
    if (leadScore !== null) {
      available.push(leadScore);
      weightedScores.push({ val: leadScore, w: 0.50 });
    }
    if (analystScore !== null) {
      available.push(analystScore);
      weightedScores.push({ val: analystScore, w: 0.40 });
    }
    if (stockMacroScore !== null && available.length > 0) {
      weightedScores.push({ val: stockMacroScore, w: 0.10 });
    }

    const wTotal = weightedScores.reduce((s, x) => s + x.w, 0);
    const compositeScore = wTotal > 0 ? weightedScores.reduce((s, x) => s + x.val * x.w, 0) / wTotal : 0;

    // Cross-stream disagreement metric: direct |Leadership - Analyst| spread + average hedging language
    let streamSpread = 0;
    if (leadScore !== null && analystScore !== null) {
      streamSpread = Math.abs(leadScore - analystScore) / 2; // Normalized to [0, 1]
    } else if (stockMacroScore !== null && available.length === 1) {
      streamSpread = Math.abs(available[0] - stockMacroScore) * 0.25;
    }

    const usedDocs = [leadDoc, analystDoc].filter((d): d is QualitativeDocument => d !== null);
    const avgHedging = usedDocs.reduce((s, d) => s + d.hedgingIndex, 0) / usedDocs.length;
    const avgConfidence = usedDocs.reduce((s, d) => s + d.confidence, 0) / usedDocs.length;

    const disagreement = Number(
      Math.min(1, streamSpread * 1.15 + avgHedging * 0.40 + (1 - avgConfidence) * 0.35).toFixed(3)
    );

    const weights = new Array(N).fill(0);
    weights[i] = 1;

    // View Q_i anchored around regime prior Pi_k[i] +/- calibrated annualized view tilt
    const expectedExcessReturnQ = priorReturns[i] + compositeScore * stockAlphaScale;

    const viewVar = Math.max(priorCov[i][i], 0.005);
    const baseOmega = config.tau * viewVar;
    // Canonical He-Litterman baseline (1.0) inflated nonlinearly by disagreement -> automatic shrinkage to Pi_k
    const omegaVariance = baseOmega * (1.0 + config.disagreementScaleLambda * (disagreement + disagreement * disagreement));
    const shrinkageWeight = baseOmega / (baseOmega + omegaVariance);

    views.push({
      id: `view-${ticker}-${rebalanceDateYYYYMM}`,
      label: `${ticker} (${asset.name})`,
      tickers: [ticker],
      weights,
      macroScore: stockMacroScore !== null ? Number(stockMacroScore.toFixed(2)) : null,
      leadershipScore: leadScore !== null ? Number(leadScore.toFixed(2)) : null,
      analystScore: analystScore !== null ? Number(analystScore.toFixed(2)) : null,
      compositeScore: Number(compositeScore.toFixed(2)),
      disagreement,
      expectedExcessReturnQ,
      omegaVariance,
      shrinkageWeight,
      documents: usedDocs,
    });
  }

  return views;
}
