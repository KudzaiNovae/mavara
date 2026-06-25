"""
THRIVE | Prompt A — NHANES iron deficiency model pipeline
=========================================================

Trains a transparent, low-feature classifier that estimates iron deficiency
risk in menstruating women from variables a frontline worker can collect
without a laboratory. The model is exported as plain logistic-regression
coefficients so it can run on-device inside the THRIVE screening app, with no
server and no data leaving the phone.

WHY THIS EXISTS
---------------
The screening app already scores heavy menstrual bleeding and iron signs with
validated clinical proxies (PBAC, ACOG/FIGO signs, pica, conjunctival pallor).
This pipeline adds a population-calibrated prior: a model fitted on real
national survey data that maps a woman's age, reproductive status, dietary iron
and socioeconomic context to the probability that her ferritin is below the
iron-deficiency threshold. It turns "we used validated proxies" into "and we
checked them against a national dataset".

DATA (real run)
---------------
US NHANES public files (download from the CDC and place under ./nhanes_raw/):
  DEMO_*    demographics : RIDAGEYR age, RIAGENDR sex, RIDEXPRG pregnancy,
                           INDFMPIR income-to-poverty ratio, RIDRETH3 race/eth
  RHQ_*     reproductive : RHQ031 regular periods, RHD043/RHQ recent period
  FERTIN_*  ferritin     : LBXFER serum ferritin (ug/L)   <-- target source
  CBC_*     blood count  : LBXHGB haemoglobin (g/dL)      <-- for IDA flag
  DR1TOT_*  day-1 diet   : DR1TIRON dietary iron (mg)
Merge on SEQN. Restrict to women aged 12-55.

TARGET
------
Iron deficiency  : ferritin < 15 ug/L  (WHO threshold for women)
Iron-def anaemia : ferritin < 15  AND  haemoglobin < 12 g/dL (non-pregnant)
We model iron deficiency (the upstream, more prevalent condition the screen
is meant to catch early).

NOTE ON MENSTRUAL HEAVINESS
---------------------------
NHANES carries weak menstrual-heaviness variables, so heaviness stays the job
of the app's bleeding screen. The NHANES model contributes the demographic,
reproductive and dietary prior. A `heavy_periods` feature is included so that,
on datasets that do carry it (or the app's own bleeding tier), the signal is
used. On the synthetic demo it is present and informative.

If the raw files are absent, the pipeline builds a synthetic NHANES-shaped
dataset with realistic relationships so the whole thing runs end to end. Set
USE_REAL = True after downloading to switch to the genuine data.
"""

from __future__ import annotations
import json, os
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler, OneHotEncoder
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import train_test_split
from sklearn.metrics import (roc_auc_score, average_precision_score,
                             roc_curve, precision_recall_curve, confusion_matrix,
                             classification_report, brier_score_loss)
from sklearn.calibration import calibration_curve

RAW_DIR = "nhanes_raw"
USE_REAL = False          # flip to True once NHANES files are in RAW_DIR
FERRITIN_CUTOFF = 15.0    # ug/L, WHO iron-deficiency threshold for women
HB_CUTOFF = 12.0          # g/dL, anaemia threshold (non-pregnant women)
RANDOM_STATE = 42

NUMERIC = ["age", "income_ratio", "dietary_iron_mg", "bmi", "parity"]
BINARY = ["pregnant", "menstruating", "heavy_periods", "low_meat_diet"]
FEATURES = NUMERIC + BINARY


# --------------------------------------------------------------------------- #
# Loading
# --------------------------------------------------------------------------- #
def load_real(raw_dir: str = RAW_DIR) -> pd.DataFrame:
    """Merge the NHANES component files on SEQN and derive the model frame.

    Expects .XPT files in raw_dir. read_sas handles the SAS transport format.
    """
    def rd(name):
        path = os.path.join(raw_dir, name)
        return pd.read_sas(path, format="xport").set_index("SEQN")

    demo = rd("DEMO.XPT")[["RIDAGEYR", "RIAGENDR", "RIDEXPRG", "INDFMPIR"]]
    fer = rd("FERTIN.XPT")[["LBXFER"]]
    cbc = rd("CBC.XPT")[["LBXHGB"]]
    diet = rd("DR1TOT.XPT")[["DR1TIRON"]]
    bmx = rd("BMX.XPT")[["BMXBMI"]]
    rhq = rd("RHQ.XPT")[["RHQ031", "RHD143"]]  # regular periods, ever pregnant proxy

    df = demo.join([fer, cbc, diet, bmx, rhq], how="left").reset_index()
    df = df[df["RIAGENDR"] == 2]                     # women
    df = df[(df["RIDAGEYR"] >= 12) & (df["RIDAGEYR"] <= 55)]

    out = pd.DataFrame({
        "age": df["RIDAGEYR"],
        "income_ratio": df["INDFMPIR"],
        "dietary_iron_mg": df["DR1TIRON"],
        "bmi": df["BMXBMI"],
        "parity": df["RHD143"].fillna(0).clip(0, 10),
        "pregnant": (df["RIDEXPRG"] == 1).astype(int),
        "menstruating": (df["RHQ031"] == 1).astype(int),
        "heavy_periods": 0,            # not reliably in NHANES; supplied by app
        "low_meat_diet": (df["DR1TIRON"] < 10).astype(int),
        "ferritin": df["LBXFER"],
        "haemoglobin": df["LBXHGB"],
    })
    out = out.dropna(subset=["ferritin"])
    return out


def make_synthetic(n: int = 9000, seed: int = RANDOM_STATE) -> pd.DataFrame:
    """NHANES-shaped synthetic cohort with realistic risk relationships.

    Built only to exercise the pipeline when the real files are absent. The
    relationships mirror the literature: heavy bleeding, menstruation, low
    dietary iron, pregnancy and low income raise iron-deficiency risk.
    """
    rng = np.random.default_rng(seed)
    age = rng.integers(12, 56, n)
    menstruating = (rng.random(n) < np.where(age < 51, 0.94, 0.25)).astype(int)
    pregnant = ((rng.random(n) < 0.06) & (age >= 15) & (age <= 45)).astype(int)
    heavy_periods = (menstruating & (rng.random(n) < 0.28)).astype(int)
    income_ratio = np.clip(rng.gamma(2.0, 1.3, n), 0, 5).round(2)
    dietary_iron_mg = np.clip(rng.normal(12, 4.5, n), 1, 35).round(1)
    bmi = np.clip(rng.normal(27, 6, n), 14, 55).round(1)
    parity = np.where(age >= 18, rng.poisson(1.1, n), 0).clip(0, 8)
    low_meat_diet = (dietary_iron_mg < 10).astype(int)

    # latent log-odds of iron deficiency
    z = (-1.05
         + 1.55 * heavy_periods
         + 0.70 * menstruating
         + 1.10 * pregnant
         + 0.85 * low_meat_diet
         - 0.045 * dietary_iron_mg
         - 0.22 * income_ratio
         + 0.16 * parity
         - 0.015 * (age - 30))
    p = 1 / (1 + np.exp(-z))
    iron_def = (rng.random(n) < p).astype(int)

    # ferritin consistent with the latent state
    ferritin = np.where(
        iron_def == 1,
        np.clip(rng.gamma(2.0, 4.0, n), 1, 15),
        np.clip(rng.gamma(6.0, 9.0, n), 15, 250),
    ).round(1)
    haemoglobin = np.clip(
        13.6 - 2.6 * iron_def * rng.random(n) - 0.4 * pregnant + rng.normal(0, 0.6, n),
        7, 16.5).round(1)

    return pd.DataFrame(dict(
        age=age, income_ratio=income_ratio, dietary_iron_mg=dietary_iron_mg,
        bmi=bmi, parity=parity, pregnant=pregnant, menstruating=menstruating,
        heavy_periods=heavy_periods, low_meat_diet=low_meat_diet,
        ferritin=ferritin, haemoglobin=haemoglobin,
    ))


def load_frame() -> tuple[pd.DataFrame, str]:
    if USE_REAL and os.path.isdir(RAW_DIR):
        return load_real(), "NHANES (real)"
    return make_synthetic(), "synthetic NHANES-shaped"


# --------------------------------------------------------------------------- #
# Target + model
# --------------------------------------------------------------------------- #
def add_targets(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    df["iron_deficient"] = (df["ferritin"] < FERRITIN_CUTOFF).astype(int)
    df["iron_def_anaemia"] = (
        (df["ferritin"] < FERRITIN_CUTOFF) & (df["haemoglobin"] < HB_CUTOFF)
    ).astype(int)
    return df


def build_model() -> Pipeline:
    pre = ColumnTransformer([
        ("num", StandardScaler(), NUMERIC),
        ("bin", "passthrough", BINARY),
    ])
    clf = LogisticRegression(max_iter=2000, class_weight="balanced",
                             random_state=RANDOM_STATE)
    return Pipeline([("pre", pre), ("clf", clf)])


def train_eval(df: pd.DataFrame):
    X, y = df[FEATURES], df["iron_deficient"]
    Xtr, Xte, ytr, yte = train_test_split(
        X, y, test_size=0.25, stratify=y, random_state=RANDOM_STATE)
    model = build_model().fit(Xtr, ytr)
    proba = model.predict_proba(Xte)[:, 1]

    metrics = {
        "roc_auc": float(roc_auc_score(yte, proba)),
        "pr_auc": float(average_precision_score(yte, proba)),
        "brier": float(brier_score_loss(yte, proba)),
        "prevalence": float(y.mean()),
        "n_total": int(len(df)),
    }
    return model, (Xte, yte, proba), metrics


def pick_threshold(yte, proba, target_recall: float = 0.85) -> float:
    """Lowest probability cutoff that still catches >= target_recall of cases.

    A screen should miss few true cases, so we favour recall (sensitivity).
    """
    prec, rec, thr = precision_recall_curve(yte, proba)
    ok = np.where(rec[:-1] >= target_recall)[0]
    return float(thr[ok[-1]]) if len(ok) else 0.5


# --------------------------------------------------------------------------- #
# Export for the app (plain coefficients -> on-device scoring)
# --------------------------------------------------------------------------- #
def export_model(model: Pipeline, metrics: dict, threshold: float,
                 source: str, out_json="thrive_iron_model.json",
                 out_js="thrive_iron_model.js"):
    """Flatten the standardiser + logistic layer into raw weights on the
    original feature scale, so the app needs no ML runtime."""
    pre = model.named_steps["pre"]
    clf = model.named_steps["clf"]
    scaler = pre.named_transformers_["num"]

    coef = clf.coef_[0]
    intercept = float(clf.intercept_[0])

    weights, bias = {}, intercept
    # numeric features were standardised: w*(x-mean)/std -> fold into raw scale
    for i, f in enumerate(NUMERIC):
        mean, std = float(scaler.mean_[i]), float(scaler.scale_[i])
        w = float(coef[i]) / std
        weights[f] = w
        bias -= w * mean
    # binary features passed through untouched
    for j, f in enumerate(BINARY):
        weights[f] = float(coef[len(NUMERIC) + j])

    spec = {
        "name": "thrive_iron_deficiency_logreg",
        "source": source,
        "target": f"ferritin < {FERRITIN_CUTOFF} ug/L",
        "features": FEATURES,
        "weights": weights,
        "bias": bias,
        "threshold": threshold,
        "metrics": metrics,
        "predict": "p = 1 / (1 + exp(-(bias + sum(w_f * x_f))))",
    }
    with open(out_json, "w") as f:
        json.dump(spec, f, indent=2)

    js = (
        "// Auto-generated by nhanes_iron_pipeline.py — on-device iron risk.\n"
        "// Inputs use the same names as the app's collected fields.\n"
        f"export const IRON_MODEL = {json.dumps(spec, indent=2)};\n\n"
        "export function ironModelProbability(x) {\n"
        "  const m = IRON_MODEL;\n"
        "  let z = m.bias;\n"
        "  for (const f of m.features) z += (m.weights[f] || 0) * (Number(x[f]) || 0);\n"
        "  return 1 / (1 + Math.exp(-z));\n"
        "}\n\n"
        "export function ironModelTier(x) {\n"
        "  const p = ironModelProbability(x);\n"
        "  if (p >= IRON_MODEL.threshold) return { p, tier: 'High' };\n"
        "  if (p >= IRON_MODEL.threshold * 0.6) return { p, tier: 'Moderate' };\n"
        "  return { p, tier: 'Low' };\n"
        "}\n"
    )
    with open(out_js, "w") as f:
        f.write(js)
    return spec


if __name__ == "__main__":
    frame, source = load_frame()
    frame = add_targets(frame)
    model, (Xte, yte, proba), metrics = train_eval(frame)
    thr = pick_threshold(yte, proba)
    spec = export_model(model, metrics, thr, source)
    print(f"source: {source}")
    print(f"n={metrics['n_total']}  prevalence={metrics['prevalence']:.3f}")
    print(f"ROC AUC={metrics['roc_auc']:.3f}  PR AUC={metrics['pr_auc']:.3f}  "
          f"Brier={metrics['brier']:.3f}")
    print(f"screening threshold (recall>=0.85): p>={thr:.3f}")
    print("exported: thrive_iron_model.json, thrive_iron_model.js")
