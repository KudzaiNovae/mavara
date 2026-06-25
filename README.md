# Telltale

**A no-lab screen for heavy menstrual bleeding and iron deficiency risk.**
THRIVE 2026 submission, Prompt A: Measurement at the Margins.

Telltale takes a woman or a frontline health worker through a two minute screen and returns a clear risk level for heavy menstrual bleeding and for iron deficiency, plus a referral decision. It needs no laboratory, runs on a basic phone, works offline, and keeps every answer on the device.

---

## What it does

The screen has two clinical modules and a model.

**Bleeding.** Uses the ACOG and FIGO signs of heavy menstrual bleeding and weights the two strongest non lab predictors from the literature, large clots and changing protection more often than hourly. An optional PBAC pictorial blood loss chart gives a quantified score against the clinical threshold of 100, which corresponds to blood loss above 80 mL.

**Iron.** Screens symptoms, weights pica and visible pallor most heavily, and runs a guided conjunctival and palmar pallor check the way low resource anaemia screening does. Because heavy bleeding drives iron loss, a high bleeding result raises the iron tier.

**Model.** A logistic regression trained on NHANES survey data adds a population calibrated iron deficiency estimate from age, reproductive status, diet and the bleeding result. It is exported as plain coefficients so it scores on the device with no server and no ML runtime.

Two safety questions force urgent referral regardless of score. The result screen shows how every number was reached.

---

## Screens

| Intro | Bleeding | Iron and pale check | Result |
|---|---|---|---|
| ![intro](docs/screenshots/01-intro.png) | ![bleeding](docs/screenshots/02-bleeding.png) | ![iron](docs/screenshots/03-iron.png) | ![result](docs/screenshots/04-results.png) |

---

## Run the app

```bash
npm install
npm run dev
```

Open the printed local URL. The app is a single React component in `src/App.jsx` with a small utility stylesheet. Drop it into any React host, or build with `npm run build` and deploy the `dist` folder to Vercel, Netlify, or GitHub Pages.

## Run the model

```bash
pip install -r requirements.txt
cd model
python nhanes_iron_pipeline.py        # trains, evaluates, exports the model
jupyter notebook THRIVE_iron_model.ipynb   # the full walkthrough
```

This produces `thrive_iron_model.json` and `thrive_iron_model.js`. The coefficient block embedded in `src/App.jsx` can be replaced with the new values to update the in app estimate.

### Use real NHANES data

The repo runs out of the box on a synthetic NHANES shaped cohort so the pipeline is reproducible without a download. To use genuine data:

1. Download the NHANES public files from the CDC into `model/nhanes_raw/`:
   `DEMO`, `RHQ`, `FERTIN`, `CBC`, `DR1TOT`, `BMX` (XPT format).
2. Set `USE_REAL = True` at the top of `nhanes_iron_pipeline.py`.
3. Rerun the pipeline and paste the refreshed weights into `src/App.jsx`.

Target: serum ferritin below 15 ug/L, the WHO iron deficiency threshold for women. NHANES carries weak menstrual heaviness variables, so the app's bleeding screen supplies that signal while the model contributes the demographic, reproductive and dietary prior.

---

## Model results

Figures from the reproducible demo run on the synthetic cohort. Numbers are illustrative until the pipeline is refitted on real NHANES.

| Metric | Value |
|---|---|
| ROC AUC | 0.73 |
| PR AUC | 0.57 |
| Brier score | 0.21 |
| Prevalence | 0.32 |
| Sensitivity at screening cutoff | 0.85 |
| Specificity at screening cutoff | 0.40 |

The cutoff is chosen to keep sensitivity at or above 0.85, since a screen should miss few true cases. Exported coefficients reproduce scikit-learn probabilities to machine precision.

![curves](docs/figures/model_eval_curves.png)

---

## Privacy and ethics

Telltale collects no names and no identifiers. All processing happens on the device, nothing is transmitted or stored on a server, and the model runs locally as plain coefficients. The tool is a screening aid, not a diagnosis. It frames every result as support for a referral decision and escalates clear danger signs to urgent referral. The model is calibrated on a United States survey, so thresholds should be reviewed or refitted against local data, and the clinical cutoffs should be checked by a qualified clinician before field use.

---

## Structure

```
src/App.jsx                  the screening app (single component)
src/main.jsx, util.css       Vite entry and minimal utilities
model/nhanes_iron_pipeline.py    load, train, evaluate, export
model/THRIVE_iron_model.ipynb    full walkthrough
model/thrive_iron_model.json/.js exported on-device model
docs/screenshots, docs/figures   images
```

## Disclaimer

This project is a screening aid for educational and field triage support. It does not diagnose any condition and does not replace assessment by a qualified clinician.
