import {
  ArrowDownToLine,
  Flame,
  Landmark,
  Link2,
  Lock,
  RefreshCw,
  RotateCcw,
  Scale,
  Send,
  Wallet,
} from "lucide-react";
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

  const display = (value: bigint | undefined): string => {
    if (!appConfig.addresses.vault) return "—";
    if (value === undefined) return loading ? "…" : "—";
    return formatIDRX(value);
  };

  const cards = [
    {
      label: "Total Deposited",
      value: metrics?.totalDeposited,
      icon: <ArrowDownToLine size={15} />,
      sub: "Dana masuk escrow",
    },
    {
      label: "Total Paid",
      value: metrics?.totalPaid,
      icon: <Send size={15} />,
      sub: "Dibayar ke beneficiary",
    },
    {
      label: "Total Escrowed",
      value: metrics?.totalEscrowed,
      icon: <Lock size={15} />,
      sub: "Masih tertahan di vault",
    },
    {
      label: "Total Clawed Back",
      value: metrics?.totalClawedBack,
      icon: <RotateCcw size={15} />,
      sub: "Dikembalikan ke sponsor",
    },
    {
      label: "Total Active Bonds",
      value: metrics?.totalActiveBonds,
      icon: <Link2 size={15} />,
      sub: "Bond sengketa aktif (terpisah)",
    },
    {
      label: "Total Slashed Bonds",
      value: metrics?.totalSlashedBonds,
      icon: <Flame size={15} />,
      sub: "Bond disita ke treasury",
    },
  ];

  return (
    <Panel
      icon={<Scale size={19} />}
      eyebrow="Accounting Ledger"
      title="Accounting Ledger & Invariant"
      description="Pembacaan langsung getter GreenCSRVault. Escrow dan challenge bond dicatat terpisah."
      actions={
        <>
          {!appConfig.addresses.vault ? (
            <Badge tone="neutral">Preview · vault belum diatur</Badge>
          ) : invariantOk === true ? (
            <Badge tone="emerald" dot>
              Invariant Terpenuhi
            </Badge>
          ) : invariantOk === false ? (
            <Badge tone="rose" dot>
              Invariant Gagal
            </Badge>
          ) : loading ? (
            <Badge tone="neutral">
              <Spinner size={11} /> Memuat on-chain
            </Badge>
          ) : (
            <Badge tone="neutral">Belum ada data</Badge>
          )}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setLocalRefresh((value) => value + 1)}
            disabled={loading || !appConfig.addresses.vault}
          >
            {loading ? <Spinner size={12} /> : <RefreshCw size={12} />}
            Refresh
          </button>
        </>
      }
    >
      {!appConfig.addresses.vault ? (
        <Notice tone="amber">
          Mode preview: <code>VITE_GREEN_CSRV_VAULT_ADDRESS</code> belum diisi. Metrik on-chain akan tampil
          setelah alamat kontrak dikonfigurasi di <code>dashboard/.env</code>. Panel AI LPJ dan Geo Oracle
          tetap dapat digunakan.
        </Notice>
      ) : error ? (
        <Notice tone="rose">
          Gagal membaca ledger on-chain: {error}
        </Notice>
      ) : null}

      <div className="stat-grid">
        {cards.map((card) => (
          <div className="stat-card" key={card.label}>
            <div className="stat-head">
              <span className="stat-icon" aria-hidden="true">
                {card.icon}
              </span>
              <span>{card.label}</span>
            </div>
            <div className="stat-value">{display(card.value)}</div>
            <div className="stat-sub">{card.sub}</div>
          </div>
        ))}
      </div>

      <div className="invariant-box">
        <div className="invariant-formula">
          <Landmark size={14} />
          <span>
            <strong>Deposited</strong> == <strong>Paid</strong> + <strong>Escrowed</strong> +{" "}
            <strong>ClawedBack</strong>
          </span>
        </div>
        <div className="invariant-status">
          {invariantOk === true ? (
            <Badge tone="emerald" dot>
              Conservation check OK
            </Badge>
          ) : invariantOk === false ? (
            <Badge tone="rose" dot>
              Selisih terdeteksi
            </Badge>
          ) : (
            <Badge tone="neutral">Menunggu data</Badge>
          )}
        </div>
      </div>

      <div className="ledger-footer">
        <span className="wallet-balance">
          <Wallet size={13} />
          {!appConfig.addresses.token
            ? "Env MockIDRX belum diatur."
            : !wallet.account
              ? "Hubungkan wallet untuk melihat saldo IDRX."
              : tokenBalance !== null
                ? `Saldo wallet: ${formatIDRX(tokenBalance)}`
                : "Saldo wallet IDRX belum terbaca."}
        </span>
        <span className="updated-at">
          {updatedAt ? `Diperbarui ${new Date(updatedAt).toLocaleTimeString("id-ID")}` : "Belum diperbarui"}
          {" · "}
          Bonds tidak dicampur ke accounting escrow.
        </span>
      </div>
    </Panel>
  );
}
