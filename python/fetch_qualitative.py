#!/usr/bin/env python3
"""
RegimeBL qualitative corpus pipeline (free public sources, no API keys).

CORPUS RULES -- defined before any scoring/backtest inspection:
1. Macro stream: EVERY FOMC statement (scheduled + emergency) with a
   publication date in 2019-01-01..2026-11-30 from federalreserve.gov
   (monetaryYYYYMMDDa.htm). Candidate dates are the known FOMC meeting /
   emergency-action dates; a date is included only if the Fed URL returns
   HTTP 200 with statement text. No statement is excluded for its content.
2. Leadership stream: EVERY Form 10-K and 10-Q (amendments /A excluded)
   filed 2019-01-01..2026-11-30 on SEC EDGAR for the 10 equity tickers
   AAPL MSFT NVDA AMZN JPM UNH XOM CAT PG COST, primary document only.
   MD&A section extracted by heading heuristic (see extract_mda); filings
   where extraction fails are counted and excluded, never hand-replaced.
3. Analyst stream: no free, point-in-time, reproducible public source was
   available without a paid key, so it is DROPPED (not fabricated).
   Disagreement in the BL layer then comes from leadership-vs-macro spread
   plus hedging language.
4. Scoring: Free local FinBERT (`ProsusAI/finbert`, Apache 2.0, CPU-only
   PyTorch + Hugging Face `transformers`, zero paid APIs or API keys) when
   installed (`--scorer auto|finbert`), with a fixed Loughran-McDonald-STYLE
   lexicon fallback (`--scorer lexicon`; word lists below, not the licensed
   LM dictionary).
   - FinBERT: splits document into sentence-aligned chunks (~140 words,
     max_length=192 tokens), skipping SEC safe-harbor boilerplate chunks;
     scores all chunks for FOMC statements and up to 6 chunks per MD&A;
     raw sentiment = mean(P(positive) - P(negative)), confidence =
     0.45 + 0.50 * mean(1 - P(neutral)), hedging = uncertainty-word ratio.
   - Lexicon fallback: sentiment = (pos-neg)/(pos+neg), hedging =
     unc/(pos+neg+unc), confidence grows with signal-word count.
   A point-in-time expanding-history demeaning is applied in build_corpus()
   to BOTH streams (per-ticker for leadership, pooled for macro) because raw
   financial-document tone levels have a source-specific baseline -- the
   signal is tone relative to the source's own history. Only documents
   strictly before the current one enter the mean; the first document uses
   its raw score shrunk by 0.5. Demeaned deviation is scaled by 2.5 and
   clipped to [-0.95, 0.95]. Rule fixed prior to any backtest inspection.
5. Point-in-time: filingDate = EDGAR filing date / Fed publication date,
   plus acceptanceDateTime (UTC) for EDGAR filings. The TS backtest filters
   strictly by filingDate <= monthEndTradingDay and excludes any EDGAR
   filing accepted at/after 16:00 America/New_York on the month-end close
   day. Period-end date is stored separately and never used for timing.

EDGAR fair access: descriptive User-Agent, <=5 requests/second, cached
raw metadata; extracted text cached under data/qualitative_cache/ (or
REGIMEBL_QUAL_CACHE) so re-runs do not re-download. --force re-downloads.
"""
import argparse, hashlib, json, math, os, re, sys, time
from pathlib import Path
from collections import Counter

import requests
from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parent.parent
CACHE = Path(os.environ.get("REGIMEBL_QUAL_CACHE", str(ROOT / "data" / "qualitative_cache")))
OUT_JSON = ROOT / "data" / "qualitative_corpus.json"
SRC_JSON = ROOT / "src" / "data" / "qualitativeCorpus.json"
START, END = "2019-01-01", "2026-11-30"
TICKERS = ["AAPL", "MSFT", "NVDA", "AMZN", "JPM", "UNH", "XOM", "CAT", "PG", "COST"]
UA = {"User-Agent": "RegimeBL research contact via github.com/sanchetishaurya-cyber/regimebl",
      "Accept-Encoding": "gzip, deflate"}
FINBERT_MODEL_ID = "ProsusAI/finbert"
_last_req = [0.0]

def polite_get(url, host=None, timeout=60):
    wait = 0.21 - (time.time() - _last_req[0])
    if wait > 0:
        time.sleep(wait)
    headers = dict(UA)
    if host:
        headers["Host"] = host
    r = requests.get(url, headers=headers, timeout=timeout)
    _last_req[0] = time.time()
    return r

# ---------------------------------------------------------------- lexicon
POSITIVE = set("""able achieve achieved achievement advantage beneficial benefit benefits best better
boost breakthrough confident delivered demand durable efficient exceeded excellent expansion favourable
favorable gains grew growth higher improve improved improvement improving increase increased increases
increasing leading momentum opportunity opportunities outperform outstanding positive productivity profit
profitable progress record recovery resilient robust savings solid stability stable strengthen
strengthened strong stronger strongest success successful surge sustainable tailwind upside
accommodative anchored balanced comfortable disciplined rebounding supportive upbeat upward expand
expanding ahead beat raised substantial surging""".split())
NEGATIVE = set("""adverse bankruptcy breach collapse declined decline declines decrease decreased deficit
deficits delay delayed difficult downgrade downturn excess failure halt headwind headwinds impaired
impairment inflationary lawsuit litigation loss losses lowered negative overcapacity pressure
pressured pressures recession restrictive risk risks shortage slower softer tightening uncertainty
unfavorable volatile volatility weak weaker weakness writedown bottlenecks compressing cuts disrupted
destocking duties elevated harmed imbalances tariff tariffs slashes stubbornly widened downside
challenging challenges constrained contraction deteriorated deterioration disappointing disruption
disruptions inflation layoffs restructuring shortfall slump softness strain strained stress
stressed""".split())
UNCERTAINTY = set("""approximately anticipate anticipated assume assumption assumptions believe
contingencies could depend dependent estimate estimated estimates expect expected forecast hedging
may might moderate modestly roughly uncertain uncertainty unprecedented vigilant volatility
possible possibly potential potentially probably subject unlikely""".split())

BOILERPLATE_RE = re.compile(
    r"private securities litigation reform act|forward-looking statements within the meaning", re.I
)

def score_text_lexicon(text):
    tokens = re.findall(r"[a-z][a-z\-']+", text.lower())
    pos = sum(t in POSITIVE for t in tokens)
    neg = sum(t in NEGATIVE for t in tokens)
    unc = sum(t in UNCERTAINTY for t in tokens)
    signal = pos + neg
    sentiment = (pos - neg) / signal if signal else 0.0
    hedging = unc / (signal + unc) if (signal + unc) else 0.0
    confidence = min(0.95, 0.45 + 0.5 * (1 - math.exp(-signal / 60.0)))
    cited = [w for w, _ in Counter(t for t in tokens if t in POSITIVE or t in NEGATIVE).most_common(5)]
    return dict(sentiment=round(sentiment, 4), hedging=round(hedging, 4),
                confidence=round(confidence, 4), pos=pos, neg=neg, unc=unc,
                words=len(tokens), cited=cited,
                scorerMethod="Loughran-McDonald Lexicon")


class LocalFinBERTScorer:
    """Free, local CPU FinBERT scorer using ProsusAI/finbert (Apache 2.0)."""

    def __init__(self, model_id=FINBERT_MODEL_ID, max_length=192, batch_size=16):
        import torch
        from transformers import AutoModelForSequenceClassification, AutoTokenizer

        self.torch = torch
        self.max_length = max_length
        self.batch_size = batch_size
        self.tokenizer = AutoTokenizer.from_pretrained(model_id)
        self.model = AutoModelForSequenceClassification.from_pretrained(model_id)
        self.model.eval()
        id2label = {int(k): v.lower() for k, v in self.model.config.id2label.items()}
        self.pos_idx = next(k for k, v in id2label.items() if "pos" in v)
        self.neg_idx = next(k for k, v in id2label.items() if "neg" in v)
        self.neu_idx = next(k for k, v in id2label.items() if "neu" in v)

    @staticmethod
    def _chunk_text(text, max_words=130, max_chunks=6):
        # Split into sentence-like segments and pack into ~max_words chunks
        sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+", text) if len(s.strip()) > 20]
        chunks, cur, cur_words = [], [], 0
        for s in sents:
            if BOILERPLATE_RE.search(s):
                continue
            w = len(s.split())
            if cur and cur_words + w > max_words:
                chunks.append(" ".join(cur))
                cur, cur_words = [s], w
                if max_chunks and len(chunks) >= max_chunks:
                    break
            else:
                cur.append(s)
                cur_words += w
        if cur and (not max_chunks or len(chunks) < max_chunks):
            chunks.append(" ".join(cur))
        if not chunks:
            chunks = [text[:1200]]
        return chunks

    def score(self, text, is_macro=False):
        lex = score_text_lexicon(text)
        chunks = self._chunk_text(text, max_words=130, max_chunks=None if is_macro else 6)
        chunk_probs = []
        with self.torch.no_grad():
            for i in range(0, len(chunks), self.batch_size):
                batch = chunks[i:i + self.batch_size]
                enc = self.tokenizer(
                    batch, padding=True, truncation=True,
                    max_length=self.max_length, return_tensors="pt"
                )
                logits = self.model(**enc).logits
                probs = self.torch.softmax(logits, dim=-1).tolist()
                chunk_probs.extend(probs)

        mean_pos = sum(p[self.pos_idx] for p in chunk_probs) / len(chunk_probs)
        mean_neg = sum(p[self.neg_idx] for p in chunk_probs) / len(chunk_probs)
        mean_neu = sum(p[self.neu_idx] for p in chunk_probs) / len(chunk_probs)
        sentiment = mean_pos - mean_neg
        confidence = min(0.95, max(0.45, 0.45 + 0.50 * (1.0 - mean_neu)))

        # Pick concise snippet from most directional chunk alongside top lexicon terms
        ranked = sorted(
            zip(chunks, chunk_probs),
            key=lambda cp: abs(cp[1][self.pos_idx] - cp[1][self.neg_idx]),
            reverse=True,
        )
        cited = []
        for ch, _ in ranked[:2]:
            snippet = ch.split(".")[0].strip()
            if len(snippet) > 95:
                snippet = snippet[:92].rsplit(" ", 1)[0] + "..."
            if snippet and snippet not in cited:
                cited.append(snippet)
        for w in lex["cited"]:
            if len(cited) >= 4:
                break
            if w not in cited:
                cited.append(w)

        return dict(
            sentiment=round(sentiment, 4),
            hedging=lex["hedging"],
            confidence=round(confidence, 4),
            pos=lex["pos"],
            neg=lex["neg"],
            unc=lex["unc"],
            words=lex["words"],
            cited=cited or lex["cited"],
            finbertProbs=dict(
                pos=round(mean_pos, 4),
                neg=round(mean_neg, 4),
                neu=round(mean_neu, 4),
                chunks=len(chunks),
            ),
            scorerMethod="Local FinBERT (ProsusAI/finbert)",
        )


def make_scorer(mode):
    if mode == "lexicon":
        return None, "lexicon"
    try:
        scorer = LocalFinBERTScorer()
        print(f"Loaded local FinBERT ({FINBERT_MODEL_ID}) on CPU (zero paid APIs).")
        return scorer, "finbert"
    except Exception as e:
        if mode == "finbert":
            raise RuntimeError(f"--scorer finbert requested but failed to load: {e}") from e
        print(f"FinBERT unavailable ({e}); falling back to Loughran-McDonald lexicon.")
        return None, "lexicon"

# ---------------------------------------------------------------- FOMC
FOMC_DATES = """20190130 20190320 20190501 20190619 20190731 20190918 20191030 20191211
20200129 20200303 20200315 20200429 20200610 20200729 20200916 20201105 20201216
20210127 20210317 20210428 20210616 20210728 20210922 20211103 20211215
20220126 20220316 20220504 20220615 20220727 20220921 20221102 20221214
20230201 20230322 20230503 20230614 20230726 20230920 20231101 20231213
20240131 20240320 20240501 20240612 20240731 20240918 20241107 20241218
20250129 20250319 20250507 20250618 20250730 20250917 20251029 20251210
20260128 20260318 20260429 20260617 20260729 20260916 20261028""".split()

def fetch_fomc(finbert, force=False):
    docs, failures = [], []
    text_dir = CACHE / "texts"
    text_dir.mkdir(parents=True, exist_ok=True)
    for d in FOMC_DATES:
        iso = f"{d[:4]}-{d[4:6]}-{d[6:]}"
        if not (START <= iso <= END):
            continue
        url = f"https://www.federalreserve.gov/newsevents/pressreleases/monetary{d}a.htm"
        text_cache = text_dir / f"fomc-{iso}.json"
        try:
            if text_cache.exists() and not force:
                raw = json.loads(text_cache.read_text())
                text, excerpt = raw["text"], raw["excerpt"]
            else:
                r = polite_get(url)
                if r.status_code != 200:
                    failures.append((iso, r.status_code)); continue
                soup = BeautifulSoup(r.text, "html.parser")
                paras = [p.get_text(" ", strip=True) for p in soup.find_all("p")]
                body = [p for p in paras if len(p) > 80
                        and ".gov website" not in p and "Secure .gov" not in p
                        and "Share sensitive information" not in p
                        and "central bank of the United States, provides" not in p]
                text = "\n".join(body)
                excerpt = next((p for p in body if "Committee" in p or "economic activity" in p),
                               body[0] if body else "")[:600]
                if len(text) < 400:
                    failures.append((iso, "short")); continue
                text_cache.write_text(json.dumps({"text": text, "excerpt": excerpt, "url": url}))
            s = finbert.score(text, is_macro=True) if finbert else score_text_lexicon(text)
            doc = dict(id=f"fomc-{iso}", stream="Macro", source="FOMC Statement (federalreserve.gov)",
                       ticker="MACRO", periodEndDate=iso, filingDate=iso,
                       headline=f"FOMC statement {iso}", excerpt=excerpt,
                       sentimentScore=s["sentiment"], confidence=s["confidence"],
                       hedgingIndex=s["hedging"], citedPhrases=s["cited"],
                       scorerMethod=s["scorerMethod"], sourceUrl=url,
                       scoreCounts={k: s[k] for k in ("pos", "neg", "unc", "words")})
            if "finbertProbs" in s:
                doc["finbertProbs"] = s["finbertProbs"]
            docs.append(doc)
        except Exception as e:  # noqa: BLE001
            failures.append((iso, repr(e)[:120]))
    print(f"FOMC: {len(docs)} statements, failures={failures}")
    return docs, failures

# ---------------------------------------------------------------- EDGAR
MDA_RE = re.compile(r"management['’]s discussion and analysis", re.I)
TOC_RE = re.compile(
    r"(item\s+(3|4|7a|8)\b|quantitative and qualitative disclosures|controls and procedures|table of contents)",
    re.I,
)
END_MARKERS = [re.compile(p, re.I) for p in (
    r"quantitative and qualitative disclosures about market risk",
    r"controls and procedures",
    r"item\s+3\.\s", r"item\s+4\.\s", r"item\s+7a\.\s", r"item\s+8\.\s",
    r"financial statements and supplementary data",
    r"report of independent registered public accounting",
)]

def extract_mda(html_bytes):
    soup = BeautifulSoup(html_bytes, "html.parser")
    for tag in soup(["script", "style"]):
        tag.decompose()
    text = re.sub(r"\s+", " ", soup.get_text(" "))
    starts = [m.start() for m in MDA_RE.finditer(text)]
    best = ""
    fallback = ""
    for st in starts:
        seg = text[st:st + 90000]
        is_toc = bool(TOC_RE.search(seg[:600]))
        cut = len(seg)
        for pat in END_MARKERS:
            m = pat.search(seg, 2000)  # ignore markers in the heading/TOC vicinity
            if m:
                cut = min(cut, m.start())
        seg = seg[:cut].strip()
        if not is_toc and len(seg) > len(best):
            best = seg
        if len(seg) > len(fallback):
            fallback = seg
    return best if len(best) >= 3000 else fallback

def fetch_edgar(finbert, force=False):
    docs, failures = [], []
    text_dir = CACHE / "texts"
    text_dir.mkdir(parents=True, exist_ok=True)
    index_cache = CACHE / "edgar_index.json"
    if index_cache.exists() and not force:
        ticker_rows = json.loads(index_cache.read_text())
    else:
        tick = polite_get("https://www.sec.gov/files/company_tickers.json").json()
        cik = {v["ticker"]: int(v["cik_str"]) for v in tick.values()}
        # XOM: ticker now maps to a new holding-company CIK (2115436, filings
        # from 2026); the operating history is under predecessor CIK 34088.
        cik_overrides = {"XOM": [34088, cik["XOM"]]}
        ticker_rows = {}
        for ticker in TICKERS:
            rows, seen_acc = [], set()
            for c in cik_overrides.get(ticker, [cik[ticker]]):
                r = polite_get(f"https://data.sec.gov/submissions/CIK{c:010d}.json", host="data.sec.gov")
                payload = r.json()
                blocks = [payload["filings"]["recent"]]
                # 'recent' is capped (~1000 filings); paginate older blocks
                # whose date range overlaps the corpus window.
                for f in payload["filings"].get("files", []):
                    if f["filingTo"] >= START and f["filingFrom"] <= END:
                        blocks.append(polite_get(
                            f"https://data.sec.gov/submissions/{f['name']}", host="data.sec.gov").json())
                for recent in blocks:
                    acc_times = recent.get("acceptanceDateTime", [""] * len(recent["form"]))
                    for i, form in enumerate(recent["form"]):
                        if form in ("10-K", "10-Q") and START <= recent["filingDate"][i] <= END \
                                and recent["accessionNumber"][i] not in seen_acc:
                            seen_acc.add(recent["accessionNumber"][i])
                            rows.append(dict(form=form, filingDate=recent["filingDate"][i],
                                             acceptanceDateTime=acc_times[i] if i < len(acc_times) else "",
                                             reportDate=recent["reportDate"][i],
                                             accession=recent["accessionNumber"][i],
                                             primary=recent["primaryDocument"][i], cik=c))
            ticker_rows[ticker] = rows
            print(ticker, len(rows), "filings")
        index_cache.write_text(json.dumps(ticker_rows, indent=1))

    for ticker in TICKERS:
        rows = ticker_rows[ticker]
        for row in rows:
            acc_nodash = row["accession"].replace("-", "")
            url = f"https://www.sec.gov/Archives/edgar/data/{row['cik']}/{acc_nodash}/{row['primary']}"
            text_cache = text_dir / f"{ticker}-{row['accession']}.txt"
            try:
                if text_cache.exists() and not force:
                    mda = text_cache.read_text()
                else:
                    resp = polite_get(url)
                    if resp.status_code != 200:
                        failures.append((ticker, row["accession"], resp.status_code)); continue
                    mda = extract_mda(resp.content)
                    if len(mda) < 3000:
                        failures.append((ticker, row["accession"], f"mda_len={len(mda)}")); continue
                    text_cache.write_text(mda)
                s = finbert.score(mda, is_macro=False) if finbert else score_text_lexicon(mda)
                doc = dict(id=f"edgar-{ticker.lower()}-{row['accession']}", stream="Leadership",
                           source=f"SEC {row['form']} MD&A (EDGAR)", ticker=ticker,
                           periodEndDate=row["reportDate"], filingDate=row["filingDate"],
                           headline=f"{ticker} {row['form']} MD&A, period ended {row['reportDate']}",
                           excerpt=mda[:600], sentimentScore=s["sentiment"],
                           confidence=s["confidence"], hedgingIndex=s["hedging"],
                           citedPhrases=s["cited"], scorerMethod=s["scorerMethod"],
                           sourceUrl=url, accession=row["accession"],
                           scoreCounts={k: s[k] for k in ("pos", "neg", "unc", "words")},
                           mdaChars=len(mda),
                           mdaSha256=hashlib.sha256(mda.encode()).hexdigest())
                if row.get("acceptanceDateTime"):
                    doc["acceptanceDateTime"] = row["acceptanceDateTime"]
                if "finbertProbs" in s:
                    doc["finbertProbs"] = s["finbertProbs"]
                docs.append(doc)
            except Exception as e:  # noqa: BLE001
                failures.append((ticker, row["accession"], repr(e)[:120]))
    print(f"EDGAR: {len(docs)} MD&A docs, failures={len(failures)} {failures[:10]}")
    return docs, failures

def demean_expanding(docs, by_ticker=False):
    """Point-in-time expanding-history demeaning using strictly earlier documents only."""
    if by_ticker:
        docs.sort(key=lambda d: (d["ticker"], d["filingDate"], d.get("accession", "")))
    else:
        docs.sort(key=lambda d: d["filingDate"])
    history = {}
    for d in docs:
        raw = d["sentimentScore"]
        d["rawSentimentScore"] = raw
        key = d["ticker"] if by_ticker else "_MACRO"
        hist = history.setdefault(key, [])
        if hist:
            mean = sum(hist) / len(hist)
            d["sentimentScore"] = round(max(-0.95, min(0.95, (raw - mean) * 2.5)), 4)
        else:
            d["sentimentScore"] = round(raw * 0.5, 4)
        hist.append(raw)

def build_corpus(scorer_mode="auto", force=False, out_json=OUT_JSON, src_json=SRC_JSON):
    finbert, active_mode = make_scorer(scorer_mode)
    fomc, f_fail = fetch_fomc(finbert, force=force)
    edgar, e_fail = fetch_edgar(finbert, force=force)
    demean_expanding(edgar, by_ticker=True)
    demean_expanding(fomc, by_ticker=False)
    docs = sorted(fomc + edgar, key=lambda d: (d["filingDate"], d["id"]))
    scorer_desc = (
        f"Local FinBERT ({FINBERT_MODEL_ID}, CPU-only PyTorch, Apache 2.0, zero paid APIs)"
        if active_mode == "finbert"
        else "Loughran-McDonald-style lexicon fallback (not FinBERT, not licensed LM dictionary)"
    )
    meta = dict(generated_from="python/fetch_qualitative.py", rules="see module docstring",
                date_range=[START, END], fomc_count=len(fomc), edgar_count=len(edgar),
                fomc_failures=[list(map(str, f)) for f in f_fail],
                edgar_failures=[list(map(str, f)) for f in e_fail],
                scorer=scorer_desc,
                analyst_stream="dropped: no free point-in-time source")
    Path(out_json).write_text(json.dumps({"meta": meta, "documents": docs}, indent=1))
    if src_json is not None:
        Path(src_json).write_text(json.dumps(docs, indent=1))
    print(json.dumps(meta, indent=1))
    print("wrote", out_json, src_json or "(no src bundle overwrite)")

if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Build RegimeBL point-in-time qualitative corpus.")
    ap.add_argument("--force", action="store_true", help="Re-download raw texts from Fed/EDGAR.")
    ap.add_argument("--scorer", choices=("auto", "finbert", "lexicon"), default="auto",
                    help="Scoring backend: auto (FinBERT if installed else lexicon), finbert, or lexicon.")
    ap.add_argument("--out", default=str(OUT_JSON), help="Output metadata+documents JSON path.")
    ap.add_argument("--no-src-copy", action="store_true", help="Do not overwrite src/data/qualitativeCorpus.json.")
    args = ap.parse_args()
    build_corpus(
        scorer_mode=args.scorer,
        force=args.force,
        out_json=Path(args.out),
        src_json=None if args.no_src_copy else SRC_JSON,
    )
