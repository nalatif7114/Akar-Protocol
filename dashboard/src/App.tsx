import { AlertTriangle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { AuditPanel } from "./components/AuditPanel";
import { EscrowPanel } from "./components/EscrowPanel";
import { ImpactPanel } from "./components/ImpactPanel";
import LandingPage from "./components/LandingPage";
import { LedgerPanel } from "./components/LedgerPanel";
import { Topbar } from "./components/Topbar";
import { appConfig } from "./config";
import { useWallet } from "./hooks/useWallet";
import type { DashboardTab } from "./types";

type RouteView = "home" | DashboardTab;

const TAB_ORDER: DashboardTab[] = ["ledger", "escrow", "audit", "impact"];

const TABS: Array<{ key: DashboardTab; label: string }> = [
  { key: "ledger", label: "Ledger" },
  { key: "escrow", label: "Escrow" },
  { key: "audit", label: "AI LPJ Auditor" },
  { key: "impact", label: "Impact & Oracle" },
];

function routeFromHash(): RouteView {
  const hash = window.location.hash.replace(/^#/, "").toLowerCase();
  return TAB_ORDER.includes(hash as DashboardTab) ? (hash as DashboardTab) : "home";
}

export default function App() {
  const wallet = useWallet();
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [route, setRoute] = useState<RouteView>(() => routeFromHash());

  const handleChainChange = useCallback(() => {
    setRefreshSignal((value) => value + 1);
  }, []);

  useEffect(() => {
    const syncFromHash = () => setRoute(routeFromHash());
    window.addEventListener("hashchange", syncFromHash);
    return () => window.removeEventListener("hashchange", syncFromHash);
  }, []);

  const openApp = useCallback((tab: DashboardTab = "ledger") => {
    setRoute(tab);
    const targetHash = `#${tab}`;
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
    window.scrollTo({ top: 0 });
  }, []);

  const navigateToTab = useCallback((tab: DashboardTab) => {
    setRoute(tab);
    const targetHash = `#${tab}`;
    if (window.location.hash !== targetHash) {
      window.history.replaceState(null, "", targetHash);
    }
  }, []);

  const missingKeys = appConfig.addressEnvIssues
    .filter((issue) => issue.kind === "missing")
    .map((issue) => issue.key);
  const invalidKeys = appConfig.addressEnvIssues
    .filter((issue) => issue.kind === "invalid")
    .map((issue) => issue.key);
  const vaultConfigured = !appConfig.addressEnvIssues.some(
    (issue) => issue.key === "VITE_GREEN_CSR_VAULT_ADDRESS",
  );

  if (route === "home") {
    return (
      <LandingPage
        onOpenApp={openApp}
        liveMetrics={{
          configured: vaultConfigured,
          chainId: appConfig.chainId,
          deposited: null,
          escrowed: null,
        }}
      />
    );
  }

  const activeTab: DashboardTab = route;

  return (
    <div className="app-shell">
      <Topbar wallet={wallet} />

      {missingKeys.length > 0 || invalidKeys.length > 0 ? (
        <div className="env-banner-wrap">
          <div className="env-banner" role="status">
            <AlertTriangle size={16} />
            <div className="env-banner-copy">
              <strong>Preview mode — contract addresses are incomplete.</strong>
              {missingKeys.length > 0 ? (
                <span>
                  Missing:{" "}
                  {missingKeys.map((key, index) => (
                    <code key={key}>
                      {key}
                      {index < missingKeys.length - 1 ? ", " : ""}
                    </code>
                  ))}
                  .
                </span>
              ) : null}
              {invalidKeys.length > 0 ? (
                <span>
                  Invalid format:{" "}
                  {invalidKeys.map((key, index) => (
                    <code key={key}>
                      {key}
                      {index < invalidKeys.length - 1 ? ", " : ""}
                    </code>
                  ))}
                  .
                </span>
              ) : null}
              <span>
                Copy <code>dashboard/.env.example</code> to <code>dashboard/.env</code> and fill the
                addresses from <code>Deploy.s.sol</code> logs. Never add private keys. AI LPJ and Geo
                Oracle still call the backend at {appConfig.apiBaseUrl}.
              </span>
            </div>
          </div>
        </div>
      ) : null}

      <nav className="tab-nav-wrap" aria-label="Dashboard modules">
        <div className="tab-nav" role="tablist" aria-label="Akar Protocol modules">
          {TABS.map((tab) => {
            const selected = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                id={`tab-${tab.key}`}
                aria-selected={selected}
                aria-controls={`panel-${tab.key}`}
                className={`tab-btn ${selected ? "active" : ""}`}
                onClick={() => navigateToTab(tab.key)}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </nav>

      <main className="dashboard">
        <div
          className="tab-view"
          id="panel-ledger"
          role="tabpanel"
          aria-labelledby="tab-ledger"
          hidden={activeTab !== "ledger"}
        >
          <LedgerPanel wallet={wallet} refreshSignal={refreshSignal} />
        </div>

        <div
          className="tab-view"
          id="panel-escrow"
          role="tabpanel"
          aria-labelledby="tab-escrow"
          hidden={activeTab !== "escrow"}
        >
          <EscrowPanel
            wallet={wallet}
            refreshSignal={refreshSignal}
            onChainChange={handleChainChange}
            onNavigate={navigateToTab}
          />
        </div>

        <div
          className="tab-view"
          id="panel-audit"
          role="tabpanel"
          aria-labelledby="tab-audit"
          hidden={activeTab !== "audit"}
        >
          <AuditPanel
            wallet={wallet}
            onChainChange={handleChainChange}
            onNavigate={navigateToTab}
          />
        </div>

        <div
          className="tab-view"
          id="panel-impact"
          role="tabpanel"
          aria-labelledby="tab-impact"
          hidden={activeTab !== "impact"}
        >
          <ImpactPanel
            wallet={wallet}
            refreshSignal={refreshSignal}
            onChainChange={handleChainChange}
            onNavigate={navigateToTab}
          />
        </div>

        <footer className="app-footer">
          <span>
            Akar Protocol · <strong>Conditional CSR Escrow &amp; Impact Registry</strong>
          </span>
          <span>
            Chain {appConfig.chainId} · {appConfig.network.name} · API {appConfig.apiBaseUrl}
          </span>
        </footer>
      </main>
    </div>
  );
}