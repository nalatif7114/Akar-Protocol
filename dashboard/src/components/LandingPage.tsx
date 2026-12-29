import { lazy, Suspense, useState } from "react";
import type { GeoPreviewPreset } from "./HeroScene3D";
import "./LandingPage.css";

const HeroScene3D = lazy(() => import("./HeroScene3D"));

type AppTab = "ledger" | "escrow" | "audit" | "impact";
type RiskTierId = "low" | "medium" | "high";

export interface LandingLiveMetrics {
  configured: boolean;
  chainId: number | null;
  deposited: string | null;
  escrowed: string | null;
}

interface LandingPageProps {
  onOpenApp: (tab?: AppTab) => void;
  liveMetrics?: LandingLiveMetrics;
}

const GITHUB_URL = "https://github.com/nalatif7114/Akar-Protocol";
const SECURITY_URL = `${GITHUB_URL}/blob/main/SECURITY.md`;

const GEO_PRESETS: ReadonlyArray<{
  id: GeoPreviewPreset;
  label: string;
  ndviBps: number;
  hotspots: number;
  status: string;
  tone: "ok" | "warn" | "bad";
}> = [
  {
    id: "healthy",
    label: "Healthy",
    ndviBps: 7800,
    hotspots: 0,
    status: "Active",
    tone: "ok",
  },
  {
    id: "degraded",
    label: "Degraded",
    ndviBps: 4300,
    hotspots: 2,
    status: "At Risk",
    tone: "warn",
  },
  {
    id: "fire_hotspot",
    label: "Fire Hotspot",
    ndviBps: 2500,
    hotspots: 4,
    status: "Freeze Triggered",
    tone: "bad",
  },
];

const CONTROLS: ReadonlyArray<{
  code: string;
  problem: string;
  control: string;
  detail: string;
}> = [
  {
    code: "01",
    problem: "Inflated LPJ reports",
    control: "EIP-712 LpjAttestation",
    detail:
      "FastAPI scores submitted expenses against the approved RAB budget, hashes canonical JSON, and signs an attestation scoped to program and milestone.",
  },
  {
    code: "02",
    problem: "Idle funds in stalled programs",
    control: "clawbackExpired",
    detail:
      "If a milestone stays Pending past its deadline or is Rejected after dispute, anyone can return the locked tranche to the sponsor even while paused.",
  },
  {
    code: "03",
    problem: "Double-counted land parcels",
    control: "Unique parcelRoot",
    detail:
      "ImpactRegistry1155 rejects duplicate parcelRoot claims across every program and enforces strictly monotonic observedAt timestamps.",
  },
  {
    code: "04",
    problem: "Post-issuance greenwashing",
    control: "reportAnomalyAndFreeze",
    detail:
      "Anyone can submit a newer GeoAttestation showing NDVI below 3500 bps or more than 2 fire hotspots to permanently halt transfers and retirements.",
  },
];

const RISK_TIERS: Record<
  RiskTierId,
  {
    label: string;
    range: string;
    tone: "ok" | "warn" | "bad";
    summary: string;
    steps: ReadonlyArray<{ title: string; sub: string; active: boolean }>;
  }
> = {
  low: {
    label: "Low Risk",
    range: "0-30",
    tone: "ok",
    summary:
      "Enters the normal ChallengeWindow. Anyone can challenge by posting challengeBond; otherwise finalizeAndPay releases funds to the beneficiary.",
    steps: [
      { title: "submitMilestone", sub: "Valid EIP-712 signature", active: true },
      { title: "Normal Window", sub: "Open to bonded challenge", active: true },
      { title: "finalizeAndPay", sub: "Transfers tranche to SBT holder", active: true },
    ],
  },
  medium: {
    label: "Medium Risk",
    range: "31-70",
    tone: "warn",
    summary:
      "Enters an extended ChallengeWindow and additionally requires explicit sign-off from REVIEWER_ROLE before finalization.",
    steps: [
      { title: "submitMilestone", sub: "Budget deviation flagged", active: true },
      { title: "Extended Window", sub: "Requires approveMediumRisk", active: true },
      { title: "finalizeAndPay", sub: "Only after window expires", active: true },
    ],
  },
  high: {
    label: "High Risk",
    range: "71-100",
    tone: "bad",
    summary:
      "Bypasses the payout window and enters Disputed directly with zero bond locked. REVIEWER_ROLE settles via resolveDispute (rejects to clawbackExpired, reopens Pending, or approves).",
    steps: [
      { title: "submitMilestone", sub: "Out-of-scope or red flags", active: true },
      { title: "Disputed (no bond)", sub: "Locked until review", active: true },
      { title: "resolveDispute", sub: "Approve, reopen, or reject", active: true },
    ],
  },
};

const STACK_ROWS: ReadonlyArray<{
  component: string;
  layer: string;
  detail: string;
}> = [
  {
    component: "MockIDRX",
    layer: "Contract",
    detail: "6-decimal settlement ERC-20 for local Anvil and Base Sepolia runs.",
  },
  {
    component: "BeneficiarySBT",
    layer: "Contract",
    detail: "Non-transferable ERC-721 + ERC-5192 identity (AKAR-SBT), VERIFIER_ROLE mint/revoke.",
  },
  {
    component: "AttestationGate",
    layer: "Contract",
    detail: "EIP-712 verifier (AkarProtocolGate v1) with isolated LPJ/Geo nonces and staleness bounds.",
  },
  {
    component: "GreenCSRVault",
    layer: "Contract",
    detail: "Milestone escrow, risk tiers, dispute resolution, and treasury-isolated bond accounting.",
  },
  {
    component: "ImpactRegistry1155",
    layer: "Contract",
    detail: "ERC-1155 impact certificates with unique parcelRoot and permissionless freeze.",
  },
  {
    component: "ai-auditor",
    layer: "FastAPI :8001",
    detail: "Deterministic heuristic LPJ scorer, optional IndoBERT adapter, EIP-712 LPJ/Geo signer.",
  },
  {
    component: "dashboard",
    layer: "React + Vite",
    detail: "Four-tab ethers v6 interface (#ledger, #escrow, #audit, #impact) with no frontend keys.",
  },
];

function scrollToSection(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
}

export default function LandingPage({ onOpenApp, liveMetrics }: LandingPageProps) {
  const [geoPreset, setGeoPreset] = useState<GeoPreviewPreset>("healthy");
  const [riskTier, setRiskTier] = useState<RiskTierId>("low");

  const activeGeo = GEO_PRESETS.find((g) => g.id === geoPreset) ?? GEO_PRESETS[0];
  const activeTier = RISK_TIERS[riskTier];

  const showLiveVault = Boolean(
    liveMetrics?.configured &&
      liveMetrics.deposited !== null &&
      liveMetrics.escrowed !== null,
  );

  return (
    <div className="akar-lp">
      <header className="akar-lp-header">
        <div className="akar-lp-container akar-lp-header-inner">
          <a
            href="#home"
            className="akar-lp-brand"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          >
            Akar Protocol
          </a>

          <nav className="akar-lp-nav" aria-label="Landing navigation">
            <button
              type="button"
              className="akar-lp-nav-link"
              onClick={() => scrollToSection("controls")}
            >
              Controls
            </button>
            <button
              type="button"
              className="akar-lp-nav-link"
              onClick={() => scrollToSection("risk-flow")}
            >
              Risk Flow
            </button>
            <button
              type="button"
              className="akar-lp-nav-link"
              onClick={() => scrollToSection("stack")}
            >
              Stack
            </button>
            <a
              className="akar-lp-nav-link"
              href={SECURITY_URL}
              target="_blank"
              rel="noreferrer noopener"
            >
              Security
            </a>
            <a
              className="akar-lp-nav-link"
              href={GITHUB_URL}
              target="_blank"
              rel="noreferrer noopener"
            >
              GitHub
            </a>
          </nav>

          <button
            type="button"
            className="akar-lp-btn akar-lp-btn-primary akar-lp-btn-sm"
            onClick={() => onOpenApp("ledger")}
          >
            Open App
          </button>
        </div>
      </header>

      <main>
        <section className="akar-lp-hero">
          <div className="akar-lp-container akar-lp-hero-grid">
            <div className="akar-lp-hero-copy">
              <h1 className="akar-lp-h1">
                Conditional escrow for mangrove CSR, enforced by code.
              </h1>
              <p className="akar-lp-lead">
                Milestone tranches stay locked in{" "}
                <span className="akar-lp-code">GreenCSRVault</span> until expenses pass EIP-712
                verification and clear the challenge window. Issued certificates remain freezable
                on vegetation drop or fire anomalies.
              </p>

              <div className="akar-lp-cta-row">
                <button
                  type="button"
                  className="akar-lp-btn akar-lp-btn-primary"
                  onClick={() => onOpenApp("ledger")}
                >
                  Open App
                </button>
                <a
                  className="akar-lp-btn akar-lp-btn-ghost"
                  href={SECURITY_URL}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  Read SECURITY.md
                </a>
              </div>

              <div className="akar-lp-spec-row">
                {showLiveVault ? (
                  <>
                    <div className="akar-lp-spec-item">
                      <span className="akar-lp-spec-label">Deposited</span>
                      <span className="akar-lp-spec-value akar-lp-nums">
                        {liveMetrics?.deposited} IDRX
                      </span>
                    </div>
                    <div className="akar-lp-spec-item">
                      <span className="akar-lp-spec-label">Escrowed</span>
                      <span className="akar-lp-spec-value akar-lp-nums">
                        {liveMetrics?.escrowed} IDRX
                      </span>
                    </div>
                    <div className="akar-lp-spec-item">
                      <span className="akar-lp-spec-label">Chain ID</span>
                      <span className="akar-lp-spec-value akar-lp-mono">
                        {liveMetrics?.chainId ?? 31337}
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="akar-lp-spec-item">
                      <span className="akar-lp-spec-label">Compiler</span>
                      <span className="akar-lp-spec-value akar-lp-mono">Solidity 0.8.24</span>
                    </div>
                    <div className="akar-lp-spec-item">
                      <span className="akar-lp-spec-label">Attestation</span>
                      <span className="akar-lp-spec-value akar-lp-mono">EIP-712 v1</span>
                    </div>
                    <div className="akar-lp-spec-item">
                      <span className="akar-lp-spec-label">Networks</span>
                      <span className="akar-lp-spec-value akar-lp-mono">84532 / 31337</span>
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="akar-lp-stage">
              <div className="akar-lp-stage-top">
                <span className="akar-lp-mono akar-lp-stage-id">parcel-bakau-001</span>
                <span className={`akar-lp-status akar-lp-tone-${activeGeo.tone}`}>
                  {activeGeo.status}
                </span>
              </div>

              <div className="akar-lp-canvas-wrap">
                <Suspense
                  fallback={<div className="akar-lp-canvas-fallback">Loading parcel mesh...</div>}
                >
                  <HeroScene3D preset={geoPreset} />
                </Suspense>
              </div>

              <div className="akar-lp-stage-bottom">
                <div className="akar-lp-telemetry">
                  <span>
                    NDVI{" "}
                    <strong className="akar-lp-mono akar-lp-nums">
                      {activeGeo.ndviBps} bps
                    </strong>
                  </span>
                  <span>
                    Hotspots{" "}
                    <strong className="akar-lp-mono akar-lp-nums">{activeGeo.hotspots}</strong>
                  </span>
                </div>

                <div className="akar-lp-preset-group" role="tablist" aria-label="Satellite presets">
                  {GEO_PRESETS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={geoPreset === item.id}
                      className={`akar-lp-preset-btn ${
                        geoPreset === item.id ? `is-active tone-${item.tone}` : ""
                      }`}
                      onClick={() => setGeoPreset(item.id)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="controls" className="akar-lp-section">
          <div className="akar-lp-container">
            <div className="akar-lp-section-head">
              <h2 className="akar-lp-h2">Four failure modes, isolated by contract</h2>
              <p className="akar-lp-section-sub">
                Each operational failure in conservation funding maps to an explicit boundary instead
                of a single admin dashboard.
              </p>
            </div>

            <div className="akar-lp-controls-grid">
              {CONTROLS.map((item) => (
                <article key={item.code} className="akar-lp-control-cell">
                  <div className="akar-lp-control-meta">
                    <span className="akar-lp-mono akar-lp-control-num">{item.code}</span>
                    <span className="akar-lp-mono akar-lp-control-tag">{item.control}</span>
                  </div>
                  <h3 className="akar-lp-h3">{item.problem}</h3>
                  <p className="akar-lp-body">{item.detail}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="risk-flow" className="akar-lp-section">
          <div className="akar-lp-container">
            <div className="akar-lp-section-head">
              <h2 className="akar-lp-h2">Risk-tiered settlement flow</h2>
              <p className="akar-lp-section-sub">
                Submission risk score routes each milestone into a distinct challenge path before any
                tranche can be released.
              </p>
            </div>

            <div className="akar-lp-flow-head">
              <div className="akar-lp-tier-tabs" role="tablist" aria-label="Risk tiers">
                {(["low", "medium", "high"] as const).map((tierId) => {
                  const tier = RISK_TIERS[tierId];
                  return (
                    <button
                      key={tierId}
                      type="button"
                      role="tab"
                      aria-selected={riskTier === tierId}
                      className={`akar-lp-tier-btn ${
                        riskTier === tierId ? `is-active tone-${tier.tone}` : ""
                      }`}
                      onClick={() => setRiskTier(tierId)}
                    >
                      <span className="akar-lp-mono">{tier.range}</span> {tier.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className={`akar-lp-flow tone-${activeTier.tone}`}>
              <ol className="akar-lp-stepper" aria-label={`${activeTier.label} settlement steps`}>
                {activeTier.steps.map((step, idx) => (
                  <li key={step.title} className="akar-lp-step">
                    <div className="akar-lp-step-rail">
                      <span className="akar-lp-mono akar-lp-step-marker">0{idx + 1}</span>
                      {idx < activeTier.steps.length - 1 ? (
                        <span className="akar-lp-step-connector" aria-hidden="true" />
                      ) : null}
                    </div>
                    <div className="akar-lp-step-copy">
                      <div className="akar-lp-mono akar-lp-step-title">{step.title}</div>
                      <div className="akar-lp-muted akar-lp-step-sub">{step.sub}</div>
                    </div>
                  </li>
                ))}
              </ol>

              <div className="akar-lp-flow-notes">
                <div className="akar-lp-flow-note">
                  <span className="akar-lp-note-label">Mechanism</span>
                  <p className="akar-lp-flow-summary">{activeTier.summary}</p>
                </div>
                <div className="akar-lp-flow-note">
                  <span className="akar-lp-note-label">Bond isolation</span>
                  <p className="akar-lp-flow-summary">
                    Challenger bonds sit in isolated accounting and slashed bonds route to{" "}
                    <span className="akar-lp-code">treasury</span>, never into program escrow or
                    clawback balances.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="stack" className="akar-lp-section">
          <div className="akar-lp-container">
            <div className="akar-lp-section-head">
              <h2 className="akar-lp-h2">Protocol stack &amp; verification</h2>
              <p className="akar-lp-section-sub">
                Contracts are non-upgradeable for MVP simplicity. Default geo thresholds:{" "}
                <span className="akar-lp-code">minNdvi 5000</span>,{" "}
                <span className="akar-lp-code">freezeNdvi 3500</span>,{" "}
                <span className="akar-lp-code">maxHotspots 2</span>.
              </p>
            </div>

            <div className="akar-lp-table-wrap">
              <table className="akar-lp-table">
                <thead>
                  <tr>
                    <th>Component</th>
                    <th>Layer</th>
                    <th>Responsibility</th>
                  </tr>
                </thead>
                <tbody>
                  {STACK_ROWS.map((row) => (
                    <tr key={row.component}>
                      <td className="akar-lp-mono akar-lp-td-strong">{row.component}</td>
                      <td className="akar-lp-muted">{row.layer}</td>
                      <td>{row.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="akar-lp-verify-strip">
              <div>
                <span className="akar-lp-verify-val akar-lp-nums">163</span>
                <span className="akar-lp-verify-label">Foundry tests (6 suites)</span>
              </div>
              <div>
                <span className="akar-lp-verify-val akar-lp-nums">8,192</span>
                <span className="akar-lp-verify-label">Invariant calls / 0 reverts</span>
              </div>
              <div>
                <span className="akar-lp-verify-val akar-lp-nums">17</span>
                <span className="akar-lp-verify-label">FastAPI pytest passed</span>
              </div>
              <div>
                <span className="akar-lp-verify-val akar-lp-nums">0</span>
                <span className="akar-lp-verify-label">Semgrep findings</span>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="akar-lp-footer">
        <div className="akar-lp-container akar-lp-footer-inner">
          <p className="akar-lp-muted">
            Akar Protocol · Apache-2.0 · Unaudited MVP prototype (Base Sepolia 84532 / Anvil 31337)
          </p>
          <div className="akar-lp-footer-links">
            <a href={GITHUB_URL} target="_blank" rel="noreferrer noopener">
              GitHub
            </a>
            <a href={SECURITY_URL} target="_blank" rel="noreferrer noopener">
              SECURITY.md
            </a>
            <button type="button" onClick={() => onOpenApp("ledger")}>
              Open App
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
