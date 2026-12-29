import { AlertTriangle, Landmark, Scale, Sparkles, TreePine } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";

import { AuditPanel } from "./components/AuditPanel";
import { EscrowPanel } from "./components/EscrowPanel";
import { ImpactPanel } from "./components/ImpactPanel";
import { LedgerPanel } from "./components/LedgerPanel";
import { Topbar } from "./components/Topbar";
import { appConfig } from "./config";
import { useWallet } from "./hooks/useWallet";
import type { DashboardTab } from "./types";

const TAB_ORDER: DashboardTab[] = ["ledger", "escrow", "audit", "impact"];

const TABS: Array<{ key: DashboardTab; label: string; icon: ReactNode }> = [
  { key: "ledger", label: "Ledger", icon: <Scale size={15} /> },
  { key: "escrow", label: "Escrow", icon: <Landmark size={15} /> },
  { key: "audit", label: "AI LPJ Auditor", icon: <Sparkles size={15} /> },
  { key: "impact", label: "Impact & Oracle", icon: <TreePine size={15} /> },
];

function tabFromHash(): DashboardTab {
  const hash = window.location.hash.replace(/^#/, "").toLowerCase();
  return TAB_ORDER.includes(hash as DashboardTab) ? (hash as DashboardTab) : "ledger";
}

export default function App() {
  const wallet = useWallet();
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [activeTab, setActiveTab] = useState<DashboardTab>(() => tabFromHash());

  const handleChainChange = useCallback(() => {
    setRefreshSignal((value) => value + 1);
  }, []);

  useEffect(() => {
    const syncFromHash = () => setActiveTab(tabFromHash());
    window.addEventListener("hashchange", syncFromHash);
    return () => window.removeEventListener("hashchange", syncFromHash);
  }, []);

  const navigateToTab = useCallback((tab: DashboardTab) => {
    setActiveTab(tab);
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

  return (
    <div className="app-shell">
      <Topbar wallet={wallet} />

      {missingKeys.length > 0 || invalidKeys.length > 0 ? (
        <div className="env-banner-wrap">
          <div className="env-banner" role="status">
            <AlertTriangle size={16} />
            <div className="env-banner-copy">
              <strong>Mode preview — konfigurasi alamat kontrak belum lengkap.</strong>
              {missingKeys.length > 0 ? (
                <span>
                  Belum diatur:{" "}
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
                  Format alamat tidak valid:{" "}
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
                Salin <code>dashboard/.env.example</code> ke <code>dashboard/.env</code> lalu isi alamat
                dari log <code>Deploy.s.sol</code> (tanpa private key). Semua panel tetap dirender dan AI
                LPJ / Geo Oracle tetap memanggil backend di {appConfig.apiBaseUrl}.
              </span>
            </div>
          </div>
        </div>
      ) : null}

      <nav className="tab-nav-wrap" aria-label="Navigasi modul dashboard">
        <div className="tab-nav" role="tablist" aria-label="Modul Akar Protocol">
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
                {tab.icon}
                <span>{tab.label}</span>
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
          <span className="mono">
            chain {appConfig.chainId} · {appConfig.network.name} · API {appConfig.apiBaseUrl}
          </span>
        </footer>
      </main>
    </div>
  );
}
