import { Plus, Trash2 } from "lucide-react";
import { getAddress, type Signer } from "ethers";
import { useMemo, useState } from "react";

import { appConfig } from "../config";
import type { WalletState } from "../hooks/useWallet";
import {
  ABI_INTERFACES,
  getSbtContract,
  getTokenContract,
  getVaultContract,
} from "../lib/contracts";
import {
  decodeContractError,
  formatIDRX,
  parseIdrxToBase,
  parseLocalDateTimeToSeconds,
  parseSafeIntegerInput,
  shortenHash,
  toLocalDateTimeInput,
} from "../lib/format";
import { Notice, Spinner } from "./ui";

interface MilestoneDraft {
  amount: string;
  deadline: string;
}

function initialMilestoneDrafts(): MilestoneDraft[] {
  const now = Math.floor(Date.now() / 1000);
  return [
    { amount: "25000", deadline: toLocalDateTimeInput(now + 24 * 3600) },
    { amount: "15000", deadline: toLocalDateTimeInput(now + 3 * 24 * 3600) },
  ];
}

export function EscrowCreatePanel({
  wallet,
  hasVerifierRole,
  tokenBalance,
  onProgramCreated,
  onChainChanged,
}: {
  wallet: WalletState;
  hasVerifierRole: boolean;
  tokenBalance: bigint | null;
  onProgramCreated: () => Promise<void>;
  onChainChanged: () => void;
}) {
  const [beneficiary, setBeneficiary] = useState("");
  const [treasury, setTreasury] = useState("");
  const [normalWindow, setNormalWindow] = useState("120");
  const [extendedWindow, setExtendedWindow] = useState("300");
  const [challengeBond, setChallengeBond] = useState("10");
  const [milestones, setMilestones] = useState<MilestoneDraft[]>(initialMilestoneDrafts);
  const [actionKey, setActionKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [verifyAddress, setVerifyAddress] = useState("");

  const totalBudget = useMemo(() => {
    let total = 0n;
    for (const draft of milestones) {
      try {
        total += parseIdrxToBase(draft.amount);
      } catch {
        // Keep the preview stable while the user is typing.
      }
    }
    return total;
  }, [milestones]);

  const requireSigner = (): Signer | null => {
    if (!wallet.signer || !wallet.account) {
      setError("Connect a wallet to send transactions.");
      return null;
    }
    if (!wallet.isCorrectChain) {
      setError(`Switch to ${appConfig.network.name} (${appConfig.chainId}) first.`);
      return null;
    }
    return wallet.signer;
  };

  const updateMilestone = (index: number, patch: Partial<MilestoneDraft>) => {
    setMilestones((current) =>
      current.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
    );
  };

  const addMilestone = () => {
    const now = Math.floor(Date.now() / 1000);
    setMilestones((current) => [
      ...current,
      {
        amount: "10000",
        deadline: toLocalDateTimeInput(now + (current.length + 1) * 24 * 3600),
      },
    ]);
  };

  const removeMilestone = (index: number) => {
    setMilestones((current) => (current.length <= 1 ? current : current.filter((_, i) => i !== index)));
  };

  const handleCreateProgram = async () => {
    setError(null);
    setSuccess(null);
    const signer = requireSigner();
    if (!signer || !wallet.account) return;
    if (!appConfig.addresses.vault || !appConfig.addresses.token) {
      setError("Vault or MockIDRX address is not configured in dashboard/.env.");
      return;
    }

    try {
      const beneficiaryAddress = getAddress(beneficiary.trim());
      const treasuryAddress = getAddress(treasury.trim());
      const normal = parseSafeIntegerInput(normalWindow, "Challenge window", { min: 1 });
      const extended = parseSafeIntegerInput(extendedWindow, "Extended window", { min: 1 });
      if (extended < normal) {
        throw new Error("Extended window must be >= the challenge window.");
      }
      const bondBase = parseIdrxToBase(challengeBond);
      if (bondBase <= 0n) throw new Error("Bond must be greater than 0 IDRX.");
      if (milestones.length === 0) throw new Error("At least one milestone is required.");

      const now = Math.floor(Date.now() / 1000);
      const amounts: bigint[] = [];
      const deadlines: bigint[] = [];
      milestones.forEach((draft, index) => {
        const amount = parseIdrxToBase(draft.amount);
        if (amount <= 0n) throw new Error(`Milestone #${index} amount must be greater than 0 IDRX.`);
        const deadline = parseLocalDateTimeToSeconds(draft.deadline, `Milestone #${index} deadline`);
        if (deadline <= now) throw new Error(`Milestone #${index} deadline must be in the future.`);
        amounts.push(amount);
        deadlines.push(BigInt(deadline));
      });
      const total = amounts.reduce((sum, amount) => sum + amount, 0n);

      const token = getTokenContract(signer);
      const vault = getVaultContract(signer);

      setActionKey("create-approve");
      const allowance = BigInt(await token.allowance(wallet.account, appConfig.addresses.vault));
      if (allowance < total) {
        const approveTx = await token.approve(appConfig.addresses.vault, total);
        await approveTx.wait();
      }

      setActionKey("create-program");
      const createTx = await vault.createProgram(
        beneficiaryAddress,
        treasuryAddress,
        normal,
        extended,
        bondBase,
        amounts,
        deadlines,
      );
      await createTx.wait();

      setSuccess(
        `Program created (${shortenHash(createTx.hash, 12, 10)}) with total ${formatIDRX(total)}.`,
      );
      await onProgramCreated();
    } catch (createError) {
      setError(decodeContractError(createError, ABI_INTERFACES));
    } finally {
      setActionKey(null);
    }
  };

  const handleVerifyBeneficiary = async () => {
    setError(null);
    setSuccess(null);
    const signer = requireSigner();
    if (!signer) return;
    if (!appConfig.addresses.sbt) {
      setError("BeneficiarySBT address is not configured in dashboard/.env.");
      return;
    }
    setActionKey("verify-sbt");
    try {
      const target = getAddress(verifyAddress.trim());
      const sbt = getSbtContract(signer);
      const tx = await sbt.mint(target);
      await tx.wait();
      setSuccess(`SBT minted for ${target} (${shortenHash(tx.hash, 12, 10)}).`);
      onChainChanged();
    } catch (verifyError) {
      setError(decodeContractError(verifyError, ABI_INTERFACES));
    } finally {
      setActionKey(null);
    }
  };

  const busy = actionKey !== null;

  return (
    <div className="stack">
      <div className="subcard">
        <div className="subcard-head">
          <div>
            <h3>New Program</h3>
            <p>Create a milestone escrow program.</p>
          </div>
          <span className="balance-pill" title="Wallet MockIDRX balance">
            {!appConfig.addresses.token
              ? "Token not configured"
              : !wallet.account
                ? "Wallet not connected"
                : tokenBalance !== null
                  ? formatIDRX(tokenBalance)
                  : "—"}
          </span>
        </div>

        {error ? <Notice tone="rose">{error}</Notice> : null}
        {success ? <Notice tone="emerald">{success}</Notice> : null}

        <div className="form-grid">
          <label className="field">
            <span className="field-label">Beneficiary (SBT required)</span>
            <input
              className="input mono"
              placeholder="0x…"
              value={beneficiary}
              onChange={(event) => setBeneficiary(event.target.value)}
              disabled={busy}
            />
          </label>
          <label className="field">
            <span className="field-label">Treasury</span>
            <input
              className="input mono"
              placeholder="0x…"
              value={treasury}
              onChange={(event) => setTreasury(event.target.value)}
              disabled={busy}
            />
          </label>
        </div>

        <div className="form-grid cols-3">
          <label className="field">
            <span className="field-label">Challenge window (s)</span>
            <input
              className="input"
              inputMode="numeric"
              value={normalWindow}
              onChange={(event) => setNormalWindow(event.target.value)}
              disabled={busy}
            />
          </label>
          <label className="field">
            <span className="field-label">Extended window (s)</span>
            <input
              className="input"
              inputMode="numeric"
              value={extendedWindow}
              onChange={(event) => setExtendedWindow(event.target.value)}
              disabled={busy}
            />
          </label>
          <label className="field">
            <span className="field-label">Bond (IDRX)</span>
            <input
              className="input"
              inputMode="decimal"
              value={challengeBond}
              onChange={(event) => setChallengeBond(event.target.value)}
              disabled={busy}
            />
          </label>
        </div>

        <div className="field-group">
          <div className="field-group-head">
            <span className="field-label">Milestones</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={addMilestone} disabled={busy}>
              <Plus size={14} /> Add
            </button>
          </div>
          <div className="draft-list">
            {milestones.map((draft, index) => (
              <div className="draft-row" key={index}>
                <span className="draft-index">#{index}</span>
                <label className="field">
                  <span className="field-label">Amount (IDRX)</span>
                  <input
                    className="input"
                    inputMode="decimal"
                    value={draft.amount}
                    onChange={(event) => updateMilestone(index, { amount: event.target.value })}
                    disabled={busy}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Deadline</span>
                  <input
                    className="input"
                    type="datetime-local"
                    value={draft.deadline}
                    onChange={(event) => updateMilestone(index, { deadline: event.target.value })}
                    disabled={busy}
                  />
                </label>
                <button
                  type="button"
                  className="icon-btn danger"
                  title="Remove milestone"
                  aria-label={`Remove milestone #${index}`}
                  onClick={() => removeMilestone(index)}
                  disabled={busy || milestones.length <= 1}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="create-footer">
          <div className="total-chip">
            <span>Total budget</span>
            <strong>{formatIDRX(totalBudget)}</strong>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void handleCreateProgram()}
            disabled={busy || !wallet.account}
            title={!wallet.account ? "Connect a wallet first." : undefined}
          >
            {busy ? <Spinner size={13} /> : null}
            {actionKey === "create-approve"
              ? "Approving IDRX..."
              : actionKey === "create-program"
                ? "Creating program..."
                : "Create Program"}
          </button>
        </div>
        <p className="action-help">Requests MockIDRX approval if allowance is low.</p>
      </div>

      {hasVerifierRole ? (
        <div className="subcard verifier-card">
          <div className="subcard-head">
            <div>
              <h3>Verifier Helper</h3>
              <p>Connected wallet has VERIFIER_ROLE on BeneficiarySBT.</p>
            </div>
          </div>
          <div className="inline-form">
            <label className="field">
              <span className="field-label">Beneficiary address</span>
              <input
                className="input mono"
                placeholder="0x…"
                value={verifyAddress}
                onChange={(event) => setVerifyAddress(event.target.value)}
                disabled={busy}
              />
            </label>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void handleVerifyBeneficiary()}
              disabled={busy || !verifyAddress.trim()}
            >
              {actionKey === "verify-sbt" ? <Spinner size={13} /> : null}
              {actionKey === "verify-sbt" ? "Minting SBT..." : "Verify Beneficiary (Mint SBT)"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
