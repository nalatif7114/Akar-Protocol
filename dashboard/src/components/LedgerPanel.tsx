import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

import { appConfig } from "../config";
import type { WalletState } from "../hooks/useWallet";
import { ABI_INTERFACES, getReadProvider, getTokenContract, getVaultContract } from "../lib/contracts";
import { decodeContractError, formatIDRX } from "../lib/format";
import type { LedgerMetrics } from "../types";
import { Badge, Notice, Panel, Spinner } from "./ui";

export function LedgerPanel({
  wallet,
  refreshSignal,
}: {
  wallet: WalletState;
  refreshSignal: number;
}) {
  const [metrics, setMetrics] = useState<LedgerMetrics | null>(null);
  const [tokenBalance, setTokenBalance] = useState<bigint | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [localRefresh, setLocalRefresh] = useState(0);

  useEffect(() => {
    if (!appConfig.addresses.vault) return;
    const timer = window.setInterval(() => setLocalRefresh((value) => value + 1), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const provider = getReadProvider();
        let nextBalance: bigint | null = null;

        if (appConfig.addresses.token && wallet.account) {
          try {
            const token = getTokenContract(provider);
            nextBalance = BigInt(await token.balanceOf(wallet.account));
          } catch {
            nextBalance = null;
          }
        }

        if (!appConfig.addresses.vault) {
          if (!cancelled) {
            setMetrics(null);
            setTokenBalance(nextBalance);
            setUpdatedAt(Date.now());
          }
          return;
        }

        const vault = getVaultContract(provider);
        const [deposited, paid, escrowed, clawedBack, activeBonds, slashedBonds] = (await Promise.all([
          vault.totalDeposited(),
          vault.totalPaid(),
          vault.totalEscrowed(),
          vault.totalClawedBack(),
          vault.totalActiveBonds(),
          vault.totalSlashedBonds(),
        ])) as bigint[];

        if (!cancelled) {
          setMetrics({
            totalDeposited: BigInt(deposited),
            totalPaid: BigInt(paid),
            totalEscrowed: BigInt(escrowed),
            totalClawedBack: BigInt(clawedBack),
            totalActiveBonds: BigInt(activeBonds),
            totalSlashedBonds: BigInt(slashedBonds),
          });
          setTokenBalance(nextBalance);
          setUpdatedAt(Date.now());
        }
      } catch (loadError) {
        if (!cancelled) {
          setMetrics(null);
          setError(decodeContractError(loadError, ABI_INTERFACES));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [refreshSignal, localRefresh, wallet.account]);

  const invariantOk =
    metrics !== null
      ? metrics.totalDeposited === metrics.totalPaid + metrics.totalEscrowed + metrics.totalClawedBack
      : null;

  const statusLabel =
    invariantOk === true ? "Balanced" : invariantOk === false ? "Mismatch" : "Awaiting RPC";
  const statusTone = invariantOk === true ? "emerald" : invariantOk === false ? "rose" : "neutral";

  const display = (value: bigint | undefined): string => {
    if (!appConfig.addresses.vault) return "—";
    if (value === undefined) return loading ? "…" : "—";
    return formatIDRX(value);
  };

  const escrowCards = [
    { label: "Deposited", value: metrics?.totalDeposited },
    { label: "Paid", value: metrics?.totalPaid },
    { label: "Escrowed", value: metrics?.totalEscrowed },
    { label: "Clawed Back", value: metrics?.totalClawedBack },
  ];

  const bondCards = [
    { label: "Active Bonds", value: metrics?.totalActiveBonds },
    { label: "Slashed Bonds", value: metrics?.totalSlashedBonds },
  ];

  return (
    <Panel
      title="Accounting Ledger"
      description="Escrow and challenge bond balances."
      actions={
        <>
          {!appConfig.addresses.vault ? (
            <Badge tone="neutral">Preview · vault not set</Badge>
          ) : null}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setLocalRefresh((value) => value + 1)}
            disabled={loading || !appConfig.addresses.vault}
          >
            {loading ? <Spinner size={12} /> : <RefreshCw size={14} />}
            Refresh
          </button>
        </>
      }
    >
      {error ? <Notice tone="rose">Failed to read on-chain ledger: {error}</Notice> : null}

      <div className="metric-groups">
        <div className="metric-group">
          <div className="metric-group-label">Escrow</div>
          <div className="stat-grid">
            {escrowCards.map((card) => (
              <div className="stat-card" key={card.label}>
                <div className="stat-head">{card.label}</div>
                <div className="stat-value">{display(card.value)}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="metric-group">
          <div className="metric-group-label">Challenge Bonds</div>
          <div className="stat-grid stat-grid-2">
            {bondCards.map((card) => (
              <div className="stat-card" key={card.label}>
                <div className="stat-head">{card.label}</div>
                <div className="stat-value">{display(card.value)}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="invariant-box">
        <div className="invariant-formula">
          <span>
            <strong>Deposited</strong> = <strong>Paid</strong> + <strong>Escrowed</strong> +{" "}
            <strong>Clawed Back</strong>
          </span>
        </div>
        <div className="invariant-status">
          <Badge tone={statusTone} dot>
            {statusLabel}
          </Badge>
        </div>
      </div>

      <div className="ledger-footer">
        <span className="wallet-balance">
          {!appConfig.addresses.token
            ? "MockIDRX address not configured."
            : !wallet.account
              ? "Connect a wallet to view IDRX balance."
              : tokenBalance !== null
                ? `Wallet balance: ${formatIDRX(tokenBalance)}`
                : "Unable to read IDRX balance."}
        </span>
        <span className="updated-at">
          {updatedAt
            ? `Updated ${new Date(updatedAt).toLocaleTimeString("en-GB")}`
            : "Not updated yet"}
          {" · "}
          Bonds are tracked separately from escrow.
        </span>
      </div>
    </Panel>
  );
}
