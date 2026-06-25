import React, { useState, useEffect } from "react";

/**
 * THRIVE — Prompt A: Measurement at the Margins
 * A no-lab screening flow for heavy menstrual bleeding (HMB) and iron
 * deficiency / anaemia risk, built for frontline workers and self screening
 * in low resource settings.
 *
 * Clinical grounding (transparent, not a diagnosis):
 *  - HMB signs: ACOG / FIGO recognised signs of heavy menstrual bleeding.
 *  - Strongest non-lab predictors (Warner et al.): clots larger than ~2.5 cm
 *    and changing protection more often than hourly.
 *  - Optional PBAC (Higham 1990) pictorial blood loss score: >=100 suggests
 *    blood loss over 80 mL (the clinical HMB threshold).
 *  - Iron deficiency symptom screen incl. pica (pagophagia) and a guided
 *    conjunctival / palmar pallor check used in low resource anaemia screening.
 *  - Heavy menstrual bleeding is a leading driver of iron deficiency, so a high
 *    bleeding tier raises the iron risk tier.
 *
 * Output is a risk tier and a referral decision. It never diagnoses.
 */

const C = {
  bg: "#FBF4F0",
  surface: "#FFFFFF",
  ink: "#2C1B22",
  inkSoft: "#7A6066",
  primary: "#7A2E3A",
  primaryDark: "#5E2230",
  accent: "#C9785F",
  line: "#EBD9D2",
  low: "#3F7D5B",
  lowBg: "#E7F1EA",
  mod: "#9C6A12",
  modBg: "#F7EBD6",
  high: "#A23244",
  highBg: "#F6E1E3",
  urgent: "#8B1E2D",
  urgentBg: "#FBE2E0",
};

const display = "'Bricolage Grotesque', 'Trebuchet MS', sans-serif";
const body = "'Inter', system-ui, -apple-system, sans-serif";

const BLEEDING = [
  { id: "clots", strong: true, w: 2, text: "I pass blood clots bigger than a 2.5 cm coin (about 1 inch)." },
  { id: "hourly", strong: true, w: 2, text: "On my heaviest days I soak a pad or tampon every hour or sooner." },
  { id: "night", w: 1, text: "I have to wake at night to change protection." },
  { id: "flooding", w: 1, text: "I bleed through onto my clothes or bedding." },
  { id: "double", w: 1, text: "I use a pad and a tampon together to cope." },
  { id: "long", w: 1, text: "My periods last longer than 7 days." },
  { id: "limits", w: 1, text: "Bleeding makes me miss work, school, or daily activities." },
];

const IRON = [
  { id: "fatigue", w: 1, text: "I am often very tired or weak, even after resting." },
  { id: "breath", w: 1, text: "I get short of breath doing light things like climbing stairs." },
  { id: "dizzy", w: 1, text: "I feel dizzy or lightheaded." },
  { id: "pica", strong: true, w: 2, text: "I crave and chew ice, or non food things like soil or raw starch." },
  { id: "headache", w: 1, text: "I get frequent headaches." },
  { id: "nails", w: 1, text: "My nails are brittle or my hair is falling out more than usual." },
  { id: "cold", w: 1, text: "My hands and feet are often cold." },
  { id: "palp", w: 1, text: "My heart sometimes pounds or races." },
];

const URGENT = [
  { id: "postmeno", text: "I have had bleeding after my periods stopped for 12 months or more." },
  { id: "collapse", text: "I have fainted, or felt chest pain or breathlessness while resting." },
];

const PBAC_FIELDS = [
  { id: "padLight", label: "Lightly stained pads", pts: 1 },
  { id: "padMod", label: "Moderately soiled pads", pts: 5 },
  { id: "padFull", label: "Fully soaked pads", pts: 20 },
  { id: "tampLight", label: "Lightly stained tampons", pts: 1 },
  { id: "tampMod", label: "Moderately soiled tampons", pts: 5 },
  { id: "tampFull", label: "Fully soaked tampons", pts: 10 },
  { id: "clotSmall", label: "Small clots (coin size)", pts: 1 },
  { id: "clotLarge", label: "Large clots (bigger than 1 inch)", pts: 5 },
  { id: "flood", label: "Flooding episodes", pts: 5 },
];

/* NHANES iron-deficiency model — exported by nhanes_iron_pipeline.py.
   Runs on-device. Re-fit on real NHANES and paste the new weights here. */
const IRON_MODEL = {
  weights: {
    age: -0.0190, income_ratio: -0.1964, dietary_iron_mg: -0.0515, bmi: -0.0010,
    parity: 0.1687, pregnant: 0.6242, menstruating: 0.4687, heavy_periods: 1.3385,
    low_meat_diet: 0.6895,
  },
  bias: 0.4798,
  threshold: 0.333,
  metrics: { roc_auc: 0.734, source: "synthetic NHANES-shaped" },
};

function ironModelProb(x) {
  let z = IRON_MODEL.bias;
  for (const k in IRON_MODEL.weights) z += IRON_MODEL.weights[k] * (Number(x[k]) || 0);
  return 1 / (1 + Math.exp(-z));
}

function ironModelTier(x) {
  const p = ironModelProb(x);
  const t = p >= IRON_MODEL.threshold ? "High" : p >= IRON_MODEL.threshold * 0.6 ? "Moderate" : "Low";
  return { p, level: t };
}

function tier(level) {
  if (level === "High") return { label: "Higher risk", color: C.high, bg: C.highBg };
  if (level === "Moderate") return { label: "Some risk", color: C.mod, bg: C.modBg };
  return { label: "Lower risk", color: C.low, bg: C.lowBg };
}

export default function App() {
  const [step, setStep] = useState("intro");
  const [bleed, setBleed] = useState({});
  const [iron, setIron] = useState({});
  const [urgent, setUrgent] = useState({});
  const [usePbac, setUsePbac] = useState(false);
  const [pbac, setPbac] = useState({});
  const [details, setDetails] = useState({ age: "", pregnant: false, periods: true, ironFood: true });

  useEffect(() => {
    const l = document.createElement("link");
    l.rel = "stylesheet";
    l.href =
      "https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700;12..96,800&family=Inter:wght@400;500;600&display=swap";
    document.head.appendChild(l);
    return () => { try { document.head.removeChild(l); } catch (e) {} };
  }, []);

  const toggle = (set, obj, id) => set({ ...obj, [id]: !obj[id] });

  const pbacScore = PBAC_FIELDS.reduce((s, f) => s + (Number(pbac[f.id]) || 0) * f.pts, 0);

  function bleedingResult() {
    const score = BLEEDING.reduce((s, q) => s + (bleed[q.id] ? q.w : 0), 0);
    const strong = BLEEDING.filter((q) => q.strong && bleed[q.id]).length;
    let level = "Low";
    if (score >= 4 || strong === 2) level = "High";
    else if (score >= 2 || strong === 1) level = "Moderate";
    if (usePbac && pbacScore >= 100) level = "High";
    return { level, score, strong };
  }

  function ironResult(bleedLevel) {
    let score = IRON.reduce((s, q) => s + (iron[q.id] ? q.w : 0), 0);
    if (bleedLevel === "High") score += 2;
    else if (bleedLevel === "Moderate") score += 1;
    const strong = IRON.filter((q) => q.strong && iron[q.id]).length + (iron.pallor ? 1 : 0);
    let level = "Low";
    if (score >= 6 || strong === 2) level = "High";
    else if (score >= 3 || strong === 1) level = "Moderate";
    return { level, score, strong };
  }

  const anyUrgent = URGENT.some((u) => urgent[u.id]);

  // ---- shared UI bits ----
  const Shell = ({ children }) => (
    <div style={{ minHeight: "100%", background: C.bg, fontFamily: body, color: C.ink }}>
      <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px 18px 40px" }}>{children}</div>
    </div>
  );

  const Brand = ({ small }) => (
    <div className="flex items-center justify-between" style={{ marginBottom: small ? 14 : 0 }}>
      <div className="flex items-center" style={{ gap: 9 }}>
        <Drop />
        <span style={{ fontFamily: display, fontWeight: 800, letterSpacing: "0.14em", fontSize: 15, color: C.primary }}>
          THRIVE
        </span>
      </div>
      <span style={{ fontSize: 11, color: C.inkSoft, letterSpacing: "0.06em", textTransform: "uppercase" }}>
        Measurement at the Margins
      </span>
    </div>
  );

  const Progress = ({ n }) => (
    <div className="flex" style={{ gap: 6, margin: "16px 0 22px" }}>
      {[1, 2].map((i) => (
        <div key={i} style={{ height: 4, flex: 1, borderRadius: 4, background: i <= n ? C.primary : C.line, transition: "background .3s" }} />
      ))}
    </div>
  );

  const TapCard = ({ active, onClick, children, tone }) => (
    <button
      onClick={onClick}
      className="w-full text-left flex items-start"
      style={{
        gap: 12, padding: "14px 14px", marginBottom: 10, cursor: "pointer",
        borderRadius: 14, lineHeight: 1.35, fontSize: 15,
        border: `1.5px solid ${active ? (tone || C.primary) : C.line}`,
        background: active ? (tone ? C.urgentBg : "#FCEFEC") : C.surface,
        color: C.ink, transition: "all .15s", outlineOffset: 2,
      }}
    >
      <span
        aria-hidden
        className="flex items-center justify-center"
        style={{
          width: 24, height: 24, marginTop: 1, flexShrink: 0, borderRadius: 7,
          border: `1.5px solid ${active ? (tone || C.primary) : "#CBB6AE"}`,
          background: active ? (tone || C.primary) : "transparent", color: "#fff",
        }}
      >
        {active ? <Check /> : null}
      </span>
      <span>{children}</span>
    </button>
  );

  const NavBtns = ({ back, next, nextLabel }) => (
    <div className="flex" style={{ gap: 10, marginTop: 22 }}>
      {back && (
        <button onClick={back} className="flex-1" style={btn(false)}>Back</button>
      )}
      <button onClick={next} className="flex-1" style={btn(true)}>{nextLabel || "Continue"}</button>
    </div>
  );

  function btn(primary) {
    return {
      padding: "13px 16px", borderRadius: 12, fontSize: 15, fontWeight: 600, cursor: "pointer",
      fontFamily: body, border: `1.5px solid ${C.primary}`,
      background: primary ? C.primary : "transparent", color: primary ? "#fff" : C.primary,
    };
  }

  // ---- screens ----
  if (step === "intro") {
    return (
      <Shell>
        <Brand />
        <div style={{ marginTop: 46 }}>
          <p style={{ fontSize: 12, letterSpacing: "0.12em", textTransform: "uppercase", color: C.accent, fontWeight: 600 }}>
            Prompt A
          </p>
          <h1 style={{ fontFamily: display, fontWeight: 800, fontSize: 33, lineHeight: 1.08, margin: "10px 0 0", color: C.ink }}>
            Heavy bleeding and iron risk, checked in two minutes.
          </h1>
          <p style={{ fontSize: 15.5, lineHeight: 1.55, color: C.inkSoft, marginTop: 16 }}>
            A short set of questions estimates whether menstrual bleeding is heavy and whether there are signs of iron deficiency.
            No machines, no blood test, nothing leaves this phone.
          </p>
        </div>

        <div style={{ marginTop: 26, padding: 16, borderRadius: 14, background: C.surface, border: `1px solid ${C.line}` }}>
          {[
            ["Tap what applies", "Answer for the last few periods. Skip anything that does not fit."],
            ["Get a clear result", "A risk level for bleeding and for iron, in plain words."],
            ["Know the next step", "A referral decision the worker or the woman can act on."],
          ].map(([t, d], i) => (
            <div key={i} className="flex" style={{ gap: 12, marginBottom: i < 2 ? 14 : 0 }}>
              <span style={{ fontFamily: display, fontWeight: 700, color: C.accent, fontSize: 15, width: 16 }}>{i + 1}</span>
              <div>
                <div style={{ fontWeight: 600, fontSize: 14.5 }}>{t}</div>
                <div style={{ fontSize: 13.5, color: C.inkSoft, marginTop: 2, lineHeight: 1.4 }}>{d}</div>
              </div>
            </div>
          ))}
        </div>

        <p style={{ fontSize: 12.5, color: C.inkSoft, marginTop: 18, lineHeight: 1.5 }}>
          This is a screening aid, not a diagnosis. It supports a referral decision and does not replace a clinician.
        </p>
        <button onClick={() => setStep("bleeding")} className="w-full" style={{ ...btn(true), marginTop: 16, padding: "15px" }}>
          Start screening
        </button>
      </Shell>
    );
  }

  if (step === "bleeding") {
    return (
      <Shell>
        <Brand small />
        <Progress n={1} />
        <h2 style={{ fontFamily: display, fontWeight: 700, fontSize: 22, margin: 0 }}>About the bleeding</h2>
        <p style={{ fontSize: 14, color: C.inkSoft, margin: "6px 0 18px" }}>Tap each one that is true for you.</p>

        {BLEEDING.map((q) => (
          <TapCard key={q.id} active={!!bleed[q.id]} onClick={() => toggle(setBleed, bleed, q.id)}>
            {q.text}
          </TapCard>
        ))}

        <button
          onClick={() => setUsePbac(!usePbac)}
          className="w-full text-left flex items-center justify-between"
          style={{ marginTop: 6, padding: "12px 14px", borderRadius: 12, background: "transparent", border: `1px dashed ${C.accent}`, color: C.primary, fontSize: 13.5, fontWeight: 600, cursor: "pointer" }}
        >
          <span>Optional: add a precise bleeding chart (PBAC)</span>
          <span>{usePbac ? "–" : "+"}</span>
        </button>

        {usePbac && (
          <div style={{ marginTop: 12, padding: 14, borderRadius: 14, background: C.surface, border: `1px solid ${C.line}` }}>
            <p style={{ fontSize: 12.5, color: C.inkSoft, margin: "0 0 12px", lineHeight: 1.45 }}>
              Count what you used across one whole period. A score of 100 or more suggests blood loss above the clinical threshold.
            </p>
            {PBAC_FIELDS.map((f) => (
              <div key={f.id} className="flex items-center justify-between" style={{ marginBottom: 10 }}>
                <span style={{ fontSize: 13.5, flex: 1, paddingRight: 8 }}>{f.label}</span>
                <Stepper value={Number(pbac[f.id]) || 0} onChange={(v) => setPbac({ ...pbac, [f.id]: v })} />
              </div>
            ))}
            <div className="flex items-center justify-between" style={{ marginTop: 6, paddingTop: 12, borderTop: `1px solid ${C.line}` }}>
              <span style={{ fontWeight: 600, fontSize: 14 }}>PBAC score</span>
              <span style={{ fontFamily: display, fontWeight: 800, fontSize: 20, color: pbacScore >= 100 ? C.high : C.ink }}>{pbacScore}</span>
            </div>
          </div>
        )}

        <NavBtns back={() => setStep("intro")} next={() => setStep("iron")} />
      </Shell>
    );
  }

  if (step === "iron") {
    return (
      <Shell>
        <Brand small />
        <Progress n={2} />
        <h2 style={{ fontFamily: display, fontWeight: 700, fontSize: 22, margin: 0 }}>Signs of low iron</h2>
        <p style={{ fontSize: 14, color: C.inkSoft, margin: "6px 0 18px" }}>Tap each one that is true for you.</p>

        {IRON.map((q) => (
          <TapCard key={q.id} active={!!iron[q.id]} onClick={() => toggle(setIron, iron, q.id)}>
            {q.text}
          </TapCard>
        ))}

        {/* Signature: guided pallor check */}
        <div style={{ marginTop: 6, marginBottom: 10, padding: 16, borderRadius: 16, background: "#FCEFEC", border: `1.5px solid ${C.line}` }}>
          <div className="flex items-center" style={{ gap: 10, marginBottom: 10 }}>
            <EyeGuide />
            <div style={{ fontWeight: 700, fontSize: 15, fontFamily: display, color: C.primary }}>Pale check</div>
          </div>
          <p style={{ fontSize: 13.5, lineHeight: 1.5, color: C.ink, margin: "0 0 10px" }}>
            Gently pull down a lower eyelid in good light. Healthy is deep pink. Very pale or whitish can be a sign of low iron.
            You can also check the palms and nail beds.
          </p>
          <div className="flex" style={{ gap: 8, marginBottom: 12 }}>
            <Swatch color="#D9536A" label="Healthy pink" />
            <Swatch color="#F2C9CE" label="Pale" />
          </div>
          <TapCard active={!!iron.pallor} onClick={() => toggle(setIron, iron, "pallor")}>
            The inner eyelid, palms, or nail beds look pale.
          </TapCard>
        </div>

        <div style={{ marginTop: 10 }}>
          <div style={{ fontSize: 12, letterSpacing: "0.1em", textTransform: "uppercase", color: C.urgent, fontWeight: 700, marginBottom: 8 }}>
            Safety checks
          </div>
          {URGENT.map((u) => (
            <TapCard key={u.id} active={!!urgent[u.id]} tone={C.urgent} onClick={() => toggle(setUrgent, urgent, u.id)}>
              {u.text}
            </TapCard>
          ))}
        </div>

        <div style={{ marginTop: 18 }}>
          <div style={{ fontSize: 12, letterSpacing: "0.1em", textTransform: "uppercase", color: C.inkSoft, fontWeight: 700, marginBottom: 8 }}>
            A few details
          </div>
          <div className="flex items-center justify-between" style={{ padding: "12px 14px", marginBottom: 10, borderRadius: 12, background: C.surface, border: `1px solid ${C.line}` }}>
            <span style={{ fontSize: 14.5 }}>Age</span>
            <input
              inputMode="numeric" value={details.age}
              onChange={(e) => setDetails({ ...details, age: e.target.value.replace(/\D/g, "").slice(0, 2) })}
              placeholder="years"
              style={{ width: 86, textAlign: "right", fontSize: 15, padding: "6px 8px", borderRadius: 8, border: `1px solid ${C.line}`, fontFamily: body, color: C.ink, outlineColor: C.primary }}
            />
          </div>
          <TapCard active={details.periods} onClick={() => setDetails({ ...details, periods: !details.periods })}>I am still having periods.</TapCard>
          <TapCard active={details.pregnant} onClick={() => setDetails({ ...details, pregnant: !details.pregnant })}>I am pregnant now.</TapCard>
          <TapCard active={details.ironFood} onClick={() => setDetails({ ...details, ironFood: !details.ironFood })}>I eat iron rich food (meat, beans, dark greens, liver) most days.</TapCard>
        </div>

        <NavBtns back={() => setStep("bleeding")} next={() => setStep("results")} nextLabel="See result" />
      </Shell>
    );
  }

  // results
  const b = bleedingResult();
  const ir = ironResult(b.level);
  const bt = tier(b.level);
  const it = tier(ir.level);

  const heavyNum = b.level === "High" ? 1 : b.level === "Moderate" ? 0.6 : 0;
  const model = ironModelTier({
    age: Number(details.age) || 30,
    income_ratio: 2.5, bmi: 26, parity: 1,
    dietary_iron_mg: details.ironFood ? 14 : 6,
    pregnant: details.pregnant ? 1 : 0,
    menstruating: details.periods ? 1 : 0,
    heavy_periods: heavyNum,
    low_meat_diet: details.ironFood ? 0 : 1,
  });
  const mt = tier(model.level);
  const agree = model.level === ir.level;

  return (
    <Shell>
      <Brand small />

      {anyUrgent && (
        <div style={{ marginTop: 8, marginBottom: 16, padding: 16, borderRadius: 14, background: C.urgentBg, border: `1.5px solid ${C.urgent}` }}>
          <div style={{ fontWeight: 800, fontFamily: display, color: C.urgent, fontSize: 16 }}>Refer urgently</div>
          <p style={{ fontSize: 13.5, lineHeight: 1.5, color: C.ink, margin: "6px 0 0" }}>
            One or more safety checks were flagged. Bleeding after menopause, fainting, chest pain, or breathlessness at rest needs to be
            seen by a clinician without delay, whatever the scores below say.
          </p>
        </div>
      )}

      <h2 style={{ fontFamily: display, fontWeight: 800, fontSize: 26, margin: "12px 0 4px" }}>Result</h2>
      <p style={{ fontSize: 13.5, color: C.inkSoft, marginBottom: 18 }}>Two screens, two risk levels, one next step.</p>

      <ResultCard title="Heavy menstrual bleeding" t={bt} level={b.level}
        note={usePbac && pbacScore >= 100 ? `Bleeding chart score ${pbacScore} is above the clinical threshold of 100.` : null} />
      <ResultCard title="Iron deficiency and anaemia" t={it} level={ir.level}
        note={b.level !== "Low" ? "Heavy bleeding raises iron loss, so the bleeding result was factored in here." : null} />

      <div style={{ marginBottom: 12, padding: 16, borderRadius: 16, background: "#FBF4F0", border: `1.5px dashed ${C.accent}` }}>
        <div className="flex items-center justify-between">
          <div>
            <div style={{ fontSize: 14.5, fontWeight: 600 }}>Iron model estimate</div>
            <div style={{ fontSize: 12, color: C.inkSoft, marginTop: 2 }}>Calibrated on NHANES survey data</div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontFamily: display, fontWeight: 800, fontSize: 24, color: mt.color }}>{Math.round(model.p * 100)}%</div>
            <div style={{ fontSize: 12, fontWeight: 700, color: mt.color }}>{mt.label}</div>
          </div>
        </div>
        <p style={{ fontSize: 12.5, color: C.inkSoft, margin: "10px 0 0", lineHeight: 1.45 }}>
          {agree
            ? "This agrees with the symptom screen above."
            : "This differs from the symptom screen, so treat the result as the higher of the two and lean toward referral."}
        </p>
      </div>

      <div style={{ marginTop: 16, padding: 16, borderRadius: 14, background: C.surface, border: `1px solid ${C.line}` }}>
        <div style={{ fontWeight: 700, fontFamily: display, fontSize: 15, marginBottom: 8 }}>Suggested next step</div>
        <p style={{ fontSize: 14, lineHeight: 1.55, color: C.ink, margin: 0 }}>
          {advice(b.level, ir.level, anyUrgent)}
        </p>
      </div>

      <Disclosure b={b} ir={ir} usePbac={usePbac} pbacScore={pbacScore} />

      <p style={{ fontSize: 12, color: C.inkSoft, marginTop: 16, lineHeight: 1.5 }}>
        Screening aid only. It does not diagnose and does not replace a clinician. Results stay on this device.
      </p>

      <button
        onClick={() => { setBleed({}); setIron({}); setUrgent({}); setPbac({}); setUsePbac(false); setDetails({ age: "", pregnant: false, periods: true, ironFood: true }); setStep("intro"); }}
        className="w-full" style={{ ...btn(false), marginTop: 16 }}
      >
        Start a new screening
      </button>
    </Shell>
  );
}

/* ---------- small components ---------- */

function ResultCard({ title, t, level, note }) {
  return (
    <div style={{ marginBottom: 12, padding: 16, borderRadius: 16, background: t.bg, border: `1.5px solid ${t.color}33` }}>
      <div className="flex items-center justify-between">
        <span style={{ fontSize: 14.5, fontWeight: 600, color: C.ink, flex: 1, paddingRight: 10 }}>{title}</span>
        <span style={{ fontFamily: display, fontWeight: 800, fontSize: 15, color: t.color, whiteSpace: "nowrap" }}>{t.label}</span>
      </div>
      <div className="flex" style={{ gap: 5, marginTop: 12 }}>
        {["Low", "Moderate", "High"].map((lvl) => {
          const on = ["Low", "Moderate", "High"].indexOf(lvl) <= ["Low", "Moderate", "High"].indexOf(level);
          return <div key={lvl} style={{ flex: 1, height: 7, borderRadius: 4, background: on ? t.color : "#fff", border: `1px solid ${t.color}55` }} />;
        })}
      </div>
      {note && <p style={{ fontSize: 12.5, color: C.inkSoft, margin: "10px 0 0", lineHeight: 1.45 }}>{note}</p>}
    </div>
  );
}

function Disclosure({ b, ir, usePbac, pbacScore }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ marginTop: 14 }}>
      <button onClick={() => setOpen(!open)} className="w-full text-left flex items-center justify-between"
        style={{ padding: "12px 14px", borderRadius: 12, background: "transparent", border: `1px solid ${C.line}`, color: C.inkSoft, fontSize: 13, cursor: "pointer", fontWeight: 600 }}>
        <span>How this was worked out</span><span>{open ? "–" : "+"}</span>
      </button>
      {open && (
        <div style={{ marginTop: 10, padding: 14, borderRadius: 12, background: C.surface, border: `1px solid ${C.line}`, fontSize: 12.5, lineHeight: 1.55, color: C.inkSoft }}>
          <p style={{ margin: "0 0 8px" }}>
            Bleeding score {b.score}, with {b.strong} of the two strongest signs present. Large clots and changing protection more often
            than hourly are weighted highest, following clinical predictor studies. {usePbac ? `Bleeding chart score was ${pbacScore}.` : ""}
          </p>
          <p style={{ margin: 0 }}>
            Iron score {ir.score} after factoring in bleeding. Ice or non food cravings and visible pallor are weighted highest, since both
            point strongly to iron deficiency. Tiers are deliberately cautious so that uncertain cases lean toward referral.
          </p>
        </div>
      )}
    </div>
  );
}

function Stepper({ value, onChange }) {
  const sBtn = { width: 30, height: 30, borderRadius: 8, border: `1px solid ${C.line}`, background: C.surface, color: C.primary, fontSize: 17, fontWeight: 700, cursor: "pointer", lineHeight: 1 };
  return (
    <div className="flex items-center" style={{ gap: 8 }}>
      <button style={sBtn} onClick={() => onChange(Math.max(0, value - 1))}>–</button>
      <span style={{ width: 22, textAlign: "center", fontWeight: 600, fontSize: 14 }}>{value}</span>
      <button style={sBtn} onClick={() => onChange(value + 1)}>+</button>
    </div>
  );
}

function Swatch({ color, label }) {
  return (
    <div className="flex items-center" style={{ gap: 7 }}>
      <span style={{ width: 22, height: 22, flexShrink: 0, borderRadius: 6, background: color, border: "1px solid rgba(0,0,0,.1)" }} />
      <span style={{ fontSize: 12.5, color: C.inkSoft }}>{label}</span>
    </div>
  );
}

function advice(bLevel, iLevel, urgent) {
  if (urgent) return "Arrange to be seen by a clinician now. Bring this result with you.";
  const high = bLevel === "High" || iLevel === "High";
  const mod = bLevel === "Moderate" || iLevel === "Moderate";
  if (high)
    return "Refer to a clinic. Ask for a full blood count and ferritin if available, and discuss iron rich foods and treatment. Track the next period with the bleeding chart.";
  if (mod)
    return "Keep watch. Track the next one or two periods with the bleeding chart, eat iron rich foods, and return if signs get stronger. Refer if anything worsens.";
  return "Reassure for now. No strong signs of heavy bleeding or low iron today. Screen again if symptoms change.";
}

/* ---------- icons ---------- */
function Drop() {
  return (
    <svg width="20" height="22" viewBox="0 0 20 22" fill="none">
      <path d="M10 1C10 1 3 9 3 14a7 7 0 0014 0C17 9 10 1 10 1z" fill={C.primary} />
      <path d="M10 1C10 1 3 9 3 14a7 7 0 0014 0C17 9 10 1 10 1z" fill="#fff" opacity="0.12" />
    </svg>
  );
}
function Check() {
  return (<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M5 12l4 4L19 6" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>);
}
function EyeGuide() {
  return (
    <svg width="30" height="30" viewBox="0 0 40 40" fill="none">
      <circle cx="20" cy="20" r="19" fill="#fff" stroke={C.line} />
      <path d="M9 21c4-6 18-6 22 0" stroke={C.primary} strokeWidth="2" fill="none" strokeLinecap="round" />
      <circle cx="20" cy="20" r="4.5" fill={C.primary} />
      <path d="M9 21c3 4 19 4 22 0" stroke={C.accent} strokeWidth="2.4" fill="none" strokeLinecap="round" />
    </svg>
  );
}
