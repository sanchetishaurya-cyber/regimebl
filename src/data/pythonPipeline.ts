export interface PipelineFile {
  id: string;
  filename: string;
  milestone: string;
  summary: string;
  language: string;
  code: string;
}

export interface BuildMilestone {
  id: string;
  dates: string;
  title: string;
  deliverable: string;
  econometricsTip: string;
  defaultDone?: boolean;
}

export const BUILD_SCHEDULE: BuildMilestone[] = [
  {
    id: 'm1',
    dates: 'Dec 25 – Dec 27',
    title: 'Data Pipeline & Point-in-Time Timestamps',
    deliverable: 'Pull prices (yfinance), VIX & 10Y–2Y spread (FRED API), and FOMC / SEC EDGAR 10-K/10-Q MD&A cached to JSON/Parquet strictly keyed by filing_date.',
    econometricsTip: 'Never index 10-Q text by fiscal period-end (e.g. Mar 31). Index by EDGAR acceptance/filing date (e.g. May 2) to eliminate look-ahead bias.',
    defaultDone: true,
  },
  {
    id: 'm2',
    dates: 'Dec 28 – Dec 30',
    title: 'Quant Core (Expanding HMM + Baselines)',
    deliverable: 'Walk-forward 3-state Gaussian HMM (hmmlearn) + Static MVO and HMM Quant-Only MVO/CVaR baselines working end-to-end.',
    econometricsTip: 'Sort HMM latent states deterministically by realized-vol centroid at every walk-forward step to prevent label-switching across refits.',
    defaultDone: false,
  },
  {
    id: 'm3',
    dates: 'Dec 31 – Jan 3',
    title: 'Qualitative NLP Engine + Disagreement -> Omega',
    deliverable: 'FinBERT / structured LLM JSON scorer converting FOMC + MD&A (+ optional analysts) into (P, Q, Omega) with Loughran-McDonald lexicon fallback cached locally.',
    econometricsTip: 'Compute cross-stream variance across Macro, Leadership, and Analyst scores and map it directly to Omega_ii so disagreement forces shrinkage back to Pi_k.',
    defaultDone: false,
  },
  {
    id: 'm4',
    dates: 'Jan 4 – Jan 6',
    title: 'Hybrid Optimizer & 4-Way Ablation Backtest',
    deliverable: 'Integrate Black-Litterman posterior into cvxpy (Max Sharpe + turnover penalty in Bull/Trans, Min 95% CVaR + TLT/GLD floor in Stress) with 10–15 bps costs.',
    econometricsTip: 'Report Information Ratio of Full Hybrid vs. HMM Quant-Only to prove qualitative views add risk-adjusted signal beyond regime switching alone.',
    defaultDone: false,
  },
  {
    id: 'm5',
    dates: 'Jan 7 – Jan 8',
    title: 'Interactive Demo & Citation Inspection',
    deliverable: 'Clean interactive dashboard showing regime probability timeline, cited filing snippets, P/Q/Omega matrix inspector, and live allocation weights.',
    econometricsTip: 'Judges verify interpretability quickly: show exact text snippets next to each asset’s prior-to-posterior return shift.',
    defaultDone: false,
  },
  {
    id: 'm6',
    dates: 'Jan 9 – Jan 10',
    title: 'Reproducibility Polish & Submission',
    deliverable: 'Pinned requirements.txt, cached JSON artifacts, one-command backtest script, honest limitations section, and Devpost write-up.',
    econometricsTip: 'Explicitly disclose point-in-time filing lag, survivorship bias in the 10-stock universe, and HMM regime-detection lag during sudden shocks.',
    defaultDone: false,
  },
];

export const PYTHON_PIPELINE_FILES: PipelineFile[] = [
  {
    id: 'requirements',
    filename: 'requirements.txt',
    milestone: 'Dec 25 – Dec 27 · Setup',
    summary: 'Pinned, reproducible Python dependencies for quant modeling, optimization, and optional local FinBERT scoring.',
    language: 'text',
    code: `numpy==1.26.4
pandas==2.2.3
scipy==1.14.1
scikit-learn==1.5.2
hmmlearn==0.3.2
cvxpy==1.5.3
yfinance==0.2.48
fredapi==0.5.2
requests==2.32.3
pyarrow==17.0.0
transformers==4.45.2
torch==2.4.1
streamlit==1.39.0`,
  },
  {
    id: 'data_pipeline',
    filename: 'src/data_pipeline.py',
    milestone: 'Dec 25 – Dec 27 · Data Pipeline',
    summary: 'Downloads hybrid universe prices (10 equities + SPY/TLT/GLD), FRED 10Y-2Y spread, VIX, and SEC EDGAR filing metadata strictly indexed by filingDate.',
    language: 'python',
    code: `"""Point-in-time market, FRED macro, and SEC EDGAR filing-date pipeline."""
from pathlib import Path
import json
import os
import requests
import pandas as pd
import yfinance as yf
from fredapi import Fred

UNIVERSE = [
    "AAPL", "MSFT", "NVDA", "AMZN", "JPM",
    "UNH", "XOM", "CAT", "PG", "COST",
    "SPY", "TLT", "GLD",
]

CACHE_DIR = Path("data/cache")
CACHE_DIR.mkdir(parents=True, exist_ok=True)


def fetch_market_and_macro(start: str = "2018-01-01", end: str = "2026-12-31") -> pd.DataFrame:
    """Download adjusted close prices + VIX + FRED T10Y2Y spread and align to month-end."""
    prices = yf.download(UNIVERSE + ["^VIX"], start=start, end=end, auto_adjust=True)["Close"]
    vix = prices.pop("^VIX").resample("ME").last().rename("VIX")

    # 21-day annualized realized SPY volatility
    spy_daily = prices["SPY"].pct_change()
    realized_vol = (spy_daily.rolling(21).std() * (252 ** 0.5) * 100).resample("ME").last().rename("REALIZED_VOL_21D")

    monthly_prices = prices.resample("ME").last()
    monthly_returns = monthly_prices.pct_change().dropna()
    spy_mom_3m = monthly_prices["SPY"].pct_change(3).rename("SPY_MOM_3M")

    # FRED 10Y-2Y Treasury Yield Spread (requires FRED_API_KEY env var)
    fred_key = os.getenv("FRED_API_KEY")
    if fred_key:
        fred = Fred(api_key=fred_key)
        t10y2y = fred.get_series("T10Y2Y", observation_start=start, observation_end=end)
        t10y2y = t10y2y.resample("ME").last().ffill().rename("T10Y2Y")
    else:
        raise EnvironmentError("Set FRED_API_KEY before fetching live T10Y2Y data.")

    panel = monthly_returns.join([vix, realized_vol, spy_mom_3m, t10y2y], how="inner").dropna()
    panel.to_parquet(CACHE_DIR / "market_macro_monthly.parquet")
    return panel


def fetch_edgar_filing_dates(cik: str, ticker: str, user_agent: str) -> list[dict]:
    """Pull 10-K/10-Q filing dates from SEC EDGAR submissions API (zero look-ahead)."""
    url = f"https://data.sec.gov/submissions/CIK{cik.zfill(10)}.json"
    resp = requests.get(url, headers={"User-Agent": user_agent}, timeout=20)
    resp.raise_for_status()
    recent = resp.json()["filings"]["recent"]

    records = []
    for form, fdate, rdate, acc in zip(
        recent["form"], recent["filingDate"], recent["reportDate"], recent["accessionNumber"]
    ):
        if form in ("10-K", "10-Q") and fdate >= "2019-06-01":
            records.append({
                "ticker": ticker,
                "form": form,
                "period_end_date": rdate,
                "filing_date": fdate,  # STRICT POINT-IN-TIME INDEX
                "accession": acc,
            })

    out_path = CACHE_DIR / f"edgar_{ticker}.json"
    out_path.write_text(json.dumps(records, indent=2))
    return records


if __name__ == "__main__":
    df = fetch_market_and_macro()
    print(f"Cached {len(df)} monthly observations across {len(UNIVERSE)} assets.")`,
  },
  {
    id: 'hmm_regime',
    filename: 'src/hmm_regime.py',
    milestone: 'Dec 28 – Dec 30 · Layer 1 Quant Core',
    summary: 'Walk-forward expanding 3-state Gaussian HMM (hmmlearn) with deterministic centroid relabeling and Ledoit-Wolf shrinkage covariance Sigma_k.',
    language: 'python',
    code: `"""Layer 1: Causal Expanding-Window 3-State Gaussian HMM Regime Engine."""
import numpy as np
import pandas as pd
from hmmlearn.hmm import GaussianHMM
from sklearn.preprocessing import StandardScaler
from sklearn.covariance import LedoitWolf


def fit_causal_hmm_step(
    features_df: pd.DataFrame,
    t_idx: int,
    n_states: int = 3,
    seed: int = 42,
) -> tuple[np.ndarray, np.ndarray]:
    """
    Train GaussianHMM strictly on [0 : t_idx + 1] (zero look-ahead).
    Returns:
      - current_probs: causal filtered state probabilities P(S_t = k | x_{1:t})
      - history_probs: T x 3 matrix of filtered probabilities for regime covariance weighting
    """
    window = features_df.iloc[: t_idx + 1][["REALIZED_VOL_21D", "VIX", "SPY_MOM_3M", "T10Y2Y"]].copy()
    window["SPY_MOM_3M"] *= -1.0  # Higher = more stress
    window["T10Y2Y"] *= -1.0      # Inverted curve = more stress

    scaler = StandardScaler()
    X_scaled = scaler.fit_transform(window.values)

    model = GaussianHMM(
        n_components=n_states,
        covariance_type="diag",
        n_iter=150,
        random_state=seed,
    )
    model.fit(X_scaled)

    # Relabel states deterministically by (Realized Vol + VIX) centroid to prevent label switching
    stress_rank = 0.55 * model.means_[:, 0] + 0.45 * model.means_[:, 1]
    order = np.argsort(stress_rank)  # 0=Low-Vol Bull, 1=Transitional, 2=High-Vol Stress

    # Strictly causal forward filtering (predict_proba uses backward smoothing; use forward lattice)
    framelogprob = model._compute_log_likelihood(X_scaled)
    _, fwdlattice = model._do_forward_pass(framelogprob)
    fwd_probs = np.exp(fwdlattice - np.logaddexp.reduce(fwdlattice, axis=1, keepdims=True))
    sorted_probs = fwd_probs[:, order]
    return sorted_probs[-1], sorted_probs


def regime_prior_moments(
    returns_window: pd.DataFrame,
    regime_probs_hist: np.ndarray,
    w_mkt: np.ndarray,
    delta: float = 2.5,
) -> tuple[np.ndarray, np.ndarray]:
    """Compute regime-conditional shrinkage Sigma_k and equilibrium prior Pi_k = delta * Sigma_k * w_mkt."""
    current_p = regime_probs_hist[-1]
    affinity = regime_probs_hist @ current_p
    weights = 0.10 + 0.90 * affinity
    weights /= weights.sum()

    # Weighted centering + Ledoit-Wolf shrinkage for positive definiteness
    R = returns_window.values
    mu_w = (R * weights[:, None]).sum(axis=0)
    centered = (R - mu_w) * np.sqrt(weights[:, None] * len(R))
    sigma_k = LedoitWolf().fit(centered).covariance_ * 12.0
    pi_k = delta * (sigma_k @ w_mkt)
    return pi_k, sigma_k`,
  },
  {
    id: 'qual_nlp',
    filename: 'src/qual_nlp.py',
    milestone: 'Dec 31 – Jan 3 · Layer 2 NLP Views',
    summary: 'Converts cached FOMC + SEC MD&A + Analyst JSON into (P, Q, Omega) with signal disagreement mapped directly to Omega shrinkage.',
    language: 'python',
    code: `"""Layer 2: Qualitative NLP View Engine with Disagreement -> Omega Shrinkage."""
import numpy as np


def build_bl_views(
    active_docs: list[dict],
    tickers: list[str],
    pi_k: np.ndarray,
    sigma_k: np.ndarray,
    tau: float = 0.05,
    disagreement_lambda: float = 4.5,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """
    Map point-in-time scored documents (filtered strictly by filing_date <= rebalance_date)
    into Black-Litterman matrices (P, Q, Omega).
    High disagreement between leadership MD&A and analysts inflates Omega_ii -> shrinks to Pi_k.
    """
    n_assets = len(tickers)
    P_rows, Q_vals, omega_diag = [], [], []

    for i, tk in enumerate(tickers):
        tk_docs = [d for d in active_docs if d["ticker"] == tk]
        if not tk_docs:
            continue

        lead = [d["sentiment_score"] for d in tk_docs if d["stream"] == "Leadership"]
        analyst = [d["sentiment_score"] for d in tk_docs if d["stream"] == "Analyst"]
        scores = [s for s in (lead[:1] + analyst[:1])]
        if not scores:
            continue

        composite = float(np.mean(scores))
        # Disagreement = cross-stream spread + average hedging index
        spread = abs(lead[0] - analyst[0]) / 2.0 if (lead and analyst) else 0.15
        hedging = float(np.mean([d.get("hedging_index", 0.25) for d in tk_docs]))
        disagreement = min(1.0, 1.15 * spread + 0.40 * hedging)

        p_row = np.zeros(n_assets)
        p_row[i] = 1.0
        q_i = pi_k[i] + composite * 0.095

        base_var = tau * float(p_row @ sigma_k @ p_row)
        omega_ii = base_var * (0.35 + disagreement_lambda * (disagreement + disagreement ** 2))

        P_rows.append(p_row)
        Q_vals.append(q_i)
        omega_diag.append(omega_ii)

    if not P_rows:
        return np.zeros((0, n_assets)), np.zeros(0), np.zeros((0, 0))

    return np.vstack(P_rows), np.array(Q_vals), np.diag(omega_diag)`,
  },
  {
    id: 'bl_optimizer',
    filename: 'src/bl_optimizer.py',
    milestone: 'Jan 4 – Jan 6 · Layer 3 Optimizer',
    summary: 'Exact Black-Litterman posterior + cvxpy regime-conditional solver switching between MVO (Bull/Trans) and 95% CVaR Minimization (Stress).',
    language: 'python',
    code: `"""Layer 3: Regime-Conditional Black-Litterman & CVaR Optimizer (cvxpy)."""
import numpy as np
import cvxpy as cp


def black_litterman_posterior(
    pi_k: np.ndarray,
    sigma_k: np.ndarray,
    P: np.ndarray,
    Q: np.ndarray,
    Omega: np.ndarray,
    tau: float = 0.05,
) -> tuple[np.ndarray, np.ndarray]:
    if P.shape[0] == 0:
        return pi_k.copy(), (1.0 + tau) * sigma_k
    tau_sig_inv = np.linalg.inv(tau * sigma_k + 1e-7 * np.eye(len(pi_k)))
    omega_inv = np.linalg.inv(Omega + 1e-7 * np.eye(Omega.shape[0]))
    M = np.linalg.inv(tau_sig_inv + P.T @ omega_inv @ P)
    mu_bl = M @ (tau_sig_inv @ pi_k + P.T @ omega_inv @ Q)
    sigma_bl = sigma_k + M
    return mu_bl, sigma_bl


def solve_regime_portfolio(
    mu: np.ndarray,
    sigma: np.ndarray,
    hist_returns: np.ndarray,
    w_prev: np.ndarray,
    is_stress: bool,
    defensive_idx: list[int],
    delta: float = 2.5,
    turnover_penalty: float = 0.015,
) -> np.ndarray:
    n = len(mu)
    w = cp.Variable(n)
    constraints = [cp.sum(w) == 1, w >= 0]

    if not is_stress:
        # Bull / Transitional: Maximize Mean-Variance Utility minus L1 turnover penalty
        constraints.append(w <= 0.20)
        obj = cp.Maximize(
            mu @ w - 0.5 * delta * cp.quad_form(w, sigma) - turnover_penalty * cp.norm1(w - w_prev)
        )
    else:
        # High-Vol Stress: Rockafellar-Uryasev 95% CVaR Minimization + Defensive Floor
        T = hist_returns.shape[0]
        alpha = 0.95
        z = cp.Variable()
        u = cp.Variable(T, nonneg=True)
        losses = -(hist_returns @ w)
        cvar = z + (1.0 / ((1.0 - alpha) * T)) * cp.sum(u)

        max_caps = np.full(n, 0.10)
        for idx in defensive_idx:
            max_caps[idx] = 0.45  # Allow TLT & GLD defensive rotation

        constraints += [
            u >= losses - z,
            w <= max_caps,
            cp.sum(w[defensive_idx]) >= 0.42,  # Defensive Treasury + Gold floor
        ]
        obj = cp.Minimize(cvar + 0.15 * cp.quad_form(w, sigma) - 0.10 * (mu @ w) + 0.008 * cp.norm1(w - w_prev))

    prob = cp.Problem(obj, constraints)
    prob.solve(solver=cp.ECOS)
    return np.clip(w.value, 0.0, 1.0)`,
  },
];
