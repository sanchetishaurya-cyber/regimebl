import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '1mb' }));

const ALLOWED_STREAMS = new Set(['Macro', 'Leadership', 'Analyst']);
const ALLOWED_TICKERS = new Set([
  'MACRO', 'AAPL', 'MSFT', 'NVDA', 'AMZN', 'JPM', 'UNH', 'XOM', 'CAT', 'PG', 'COST', 'SPY', 'TLT', 'GLD',
]);
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

function createGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({ apiKey });
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    model: GEMINI_MODEL,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
  });
});

app.post('/api/qualitative/extract', async (req, res) => {
  try {
    const body = req.body ?? {};
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    const stream = typeof body.stream === 'string' && ALLOWED_STREAMS.has(body.stream) ? body.stream : 'Leadership';
    const ticker = typeof body.ticker === 'string' && ALLOWED_TICKERS.has(body.ticker) ? body.ticker : 'MSFT';
    const source = typeof body.source === 'string' && body.source.trim().length > 0 ? body.source.trim().slice(0, 80) : 'Public Filing';

    if (text.length < 25 || text.length > 6000) {
      res.status(400).json({
        error: 'Please provide a text excerpt between 25 and 6,000 characters for structured extraction.',
      });
      return;
    }

    const ai = createGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in .env.local. You can still run the deterministic Loughran-McDonald Lexicon Fallback (and the 382-doc corpus is already pre-scored with local ProsusAI/finbert).',
      });
      return;
    }

    const systemInstruction = [
      'You are an econometric NLP extraction engine for a Regime-Conditional Black-Litterman portfolio model.',
      'Convert the supplied public financial text into calibrated numerical view parameters strictly grounded in the text.',
      'Rules:',
      '- sentimentScore must be between -1.0 (strongly bearish / hawkish tightening headwind) and +1.0 (strongly bullish / dovish growth tailwind).',
      '- confidence must be between 0.10 and 0.98 reflecting how explicit, specific, and directional the evidence is.',
      '- hedgingIndex must be between 0.00 and 1.00 measuring modal uncertainty, cautious qualifiers, risk disclaimers, or analyst dispersion.',
      '- citedPhrases must contain 2 to 4 short verbatim phrases copied directly from the input text justifying the score.',
      '- headline must be a concise 1-sentence factual summary under 110 characters.',
      '- rationale must be a concise 2-sentence econometric explanation of how this signal affects the Black-Litterman view Q and uncertainty Omega.',
    ].join('\n');

    const prompt = `Stream: ${stream}\nTarget Ticker/Scope: ${ticker}\nSource: ${source}\n\nDocument Excerpt:\n"""\n${text}\n"""`;

    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: prompt,
      config: {
        systemInstruction,
        seed: 42,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            headline: { type: Type.STRING },
            sentimentScore: { type: Type.NUMBER },
            confidence: { type: Type.NUMBER },
            hedgingIndex: { type: Type.NUMBER },
            citedPhrases: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            rationale: { type: Type.STRING },
          },
          required: ['headline', 'sentimentScore', 'confidence', 'hedgingIndex', 'citedPhrases', 'rationale'],
        },
      },
    });

    const rawText = response.text?.trim();
    if (!rawText) {
      res.status(502).json({ error: 'Model returned an empty extraction response. Please retry.' });
      return;
    }

    const parsed = JSON.parse(rawText);
    const clamp = (val: unknown, lo: number, hi: number, fallback: number) => {
      const n = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
      return Number(Math.max(lo, Math.min(hi, n)).toFixed(2));
    };

    const phrases = Array.isArray(parsed.citedPhrases)
      ? parsed.citedPhrases.filter((p: unknown): p is string => typeof p === 'string' && p.trim().length > 0).slice(0, 4)
      : [];

    res.json({
      headline: typeof parsed.headline === 'string' && parsed.headline.trim() ? parsed.headline.trim().slice(0, 140) : `${ticker} ${stream} qualitative signal`,
      sentimentScore: clamp(parsed.sentimentScore, -0.95, 0.95, 0),
      confidence: clamp(parsed.confidence, 0.15, 0.98, 0.7),
      hedgingIndex: clamp(parsed.hedgingIndex, 0.05, 0.95, 0.3),
      citedPhrases: phrases.length > 0 ? phrases : ['extracted qualitative signal'],
      rationale: typeof parsed.rationale === 'string' ? parsed.rationale.trim() : '',
      scorerMethod: 'Gemini Structured JSON',
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unexpected extraction error';
    const status = message.includes('403') || message.includes('API_KEY') ? 403 : message.includes('429') ? 429 : 500;
    res.status(status).json({
      error:
        status === 403
          ? 'Gemini API key error. Verify your API key in Settings > Secrets or use the Lexicon Fallback scorer.'
          : status === 429
            ? 'Gemini API rate limit reached. Wait a moment or use the Lexicon Fallback scorer.'
            : `Structured extraction failed: ${message}`,
    });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`RegimeBL server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
