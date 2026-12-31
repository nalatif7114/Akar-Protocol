import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { GeoPreviewPreset } from "./HeroScene3D";
import "./LandingPage.css";

const HeroScene3D = lazy(() => import("./HeroScene3D"));

type AppTab = "ledger" | "escrow" | "audit" | "impact";
type RiskTierId = "low" | "medium" | "high";
type PrimitiveId = "vault" | "gate" | "registry";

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

const PRIMITIVES: ReadonlyArray<{
  id: PrimitiveId;
  index: string;
  name: string;
  kind: string;
  surface: "light" | "dark";
  summary: string;
  specs: ReadonlyArray<{ label: string; value: string; accent?: boolean }>;
}> = [
  {
    id: "vault",
    index: "01",
    name: "GreenCSRVault",
    kind: "Escrow primitive",
    surface: "light",
    summary:
      "Conditional milestone escrow with risk-tiered release. Tranches move only after a milestone clears its challenge path, and stalled commitments can always be returned to the sponsor.",
    specs: [
      { label: "Release", value: "Conditional milestone escrow" },
      { label: "Routing", value: "Low · Medium · High risk tiers" },
      { label: "Recovery", value: "clawbackExpired while paused", accent: true },
      { label: "Bonds", value: "Treasury-isolated accounting" },
    ],
  },
  {
    id: "gate",
    index: "02",
    name: "AttestationGate",
    kind: "Verification primitive",
    surface: "dark",
    summary:
      "One EIP-712 verifier for auditor-signed evidence. Domain-separated LPJ and geo attestations stop replay across programs, milestones, and parcel types.",
    specs: [
      { label: "Domain", value: "AkarProtocolGate v1", accent: true },
      { label: "Nonces", value: "Isolated LPJ / Geo" },
      { label: "Freshness", value: "Staleness bounds enforced" },
      { label: "Scope", value: "Program · milestone · parcel" },
    ],
  },
  {
    id: "registry",
    index: "03",
    name: "ImpactRegistry1155",
    kind: "Certificate primitive",
    surface: "light",
    summary:
      "ERC-1155 impact certificates that stay accountable after issuance. Every parcel is registered once and stays freezable when fresh satellite evidence turns.",
    specs: [
      { label: "Standard", value: "ERC-1155 certificates" },
      { label: "Uniqueness", value: "One parcelRoot per parcel" },
      { label: "Freeze", value: "reportAnomalyAndFreeze", accent: true },
      { label: "Guard", value: "NDVI < 3500 · hotspots > 2" },
    ],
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

const STACK_GROUPS: ReadonlyArray<{
  label: string;
  compact: boolean;
  rows: ReadonlyArray<{ component: string; layer: string; detail: string }>;
}> = [
  {
    label: "On-chain Contracts",
    compact: false,
    rows: [
      {
        component: "MockIDRX",
        layer: "Contract",
        detail: "6-decimal settlement ERC-20 for local Anvil and Base Sepolia runs.",
      },
      {
        component: "BeneficiarySBT",
        layer: "Contract",
        detail:
          "Non-transferable ERC-721 + ERC-5192 identity (AKAR-SBT), VERIFIER_ROLE mint/revoke.",
      },
      {
        component: "AttestationGate",
        layer: "Contract",
        detail:
          "EIP-712 verifier (AkarProtocolGate v1) with isolated LPJ/Geo nonces and staleness bounds.",
      },
      {
        component: "GreenCSRVault",
        layer: "Contract",
        detail:
          "Milestone escrow, risk tiers, dispute resolution, and treasury-isolated bond accounting.",
      },
      {
        component: "ImpactRegistry1155",
        layer: "Contract",
        detail:
          "ERC-1155 impact certificates with unique parcelRoot and permissionless freeze.",
      },
    ],
  },
  {
    label: "Off-chain Runtime",
    compact: true,
    rows: [
      {
        component: "ai-auditor",
        layer: "FastAPI :8001",
        detail:
          "Deterministic heuristic LPJ scorer, optional IndoBERT adapter, EIP-712 LPJ/Geo signer.",
      },
      {
        component: "dashboard",
        layer: "React + Vite",
        detail:
          "Four-tab ethers v6 interface (#ledger, #escrow, #audit, #impact) with no frontend keys.",
      },
    ],
  },
];

const VERIFICATION: ReadonlyArray<{ value: string; label: string; clean?: boolean }> = [
  { value: "163", label: "Foundry tests · 6 suites" },
  { value: "8,192", label: "Invariant calls · 0 reverts" },
  { value: "17", label: "FastAPI pytest passed" },
  { value: "Clean", label: "0 Semgrep findings", clean: true },
];

function scrollToSection(id: string) {
  const reduced =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.getElementById(id)?.scrollIntoView({ behavior: reduced ? "auto" : "smooth" });
}

function useReveal<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "0px 0px -6% 0px", threshold: 0.08 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return { ref, visible };
}

function revealClass(base: string, visible: boolean) {
  return visible ? `${base} is-visible` : base;
}

function ArtGrid() {
  const cols = Array.from({ length: 15 }, (_, i) => 30 + i * 11);
  const rows = Array.from({ length: 9 }, (_, i) => 30 + i * 11);
  return (
    <g stroke="var(--lp-art-grid)" strokeWidth="1">
      {cols.map((x) => (
        <line key={`x${x}`} x1={x} y1="24" x2={x} y2="126" />
      ))}
      {rows.map((y) => (
        <line key={`y${y}`} x1="24" y1={y} x2="196" y2={y} />
      ))}
    </g>
  );
}

function PrimitiveArt({ id }: { id: PrimitiveId }) {
  if (id === "vault") {
    return (
      <svg viewBox="0 0 220 150" fill="none" aria-hidden="true" focusable="false">
        <ArtGrid />
        <rect
          x="70"
          y="42"
          width="80"
          height="66"
          rx="4"
          stroke="var(--lp-art-ink)"
          strokeWidth="1.3"
        />
        <path
          d="M70 64h80M70 86h80"
          stroke="var(--lp-art-ink)"
          strokeWidth="1.1"
          opacity="0.72"
        />
        <circle cx="110" cy="75" r="7" stroke="var(--lp-art-accent)" strokeWidth="1.5" />
        <path
          d="M110 71.5v7M106.5 75h7"
          stroke="var(--lp-art-accent)"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
        <circle cx="85" cy="53" r="2.6" fill="var(--lp-art-accent)" />
        <circle cx="135" cy="97" r="2.6" stroke="var(--lp-art-ink)" strokeWidth="1.2" />
        <path
          d="M56 102V46"
          stroke="var(--lp-art-ink)"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <path
          d="M51.5 51.5 56 46l4.5 5.5"
          stroke="var(--lp-art-ink)"
          strokeWidth="1.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M164 46v56"
          stroke="var(--lp-art-ink)"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <path
          d="M159.5 96.5 164 102l4.5-5.5"
          stroke="var(--lp-art-ink)"
          strokeWidth="1.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (id === "gate") {
    return (
      <svg viewBox="0 0 220 150" fill="none" aria-hidden="true" focusable="false">
        <ArtGrid />
        <rect
          x="95"
          y="42"
          width="30"
          height="66"
          rx="4"
          stroke="var(--lp-art-ink)"
          strokeWidth="1.3"
        />
        <path
          d="M38 58h57M38 92h57M125 58h57M125 92h57"
          stroke="var(--lp-art-ink)"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <circle cx="110" cy="58" r="4" stroke="var(--lp-art-accent)" strokeWidth="1.4" />
        <circle cx="110" cy="92" r="4" stroke="var(--lp-art-accent)" strokeWidth="1.4" />
        <path
          d="M110 66v16"
          stroke="var(--lp-art-ink)"
          strokeWidth="1.1"
          strokeDasharray="2 3"
        />
        <path
          d="M46 50v16M54 50v16"
          stroke="var(--lp-art-ink)"
          strokeWidth="1.2"
          opacity="0.55"
          strokeLinecap="round"
        />
        <path
          d="M162 84v16M169 84v16M176 84v16"
          stroke="var(--lp-art-accent)"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 220 150" fill="none" aria-hidden="true" focusable="false">
      <ArtGrid />
      <rect
        x="52"
        y="38"
        width="117"
        height="80"
        rx="8"
        stroke="var(--lp-art-ink)"
        strokeWidth="1.1"
        strokeDasharray="3 4"
        opacity="0.55"
      />
      <rect x="60" y="46" width="27" height="27" rx="4" fill="var(--lp-art-accent)" />
      <rect
        x="97"
        y="46"
        width="27"
        height="27"
        rx="4"
        stroke="var(--lp-art-ink)"
        strokeWidth="1.2"
        opacity="0.75"
      />
      <rect
        x="134"
        y="46"
        width="27"
        height="27"
        rx="4"
        stroke="var(--lp-art-ink)"
        strokeWidth="1.2"
        opacity="0.75"
      />
      <rect
        x="60"
        y="83"
        width="27"
        height="27"
        rx="4"
        stroke="var(--lp-art-ink)"
        strokeWidth="1.2"
        opacity="0.75"
      />
      <rect
        x="97"
        y="83"
        width="27"
        height="27"
        rx="4"
        stroke="var(--lp-art-ink)"
        strokeWidth="1.2"
        opacity="0.75"
      />
      <rect
        x="134"
        y="83"
        width="27"
        height="27"
        rx="4"
        stroke="var(--lp-art-accent)"
        strokeWidth="1.4"
        strokeDasharray="3 3"
      />
      <path
        d="M144 91v11M150.5 91v11"
        stroke="var(--lp-art-accent)"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function StackBlock({
  group,
  showReveal,
}: {
  group: (typeof STACK_GROUPS)[number];
  showReveal: ReturnType<typeof useReveal<HTMLDivElement>>;
}) {
  return (
    <div
      ref={showReveal.ref}
      className={revealClass(
        `akar-lp-stack-panel${group.compact ? " akar-lp-stack-panel-compact" : ""}`,
        showReveal.visible,
      )}
      data-reveal
    >
      <div className="akar-lp-stack-panel-head">
        <h3 className="akar-lp-stack-label">{group.label}</h3>
        <span className="akar-lp-mono akar-lp-stack-count">
          {String(group.rows.length).padStart(2, "0")}
        </span>
      </div>
      <ul className="akar-lp-stack-list" aria-label={`${group.label} stack`}>
        {group.rows.map((row) => (
          <li key={row.component} className="akar-lp-stack-row">
            <span className="akar-lp-mono akar-lp-stack-component">{row.component}</span>
            <span className="akar-lp-mono akar-lp-stack-layer">{row.layer}</span>
            <span className="akar-lp-stack-detail">{row.detail}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function LandingPage({ onOpenApp, liveMetrics }: LandingPageProps) {
  const [geoPreset, setGeoPreset] = useState<GeoPreviewPreset>("healthy");
  const [riskTier, setRiskTier] = useState<RiskTierId>("low");
  const primitivesHeadReveal = useReveal<HTMLDivElement>();
  const primitivesGridReveal = useReveal<HTMLDivElement>();
  const flowHeadReveal = useReveal<HTMLDivElement>();
  const flowReveal = useReveal<HTMLDivElement>();
  const stackHeadReveal = useReveal<HTMLDivElement>();
  const stackOnchainReveal = useReveal<HTMLDivElement>();
  const stackOffchainReveal = useReveal<HTMLDivElement>();
  const verifyReveal = useReveal<HTMLDivElement>();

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
              const reduced =
                typeof window.matchMedia === "function" &&
                window.matchMedia("(prefers-reduced-motion: reduce)").matches;
              window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
            }}
          >
            <svg
              className="akar-lp-brand-mark"
              width="22"
              height="22"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <rect x="1" y="1" width="22" height="22" rx="6" fill="#06342a" />
              <path
                d="M5.5 14.5c1.9-2.8 3.9-2.8 5.8 0s3.9 2.8 5.8 0c.8-1 1.4-1.3 1.9-1.4"
                fill="none"
                stroke="#34d399"
                strokeWidth="1.7"
                strokeLinecap="round"
              />
              <path
                d="M5.5 18.2c1.9-2.2 3.9-2.2 5.8 0s3.9 2.2 5.8 0"
                fill="none"
                stroke="#10b981"
                strokeWidth="1.7"
                strokeLinecap="round"
              />
            </svg>
            <span>Akar Protocol</span>
          </a>

          <nav className="akar-lp-nav" aria-label="Landing navigation">
            <button
              type="button"
              className="akar-lp-nav-link"
              onClick={() => scrollToSection("primitives")}
            >
              Primitives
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
            className="akar-lp-btn akar-lp-btn-header"
            onClick={() => onOpenApp("ledger")}
          >
            Open App
          </button>
        </div>
      </header>

      <main>
        <section className="akar-lp-hero">
          <div className="akar-lp-container">
            <div className="akar-lp-hero-panel">
              <div className="akar-lp-hero-grid">
                <div className="akar-lp-hero-copy">
                  <p className="akar-lp-context">Base Sepolia · Mangrove CSR Protocol</p>
                  <h1 className="akar-lp-h1">
                    Conditional escrow for mangrove CSR, enforced by code.
                  </h1>
                  <p className="akar-lp-lead">
                    Milestone tranches stay locked in{" "}
                    <span className="akar-lp-code">GreenCSRVault</span> until expenses pass EIP-712
                    verification and clear the challenge window. Issued certificates remain
                    freezable on vegetation drop or fire anomalies.
                  </p>

                  <div className="akar-lp-cta-row">
                    <button
                      type="button"
                      className="akar-lp-btn akar-lp-btn-primary"
                      onClick={() => onOpenApp("ledger")}
                    >
                      Open App
                    </button>
                    <button
                      type="button"
                      className="akar-lp-btn akar-lp-btn-ghost"
                      onClick={() => scrollToSection("primitives")}
                    >
                      Explore primitives
                    </button>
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
                    <span className="akar-lp-corner akar-lp-corner-tl" aria-hidden="true" />
                    <span className="akar-lp-corner akar-lp-corner-tr" aria-hidden="true" />
                    <span className="akar-lp-corner akar-lp-corner-bl" aria-hidden="true" />
                    <span className="akar-lp-corner akar-lp-corner-br" aria-hidden="true" />

                    <Suspense
                      fallback={
                        <div className="akar-lp-canvas-fallback">Loading parcel mesh...</div>
                      }
                    >
                      <HeroScene3D preset={geoPreset} />
                    </Suspense>

                    <span
                      className="akar-lp-canvas-scale akar-lp-canvas-scale-left"
                      aria-hidden="true"
                    >
                      X/Z 0–6.20m · GRID 32×32
                    </span>
                    <span
                      className="akar-lp-canvas-scale akar-lp-canvas-scale-right"
                      aria-hidden="true"
                    >
                      ELEV 0–0.72m
                    </span>
                  </div>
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

                  <div
                    className="akar-lp-preset-group"
                    role="tablist"
                    aria-label="Satellite presets"
                  >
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
          </div>
        </section>

        <section id="primitives" className="akar-lp-section akar-lp-section-primitives">
          <div className="akar-lp-container">
            <div
              ref={primitivesHeadReveal.ref}
              className={revealClass(
                "akar-lp-section-head akar-lp-section-head-center",
                primitivesHeadReveal.visible,
              )}
              data-reveal
            >
              <span className="akar-lp-pill">Protocol primitives</span>
              <h2 className="akar-lp-h2 akar-lp-h2-display">
                Three primitives, one settlement rail.
              </h2>
              <p className="akar-lp-section-sub">
                Each failure mode in conservation funding maps to an explicit contract boundary
                instead of a single admin dashboard.
              </p>
            </div>

            <div
              ref={primitivesGridReveal.ref}
              className={revealClass("akar-lp-primitives-grid", primitivesGridReveal.visible)}
              data-reveal
            >
              {PRIMITIVES.map((item) => (
                <article
                  key={item.id}
                  className={`akar-lp-primitive akar-lp-primitive-${item.surface}`}
                >
                  <div className="akar-lp-primitive-art" aria-hidden="true">
                    <span className="akar-lp-plus akar-lp-plus-tl" />
                    <span className="akar-lp-plus akar-lp-plus-tr" />
                    <span className="akar-lp-plus akar-lp-plus-bl" />
                    <span className="akar-lp-plus akar-lp-plus-br" />
                    <PrimitiveArt id={item.id} />
                  </div>

                  <div className="akar-lp-primitive-meta">
                    <span className="akar-lp-mono akar-lp-primitive-index">{item.index}</span>
                    <span className="akar-lp-primitive-kind">{item.kind}</span>
                  </div>
                  <h3 className="akar-lp-primitive-title">{item.name}</h3>
                  <p className="akar-lp-primitive-summary">{item.summary}</p>

                  <dl className="akar-lp-primitive-specs">
                    {item.specs.map((spec) => (
                      <div key={spec.label} className="akar-lp-primitive-spec">
                        <dt>{spec.label}</dt>
                        <dd className={spec.accent ? "akar-lp-spec-accent" : undefined}>
                          {spec.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="risk-flow" className="akar-lp-section akar-lp-section-risk">
          <div className="akar-lp-container">
            <div
              ref={flowHeadReveal.ref}
              className={revealClass("akar-lp-flow-head", flowHeadReveal.visible)}
              data-reveal
            >
              <div className="akar-lp-section-head akar-lp-flow-intro">
                <span className="akar-lp-eyebrow">Settlement</span>
                <h2 className="akar-lp-h2">Risk-tiered settlement flow</h2>
                <p className="akar-lp-section-sub">
                  Submission risk score routes each milestone into a distinct challenge path before
                  any tranche can be released.
                </p>
              </div>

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

            <div
              ref={flowReveal.ref}
              className={revealClass(`akar-lp-flow tone-${activeTier.tone}`, flowReveal.visible)}
              data-reveal
            >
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
                  <span className="akar-lp-note-label">Bond Isolation</span>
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

        <section id="stack" className="akar-lp-section akar-lp-section-stack">
          <div className="akar-lp-container">
            <div
              ref={stackHeadReveal.ref}
              className={revealClass("akar-lp-section-head", stackHeadReveal.visible)}
              data-reveal
            >
              <span className="akar-lp-eyebrow">Verification</span>
              <h2 className="akar-lp-h2">Protocol stack &amp; verification</h2>
              <p className="akar-lp-section-sub">
                Contracts are non-upgradeable for MVP simplicity. Default geo thresholds:{" "}
                <span className="akar-lp-code">minNdvi 5000</span>,{" "}
                <span className="akar-lp-code">freezeNdvi 3500</span>,{" "}
                <span className="akar-lp-code">maxHotspots 2</span>.
              </p>
            </div>

            <div className="akar-lp-stack-groups">
              {STACK_GROUPS.map((group, groupIndex) => (
                <StackBlock
                  key={group.label}
                  group={group}
                  showReveal={groupIndex === 0 ? stackOnchainReveal : stackOffchainReveal}
                />
              ))}
            </div>

            <div
              ref={verifyReveal.ref}
              className={revealClass("akar-lp-verify-strip", verifyReveal.visible)}
              data-reveal
            >
              {VERIFICATION.map((item) => (
                <div key={item.label}>
                  <span className="akar-lp-verify-val akar-lp-nums">
                    {item.clean ? (
                      <span className="akar-lp-verify-clean">{item.value}</span>
                    ) : (
                      item.value
                    )}
                  </span>
                  <span className="akar-lp-verify-label">{item.label}</span>
                </div>
              ))}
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
