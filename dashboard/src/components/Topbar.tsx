import { AlertTriangle, Globe, RefreshCw, Wallet } from "lucide-react";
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
      setHealthError(error instanceof Error ? error.message : "AI Auditor API unreachable.");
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
    ? "Checking API"
    : healthError
      ? "AI Auditor offline"
      : health?.status === "ok"
        ? "AI Auditor online"
        : "AI Auditor degraded";
  const apiTitle = health
    ? `${appConfig.apiBaseUrl} · engine ${health.auditEngineMode} · NLP signer ${
        health.nlpAuditorSignerConfigured ? "configured" : "not configured"
      } · Geo signer ${health.geoOracleSignerConfigured ? "configured" : "not configured"}`
    : healthError ?? appConfig.apiBaseUrl;

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <a href="#home" className="brand" aria-label="Akar Protocol — back to landing page">
          <div className="brand-copy">
            <strong>Akar Protocol</strong>
            <span>Conditional CSR · Mangrove Vault</span>
          </div>
        </a>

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
              title="Refresh API status"
              aria-label="Refresh API status"
            >
              <RefreshCw size={14} />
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
            <Globe size={14} />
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
              {wallet.switching ? <Spinner size={12} /> : null}
              Switch to {appConfig.network.shortName}
            </button>
          ) : null}

          {!wallet.available ? (
            <Badge tone="neutral" title="Install MetaMask or another EVM wallet to send transactions.">
              Preview · no wallet
            </Badge>
          ) : wallet.account ? (
            <span
              className="account-chip"
              title={`${wallet.account}${wallet.isCorrectChain ? "" : " · wallet network mismatch"}`}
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
              {wallet.connecting ? <Spinner size={12} /> : <Wallet size={14} />}
              {wallet.connecting ? "Connecting..." : "Connect Wallet"}
            </button>
          )}
        </div>
      </div>

      {wallet.error ? (
        <div className="topbar-error" role="alert">
          <AlertTriangle size={14} />
          <span>{wallet.error}</span>
          <button type="button" className="link-btn" onClick={wallet.clearError}>
            Dismiss
          </button>
        </div>
      ) : null}
    </header>
  );
}
