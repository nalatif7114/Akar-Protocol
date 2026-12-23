import { AlertTriangle } from "lucide-react";
import { useCallback, useState } from "react";

import { AuditPanel } from "./components/AuditPanel";
import { EscrowPanel } from "./components/EscrowPanel";
import { ImpactPanel } from "./components/ImpactPanel";
import { LedgerPanel } from "./components/LedgerPanel";
import { Topbar } from "./components/Topbar";
import { appConfig } from "./config";
import { useWallet } from "./hooks/useWallet";

export default function App() {
  const wallet = useWallet();
  const [refreshSignal, setRefreshSignal] = useState(0);

  const handleChainChange = useCallback(() => {
    setRefreshSignal((value) => value + 1);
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

      <main className="dashboard">
        <LedgerPanel wallet={wallet} refreshSignal={refreshSignal} />
        <EscrowPanel
          wallet={wallet}
          refreshSignal={refreshSignal}
          onChainChange={handleChainChange}
        />
        <AuditPanel wallet={wallet} onChainChange={handleChainChange} />
        <ImpactPanel
          wallet={wallet}
          refreshSignal={refreshSignal}
          onChainChange={handleChainChange}
        />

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
