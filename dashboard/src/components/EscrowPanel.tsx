import {
  CheckCircle2,
  Clock,
  FileText,
  Landmark,
  Lock,
  RefreshCw,
  RotateCcw,
  Scale,
  Send,
  ShieldAlert,
  ShieldCheck,
  TreePine,
  XCircle,
} from "lucide-react";
import { ZeroAddress, type Signer } from "ethers";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { appConfig } from "../config";
import { useNow } from "../hooks/useNow";
import type { WalletState } from "../hooks/useWallet";
import {
  ABI_INTERFACES,
  getReadProvider,
  getSbtContract,
  getTokenContract,
  getVaultContract,
} from "../lib/contracts";
import {
  ZERO_ADDRESS,
  ZERO_HASH,
  decodeContractError,
  formatCountdown,
  formatIDRX,
  formatTimestamp,
  parseSafeIntegerInput,
  riskTierForScore,
  riskTierTone,
  shortenAddress,
  shortenHash,
} from "../lib/format";
import type { DashboardTab, MilestoneData, ProgramData } from "../types";
import { EscrowCreatePanel } from "./EscrowCreatePanel";
import { Badge, EmptyState, Notice, Panel, Spinner } from "./ui";

interface RawProgramResult {
  sponsor: string;
  beneficiary: string;
  treasury: string;
  normalChallengeWindow: bigint;
  extendedChallengeWindow: bigint;
  challengeBond: bigint;
  milestoneCount: bigint;
}

interface RawMilestoneResult {
  amount: bigint;
  deadline: bigint;
  status: number | bigint;
  reportHash: string;
  riskScore: number | bigint;
  challengeEndTime: bigint;
  requiresReviewerApproval: boolean;
  reviewerApproved: boolean;
  challenger: string;
  bondLocked: bigint;
}

function mapProgram(programId: number, raw: RawProgramResult): ProgramData {
  return {
    programId: BigInt(programId),
    sponsor: raw.sponsor,
    beneficiary: raw.beneficiary,
    treasury: raw.treasury,
    normalChallengeWindow: BigInt(raw.normalChallengeWindow),
    extendedChallengeWindow: BigInt(raw.extendedChallengeWindow),
    challengeBond: BigInt(raw.challengeBond),
    milestoneCount: Number(raw.milestoneCount),
  };
}

function mapMilestone(milestoneId: number, raw: RawMilestoneResult): MilestoneData {
  return {
    milestoneId,
    amount: BigInt(raw.amount),
    deadline: BigInt(raw.deadline),
    status: Number(raw.status),
    reportHash: raw.reportHash,
    riskScore: Number(raw.riskScore),
    challengeEndTime: BigInt(raw.challengeEndTime),
    requiresReviewerApproval: Boolean(raw.requiresReviewerApproval),
    reviewerApproved: Boolean(raw.reviewerApproved),
    challenger: raw.challenger,
    bondLocked: BigInt(raw.bondLocked),
  };
}

function ActionButton({
  children,
  onClick,
  variant = "secondary",
  disabled = false,
  loading = false,
  title,
}: {
  children: ReactNode;
  onClick: () => void;
  variant?: "primary" | "secondary" | "amber" | "danger";
  disabled?: boolean;
  loading?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      className={`btn btn-${variant} btn-sm`}
      onClick={onClick}
      disabled={disabled || loading}
      title={title}
    >
      {loading ? <Spinner size={12} /> : null}
      {children}
    </button>
  );
}

function MilestoneCard({
  milestone,
  program,
  nowMs,
  nowSec,
  actionKey,
  hasReviewerRole,
  onApprove,
  onChallenge,
  onResolve,
  onFinalize,
  onClawback,
}: {
  milestone: MilestoneData;
  program: ProgramData;
  nowMs: number;
  nowSec: bigint;
  actionKey: string | null;
  hasReviewerRole: boolean;
  onApprove: (milestone: MilestoneData) => void;
  onChallenge: (milestone: MilestoneData) => void;
  onResolve: (milestone: MilestoneData, uphold: boolean, reject: boolean) => void;
  onFinalize: (milestone: MilestoneData) => void;
  onClawback: (milestone: MilestoneData) => void;
}) {
  const m = milestone;
  const busy = actionKey !== null;
  const statusLabel = ["Pending", "ChallengeWindow", "Disputed", "Approved", "Paid", "Rejected", "ClawedBack"][
    m.status
  ] ?? `Unknown(${m.status})`;
  const statusTone = (["neutral", "amber", "amber", "sky", "emerald", "rose", "neutral"] as const)[
    m.status
  ] ?? "neutral";
  const hasSubmission = m.reportHash !== ZERO_HASH && Boolean(m.reportHash);
  const riskTier = riskTierForScore(m.riskScore);
  const windowActive = m.status === 1 && nowSec <= m.challengeEndTime;
  const windowExpired = m.status === 1 && nowSec > m.challengeEndTime;
  const approvalMissing = m.requiresReviewerApproval && !m.reviewerApproved;
  const pendingExpired = m.status === 0 && nowSec > m.deadline;
  const canFinalizeNow =
    m.status === 3 || (m.status === 1 && windowExpired && !approvalMissing);
  const hasChallenger = m.challenger !== ZERO_ADDRESS && m.challenger !== ZeroAddress;

  return (
    <article className="milestone-card">
      <div className="milestone-head">
        <div className="milestone-title">
          <span className="milestone-id">Milestone #{m.milestoneId}</span>
          {hasSubmission || m.riskScore > 0 ? (
            <Badge tone={riskTierTone(riskTier)}>
              Risk {riskTier.toUpperCase()} · {m.riskScore}/100
            </Badge>
          ) : null}
        </div>
        <Badge tone={statusTone} dot>
          {statusLabel}
        </Badge>
      </div>

      <div className="meta-grid">
        <div className="meta-item">
          <span>Nominal escrow</span>
          <strong className="mono">{formatIDRX(m.amount)}</strong>
        </div>
        <div className="meta-item">
          <span>Deadline</span>
          <strong>
            {formatTimestamp(m.deadline)}
            {m.status === 0 || m.status === 1 ? (
              <em className={pendingExpired || (m.status === 1 && !windowActive) ? "text-rose" : ""}>
                {" "}
                · {formatCountdown(m.deadline, nowMs)}
              </em>
            ) : null}
          </strong>
        </div>
        <div className="meta-item">
          <span>Report hash</span>
          <strong className="mono" title={hasSubmission ? m.reportHash : undefined}>
            {hasSubmission ? shortenHash(m.reportHash, 10, 8) : "—"}
          </strong>
        </div>
        <div className="meta-item">
          <span>Challenge end</span>
          <strong>
            {m.challengeEndTime > 0n ? (
              <>
                {formatTimestamp(m.challengeEndTime)}
                {m.status === 1 ? (
                  <em className={windowActive ? "text-amber" : "text-rose"}>
                    {" "}
                    · {formatCountdown(m.challengeEndTime, nowMs)}
                  </em>
                ) : null}
              </>
            ) : (
              "—"
            )}
          </strong>
        </div>
        {m.requiresReviewerApproval ? (
          <div className="meta-item">
            <span>Reviewer approval</span>
            <strong>
              <Badge tone={m.reviewerApproved ? "emerald" : "amber"}>
                {m.reviewerApproved ? "Approved" : "Menunggu reviewer"}
              </Badge>
            </strong>
          </div>
        ) : null}
        {m.bondLocked > 0n || hasChallenger ? (
          <div className="meta-item">
            <span>Challenger bond</span>
            <strong className="mono">
              {formatIDRX(m.bondLocked)}
              {hasChallenger ? ` · ${shortenAddress(m.challenger)}` : ""}
            </strong>
          </div>
        ) : null}
      </div>

      <div className="milestone-actions">
        {m.status === 0 ? (
          pendingExpired ? (
            <ActionButton
              variant="amber"
              onClick={() => onClawback(m)}
              loading={actionKey === `clawback-${m.milestoneId}`}
              disabled={busy}
            >
              <RotateCcw size={12} /> Clawback Expired ke Sponsor
            </ActionButton>
          ) : (
            <span className="action-help">
              Menunggu submitMilestone dari beneficiary (gunakan signature LPJ dari panel AI di bawah).
            </span>
          )
        ) : null}

        {m.status === 1 ? (
          <>
            {m.requiresReviewerApproval && !m.reviewerApproved ? (
              <ActionButton
                variant="amber"
                onClick={() => onApprove(m)}
                loading={actionKey === `approve-${m.milestoneId}`}
                disabled={busy || !hasReviewerRole}
                title={!hasReviewerRole ? "Butuh REVIEWER_ROLE pada GreenCSRVault." : undefined}
              >
                <ShieldCheck size={12} /> Approve Medium Risk
              </ActionButton>
            ) : null}

            {windowActive ? (
              <ActionButton
                variant="amber"
                onClick={() => onChallenge(m)}
                loading={actionKey === `challenge-${m.milestoneId}`}
                disabled={busy}
                title="Approve IDRX otomatis jika allowance challenge bond kurang."
              >
                <ShieldAlert size={12} /> Challenge · bond {formatIDRX(program.challengeBond)}
              </ActionButton>
            ) : null}

            {canFinalizeNow ? (
              <ActionButton
                variant="primary"
                onClick={() => onFinalize(m)}
                loading={actionKey === `finalize-${m.milestoneId}`}
                disabled={busy}
              >
                <Send size={12} /> Finalize & Pay
              </ActionButton>
            ) : windowExpired && approvalMissing ? (
              <ActionButton
                variant="secondary"
                onClick={() => onFinalize(m)}
                disabled
                title="Butuh approval REVIEWER_ROLE sebelum finalize."
              >
                <Lock size={12} /> Finalize & Pay (butuh reviewer)
              </ActionButton>
            ) : null}

            {windowActive ? (
              <span className="action-help">
                Finalize terbuka setelah challenge window berakhir ({formatCountdown(m.challengeEndTime, nowMs)}).
                Challenge bond akan di-approve otomatis bila perlu.
              </span>
            ) : null}
            {windowExpired && approvalMissing ? (
              <span className="action-help">
                Challenge window sudah berakhir, tetapi milestone risiko medium masih menunggu approval reviewer.
              </span>
            ) : null}
            {!hasReviewerRole && m.requiresReviewerApproval && !m.reviewerApproved ? (
              <span className="action-help">Wallet terhubung tidak memiliki REVIEWER_ROLE.</span>
            ) : null}
          </>
        ) : null}

        {m.status === 2 ? (
          <>
            <ActionButton
              variant="danger"
              onClick={() => onResolve(m, true, true)}
              loading={actionKey === `resolve-${m.milestoneId}-reject`}
              disabled={busy || !hasReviewerRole}
              title={!hasReviewerRole ? "Butuh REVIEWER_ROLE pada GreenCSRVault." : undefined}
            >
              <XCircle size={12} /> Uphold + Reject
            </ActionButton>
            <ActionButton
              variant="secondary"
              onClick={() => onResolve(m, true, false)}
              loading={actionKey === `resolve-${m.milestoneId}-reset`}
              disabled={busy || !hasReviewerRole}
              title={!hasReviewerRole ? "Butuh REVIEWER_ROLE pada GreenCSRVault." : undefined}
            >
              <RotateCcw size={12} /> Uphold + Reset Pending
            </ActionButton>
            <ActionButton
              variant="primary"
              onClick={() => onResolve(m, false, false)}
              loading={actionKey === `resolve-${m.milestoneId}-approve`}
              disabled={busy || !hasReviewerRole}
              title={!hasReviewerRole ? "Butuh REVIEWER_ROLE pada GreenCSRVault." : undefined}
            >
              <CheckCircle2 size={12} /> Tolak Challenge + Approve
            </ActionButton>
            <span className="action-help">
              {hasReviewerRole
                ? "resolveDispute: uphold=true + reject=true → Rejected; uphold=false → Approved dan bond disita ke treasury."
                : "Hanya REVIEWER_ROLE yang dapat memutuskan sengketa."}
            </span>
          </>
        ) : null}

        {m.status === 3 ? (
          <ActionButton
            variant="primary"
            onClick={() => onFinalize(m)}
            loading={actionKey === `finalize-${m.milestoneId}`}
            disabled={busy}
          >
            <Send size={12} /> Finalize & Pay
          </ActionButton>
        ) : null}

        {m.status === 4 ? (
          <span className="action-help success-text">
            <CheckCircle2 size={13} /> Dana sudah dibayarkan ke beneficiary.
          </span>
        ) : null}

        {m.status === 5 ? (
          <>
            <ActionButton
              variant="amber"
              onClick={() => onClawback(m)}
              loading={actionKey === `clawback-${m.milestoneId}`}
              disabled={busy}
            >
              <RotateCcw size={12} /> Clawback Expired ke Sponsor
            </ActionButton>
            <span className="action-help">Milestone Rejected dapat di-clawback oleh siapa pun.</span>
          </>
        ) : null}

        {m.status === 6 ? (
          <span className="action-help">
            <CheckCircle2 size={13} /> Dana sudah dikembalikan ke sponsor.
          </span>
        ) : null}
      </div>
    </article>
  );
}

export function EscrowPanel({
  wallet,
  refreshSignal,
  onChainChange,
  onNavigate,
}: {
  wallet: WalletState;
  refreshSignal: number;
  onChainChange: () => void;
  onNavigate: (tab: DashboardTab) => void;
}) {
  const [programs, setPrograms] = useState<ProgramData[]>([]);
  const [programsLoading, setProgramsLoading] = useState(false);
  const [programsError, setProgramsError] = useState<string | null>(null);
  const [selectedProgramId, setSelectedProgramId] = useState("");
  const [manualProgramId, setManualProgramId] = useState("1");
  const [manualLoading, setManualLoading] = useState(false);

  const [milestones, setMilestones] = useState<MilestoneData[]>([]);
  const [milestonesLoading, setMilestonesLoading] = useState(false);
  const [milestonesError, setMilestonesError] = useState<string | null>(null);

  const [localRefresh, setLocalRefresh] = useState(0);
  const [actionKey, setActionKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [hasReviewerRole, setHasReviewerRole] = useState(false);
  const [hasVerifierRole, setHasVerifierRole] = useState(false);
  const [tokenBalance, setTokenBalance] = useState<bigint | null>(null);
  const [finalMilestonePaid, setFinalMilestonePaid] = useState<boolean | null>(null);

  const nowMs = useNow(1000);
  const nowSec = BigInt(Math.floor(nowMs / 1000));

  const loadPrograms = useCallback(async (): Promise<ProgramData[]> => {
    if (!appConfig.addresses.vault) {
      setPrograms([]);
      setProgramsError(null);
      setProgramsLoading(false);
      return [];
    }
    setProgramsLoading(true);
    setProgramsError(null);
    try {
      const provider = getReadProvider();
      await provider.getBlockNumber();
      const vault = getVaultContract(provider);
      const found: ProgramData[] = [];
      for (let id = 1; id <= 25; id += 1) {
        try {
          const raw = await vault.getProgram(BigInt(id));
          found.push(mapProgram(id, raw as unknown as RawProgramResult));
        } catch {
          break;
        }
      }
      setPrograms(found);
      setSelectedProgramId((current) =>
        current && found.some((program) => program.programId.toString() === current)
          ? current
          : (found[0]?.programId.toString() ?? ""),
      );
      return found;
    } catch (loadError) {
      setProgramsError(decodeContractError(loadError, ABI_INTERFACES));
      setPrograms([]);
      return [];
    } finally {
      setProgramsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPrograms();
  }, [refreshSignal, localRefresh, loadPrograms]);

  const selectedProgram = useMemo(
    () => programs.find((program) => program.programId.toString() === selectedProgramId) ?? null,
    [programs, selectedProgramId],
  );

  useEffect(() => {
    let cancelled = false;
    if (!selectedProgram) {
      setMilestones([]);
      setMilestonesError(null);
      return;
    }
    setMilestonesLoading(true);
    setMilestonesError(null);
    const vault = getVaultContract(getReadProvider());
    const requests = Array.from({ length: selectedProgram.milestoneCount }, (_, index) =>
      vault
        .getMilestone(selectedProgram.programId, BigInt(index))
        .then((raw: unknown) => mapMilestone(index, raw as RawMilestoneResult)),
    );
    Promise.all(requests)
      .then((loaded) => {
        if (!cancelled) setMilestones(loaded);
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setMilestonesError(decodeContractError(loadError, ABI_INTERFACES));
          setMilestones([]);
        }
      })
      .finally(() => {
        if (!cancelled) setMilestonesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedProgram, refreshSignal, localRefresh]);

  useEffect(() => {
    let cancelled = false;
    if (!selectedProgram || !appConfig.addresses.vault) {
      setFinalMilestonePaid(null);
      return;
    }
    const vault = getVaultContract(getReadProvider());
    vault
      .isFinalMilestonePaid(selectedProgram.programId)
      .then((paid: boolean) => {
        if (!cancelled) setFinalMilestonePaid(Boolean(paid));
      })
      .catch(() => {
        if (!cancelled) setFinalMilestonePaid(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedProgram, refreshSignal, localRefresh]);

  useEffect(() => {
    const account = wallet.account;
    let cancelled = false;
    if (!account) {
      setHasReviewerRole(false);
      setHasVerifierRole(false);
      return;
    }
    const run = async () => {
      let reviewer = false;
      let verifier = false;
      try {
        if (appConfig.addresses.vault) {
          const vault = getVaultContract(getReadProvider());
          const role = (await vault.REVIEWER_ROLE()) as string;
          reviewer = Boolean(await vault.hasRole(role, account));
        }
      } catch {
        reviewer = false;
      }
      try {
        if (appConfig.addresses.sbt) {
          const sbt = getSbtContract(getReadProvider());
          const role = (await sbt.VERIFIER_ROLE()) as string;
          verifier = Boolean(await sbt.hasRole(role, account));
        }
      } catch {
        verifier = false;
      }
      if (!cancelled) {
        setHasReviewerRole(reviewer);
        setHasVerifierRole(verifier);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [wallet.account, refreshSignal, localRefresh]);

  useEffect(() => {
    const account = wallet.account;
    let cancelled = false;
    if (!account || !appConfig.addresses.token) {
      setTokenBalance(null);
      return;
    }
    getTokenContract(getReadProvider())
      .balanceOf(account)
      .then((balance: bigint) => {
        if (!cancelled) setTokenBalance(BigInt(balance));
      })
      .catch(() => {
        if (!cancelled) setTokenBalance(null);
      });
    return () => {
      cancelled = true;
    };
  }, [wallet.account, refreshSignal, localRefresh]);

  const requireSigner = (): Signer | null => {
    if (!wallet.signer || !wallet.account) {
      setActionError("Hubungkan wallet terlebih dahulu untuk mengirim transaksi.");
      return null;
    }
    if (!wallet.isCorrectChain) {
      setActionError(`Pindah ke jaringan ${appConfig.network.name} (${appConfig.chainId}) terlebih dahulu.`);
      return null;
    }
    return wallet.signer;
  };

  const markChanged = () => {
    setLocalRefresh((value) => value + 1);
    onChainChange();
  };

  const runMilestoneAction = async (
    key: string,
    successMessage: string,
    action: (signer: Signer, program: ProgramData) => Promise<void>,
  ) => {
    setActionError(null);
    setActionSuccess(null);
    const signer = requireSigner();
    if (!signer || !selectedProgram) return;
    setActionKey(key);
    try {
      await action(signer, selectedProgram);
      setActionSuccess(successMessage);
      markChanged();
    } catch (actionFailure) {
      setActionError(decodeContractError(actionFailure, ABI_INTERFACES));
    } finally {
      setActionKey(null);
    }
  };

  const handleApprove = (milestone: MilestoneData) => {
    void runMilestoneAction(
      `approve-${milestone.milestoneId}`,
      `Milestone #${milestone.milestoneId} disetujui reviewer.`,
      async (signer, program) => {
        const vault = getVaultContract(signer);
        const tx = await vault.approveMediumRisk(program.programId, BigInt(milestone.milestoneId));
        await tx.wait();
      },
    );
  };

  const handleChallenge = (milestone: MilestoneData) => {
    const account = wallet.account;
    if (!account) {
      setActionError("Hubungkan wallet terlebih dahulu.");
      return;
    }
    void runMilestoneAction(
      `challenge-${milestone.milestoneId}`,
      `Challenge milestone #${milestone.milestoneId} diajukan dan bond terkunci.`,
      async (signer, program) => {
        if (!appConfig.addresses.token || !appConfig.addresses.vault) {
          throw new Error("Konfigurasi token atau vault belum lengkap.");
        }
        const token = getTokenContract(signer);
        const vault = getVaultContract(signer);
        const bond = program.challengeBond;
        const allowance = BigInt(await token.allowance(account, appConfig.addresses.vault));
        if (allowance < bond) {
          const approveTx = await token.approve(appConfig.addresses.vault, bond);
          await approveTx.wait();
        }
        const tx = await vault.challengeMilestone(program.programId, BigInt(milestone.milestoneId));
        await tx.wait();
      },
    );
  };

  const handleResolve = (milestone: MilestoneData, uphold: boolean, reject: boolean) => {
    const suffix = uphold ? (reject ? "reject" : "reset") : "approve";
    const label = uphold
      ? reject
        ? "Challenge di-upheld; milestone ditandai Rejected."
        : "Challenge di-upheld; milestone dikembalikan ke Pending."
      : "Challenge ditolak; milestone menjadi Approved.";
    void runMilestoneAction(
      `resolve-${milestone.milestoneId}-${suffix}`,
      `Milestone #${milestone.milestoneId}: ${label}`,
      async (signer, program) => {
        const vault = getVaultContract(signer);
        const tx = await vault.resolveDispute(
          program.programId,
          BigInt(milestone.milestoneId),
          uphold,
          reject,
        );
        await tx.wait();
      },
    );
  };

  const handleFinalize = (milestone: MilestoneData) => {
    void runMilestoneAction(
      `finalize-${milestone.milestoneId}`,
      `Milestone #${milestone.milestoneId} berhasil difinalisasi dan dibayarkan.`,
      async (signer, program) => {
        const vault = getVaultContract(signer);
        const tx = await vault.finalizeAndPay(program.programId, BigInt(milestone.milestoneId));
        await tx.wait();
      },
    );
  };

  const handleClawback = (milestone: MilestoneData) => {
    void runMilestoneAction(
      `clawback-${milestone.milestoneId}`,
      `Milestone #${milestone.milestoneId} berhasil di-clawback ke sponsor.`,
      async (signer, program) => {
        const vault = getVaultContract(signer);
        const tx = await vault.clawbackExpired(program.programId, BigInt(milestone.milestoneId));
        await tx.wait();
      },
    );
  };

  const handleProgramCreated = async () => {
    const found = await loadPrograms();
    const newest = found[found.length - 1];
    if (newest) setSelectedProgramId(newest.programId.toString());
    setLocalRefresh((value) => value + 1);
    onChainChange();
  };

  const handleManualLoad = async () => {
    setProgramsError(null);
    let id: number;
    try {
      id = parseSafeIntegerInput(manualProgramId, "Program ID", { min: 1 });
    } catch (parseError) {
      setProgramsError(parseError instanceof Error ? parseError.message : "Program ID tidak valid.");
      return;
    }
    if (programs.some((program) => program.programId.toString() === String(id))) {
      setSelectedProgramId(String(id));
      return;
    }
    if (!appConfig.addresses.vault) {
      setProgramsError("VITE_GREEN_CSR_VAULT_ADDRESS belum diatur.");
      return;
    }
    setManualLoading(true);
    try {
      const vault = getVaultContract(getReadProvider());
      const raw = await vault.getProgram(BigInt(id));
      const loaded = mapProgram(id, raw as unknown as RawProgramResult);
      setPrograms((current) =>
        [...current.filter((program) => program.programId !== loaded.programId), loaded].sort((a, b) =>
          a.programId < b.programId ? -1 : 1,
        ),
      );
      setSelectedProgramId(String(id));
    } catch (loadError) {
      setProgramsError(decodeContractError(loadError, ABI_INTERFACES));
    } finally {
      setManualLoading(false);
    }
  };

  return (
    <Panel
      icon={<Landmark size={19} />}
      eyebrow="Escrow Lifecycle"
      title="Program & Milestone Escrow"
      description="Program ID 1-based, milestone ID 0-based. Aksi muncul sesuai status milestone dan role wallet."
      actions={
        <>
          {wallet.account ? (
            <Badge tone={hasReviewerRole ? "emerald" : "neutral"} title="REVIEWER_ROLE pada GreenCSRVault">
              {hasReviewerRole ? "Reviewer role aktif" : "Tanpa REVIEWER_ROLE"}
            </Badge>
          ) : null}
          {selectedProgram && finalMilestonePaid ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onNavigate("impact")}
            >
              <TreePine size={12} /> Lanjut ke Impact
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void loadPrograms()}
            disabled={programsLoading || !appConfig.addresses.vault}
          >
            {programsLoading ? <Spinner size={12} /> : <RefreshCw size={12} />}
            Muat ulang
          </button>
        </>
      }
    >
      {actionError ? <Notice tone="rose">{actionError}</Notice> : null}
      {actionSuccess ? <Notice tone="emerald">{actionSuccess}</Notice> : null}

      <div className="escrow-grid">
        <EscrowCreatePanel
          wallet={wallet}
          hasVerifierRole={hasVerifierRole}
          tokenBalance={tokenBalance}
          onProgramCreated={handleProgramCreated}
          onChainChanged={markChanged}
        />

        <div className="stack">
          <div className="subcard">
            <div className="subcard-head">
              <div>
                <h3>
                  <Scale size={14} /> Program & Milestone
                </h3>
                <p>Pilih program yang sudah terdeteksi atau muat ID program secara manual.</p>
              </div>
              {selectedProgram && finalMilestonePaid !== null ? (
                <Badge tone={finalMilestonePaid ? "emerald" : "neutral"}>
                  Final milestone {finalMilestonePaid ? "Paid" : "Belum Paid"}
                </Badge>
              ) : null}
            </div>

            <div className="program-toolbar">
              <label className="field grow">
                <span className="field-label">Selector program</span>
                <select
                  className="input"
                  value={selectedProgramId}
                  onChange={(event) => setSelectedProgramId(event.target.value)}
                  disabled={programsLoading || programs.length === 0}
                >
                  {programs.length === 0 ? <option value="">Belum ada program</option> : null}
                  {programs.map((program) => (
                    <option key={program.programId.toString()} value={program.programId.toString()}>
                      Program #{program.programId.toString()} · {shortenAddress(program.beneficiary)} ·{" "}
                      {program.milestoneCount} milestone
                    </option>
                  ))}
                </select>
              </label>
              <div className="manual-load">
                <label className="field">
                  <span className="field-label">ID manual</span>
                  <input
                    className="input mono"
                    inputMode="numeric"
                    value={manualProgramId}
                    onChange={(event) => setManualProgramId(event.target.value)}
                    disabled={manualLoading || !appConfig.addresses.vault}
                  />
                </label>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void handleManualLoad()}
                  disabled={manualLoading || !appConfig.addresses.vault}
                >
                  {manualLoading ? <Spinner size={12} /> : null}
                  Muat ID
                </button>
              </div>
            </div>

            {programsError ? <Notice tone="rose">{programsError}</Notice> : null}

            {!appConfig.addresses.vault ? (
              <EmptyState icon={<FileText size={20} />} title="Preview mode on-chain">
                Isi <code>VITE_GREEN_CSR_VAULT_ADDRESS</code> di dashboard/.env untuk membaca program dan
                milestone on-chain.
              </EmptyState>
            ) : programsLoading && programs.length === 0 ? (
              <div className="loading-row">
                <Spinner size={15} /> Memindai program on-chain…
              </div>
            ) : !selectedProgram ? (
              <EmptyState icon={<FileText size={20} />} title="Belum ada program">
                Buat program pertama melalui form Create Program. Pastikan beneficiary sudah memiliki
                BeneficiarySBT aktif.
              </EmptyState>
            ) : (
              <>
                <div className="program-summary">
                  <div className="meta-item">
                    <span>Sponsor</span>
                    <strong className="mono" title={selectedProgram.sponsor}>
                      {shortenAddress(selectedProgram.sponsor)}
                    </strong>
                  </div>
                  <div className="meta-item">
                    <span>Beneficiary</span>
                    <strong className="mono" title={selectedProgram.beneficiary}>
                      {shortenAddress(selectedProgram.beneficiary)}
                    </strong>
                  </div>
                  <div className="meta-item">
                    <span>Treasury</span>
                    <strong className="mono" title={selectedProgram.treasury}>
                      {shortenAddress(selectedProgram.treasury)}
                    </strong>
                  </div>
                  <div className="meta-item">
                    <span>Challenge bond</span>
                    <strong className="mono">{formatIDRX(selectedProgram.challengeBond)}</strong>
                  </div>
                  <div className="meta-item">
                    <span>Normal window</span>
                    <strong className="mono">{selectedProgram.normalChallengeWindow.toString()} detik</strong>
                  </div>
                  <div className="meta-item">
                    <span>Extended window</span>
                    <strong className="mono">{selectedProgram.extendedChallengeWindow.toString()} detik</strong>
                  </div>
                </div>

                {milestonesError ? <Notice tone="rose">{milestonesError}</Notice> : null}
                {milestonesLoading ? (
                  <div className="loading-row">
                    <Spinner size={15} /> Memuat milestone…
                  </div>
                ) : milestones.length === 0 ? (
                  <EmptyState icon={<Clock size={20} />} title="Milestone tidak ditemukan">
                    Program ini belum memiliki data milestone yang dapat dibaca.
                  </EmptyState>
                ) : (
                  <div className="milestone-list">
                    {milestones.map((milestone) => (
                      <MilestoneCard
                        key={milestone.milestoneId}
                        milestone={milestone}
                        program={selectedProgram}
                        nowMs={nowMs}
                        nowSec={nowSec}
                        actionKey={actionKey}
                        hasReviewerRole={hasReviewerRole}
                        onApprove={handleApprove}
                        onChallenge={handleChallenge}
                        onResolve={handleResolve}
                        onFinalize={handleFinalize}
                        onClawback={handleClawback}
                      />
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </Panel>
  );
}
