import { AlertTriangle, Globe, RefreshCw, Wallet, Waves } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { getHealth, type HealthResponse } from "../api";
import { appConfig } from "../config";
import type { WalletState } from "../hooks/useWallet";
import { shortenAddress } from "../lib/format";
import { Badge, Spinner } from "./ui";

function chainName(chainId: number): string {
  return appConfig.networks[chainId]?.name ?? `Chain ${chainId}`;
}

export function Topbar({ wallet }: { wallet: WalletState }) {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);
  const [healthError, setHealthError] = useState<string | null>(null);

  const loadHealth = useCallback(async () => {
    setHealthLoading(true);
    try {
      const response = await getHealth();
      setHealth(response);
      setHealthError(null);
    } catch (error) {
      setHealth(null);
      setHealthError(error instanceof Error ? error.message : "API ai-auditor tidak dapat dihubungi.");
    } finally {
      setHealthLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
    const timer = window.setInterval(() => void loadHealth(), 20_000);
    return () => window.clearInterval(timer);
  }, [loadHealth]);

  const apiTone = healthError
    ? "rose"
    : health
      ? health.status === "ok"
        ? "emerald"
        : "amber"
      : "neutral";
  const apiLabel = healthLoading
    ? "Memeriksa API"
    : healthError
      ? "AI Auditor Offline"
      : health?.status === "ok"
        ? "AI Auditor Online"
        : "AI Auditor Degraded";
  const apiTitle = health
    ? `${appConfig.apiBaseUrl} · mode ${health.auditEngineMode} · NLP signer ${
        health.nlpAuditorSignerConfigured ? "aktif" : "belum diatur"
      } · Geo signer ${health.geoOracleSignerConfigured ? "aktif" : "belum diatur"}`
    : healthError ?? appConfig.apiBaseUrl;

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <Waves size={21} />
          </div>
          <div className="brand-copy">
            <strong>Akar Protocol</strong>
            <span>Conditional CSR · Mangrove Vault</span>
          </div>
        </div>

        <div className="topbar-status">
          <span className="status-cluster" title={apiTitle}>
            <Badge tone={apiTone} dot>
              {healthLoading ? <Spinner size={11} /> : null}
              {apiLabel}
            </Badge>
            <button
              type="button"
              className="icon-btn"
              onClick={() => void loadHealth()}
              title="Muat ulang status API"
              aria-label="Muat ulang status API"
            >
              <RefreshCw size={13} />
            </button>
          </span>

          <Badge
            tone={
              wallet.chainId === null
                ? "neutral"
                : wallet.isCorrectChain
                  ? "emerald"
                  : "amber"
            }
            title={
              wallet.chainId === null
                ? `Target ${appConfig.network.name} (${appConfig.chainId})`
                : `Wallet: ${chainName(wallet.chainId)} (${wallet.chainId}) · Target: ${appConfig.network.name} (${appConfig.chainId})`
            }
          >
            <Globe size={12} />
            {wallet.chainId === null
              ? `Target ${appConfig.chainId}`
              : `${chainName(wallet.chainId)} · ${wallet.chainId}`}
          </Badge>

          {wallet.available && wallet.chainId !== null && !wallet.isCorrectChain ? (
            <button
              type="button"
              className="btn btn-amber btn-sm"
              onClick={() => void wallet.switchToConfiguredChain()}
              disabled={wallet.switching}
            >
              {wallet.switching ? <Spinner size={12} /> : <Globe size={12} />}
              Switch ke {appConfig.network.shortName}
            </button>
          ) : null}

          {!wallet.available ? (
            <Badge tone="neutral" title="Install MetaMask atau wallet EVM lain untuk transaksi on-chain.">
              Preview · tanpa wallet
            </Badge>
          ) : wallet.account ? (
            <span
              className="account-chip"
              title={`${wallet.account}${wallet.isCorrectChain ? "" : " · jaringan wallet belum sesuai"}`}
            >
              <span className={`status-dot ${wallet.isCorrectChain ? "dot-emerald" : "dot-amber"}`} />
              <code>{shortenAddress(wallet.account)}</code>
            </span>
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void wallet.connect()}
              disabled={wallet.connecting}
            >
              {wallet.connecting ? <Spinner size={12} /> : <Wallet size={13} />}
              {wallet.connecting ? "Menghubungkan..." : "Connect Wallet"}
            </button>
          )}
        </div>
      </div>

      {wallet.error ? (
        <div className="topbar-error" role="alert">
          <AlertTriangle size={13} />
          <span>{wallet.error}</span>
          <button type="button" className="link-btn" onClick={wallet.clearError}>
            Tutup
          </button>
        </div>
      ) : null}
    </header>
  );
}
