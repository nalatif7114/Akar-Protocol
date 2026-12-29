import { formatUnits, parseUnits, type Interface } from "ethers";

import type { RiskTier, Tone } from "../types";

export const IDRX_DECIMALS = 6;
export const ZERO_HASH = `0x${"0".repeat(64)}`;
export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

export const MILESTONE_STATUS_LABELS = [
  "Pending",
  "ChallengeWindow",
  "Disputed",
  "Approved",
  "Paid",
  "Rejected",
  "ClawedBack",
] as const;

export const CERTIFICATE_STATUS_LABELS = ["None", "Active", "Frozen", "Retired"] as const;

export const MILESTONE_STATUS_TONES: Tone[] = [
  "neutral",
  "amber",
  "amber",
  "emerald",
  "emerald",
  "rose",
  "neutral",
];

export const CERTIFICATE_STATUS_TONES: Tone[] = ["neutral", "emerald", "rose", "neutral"];

export function milestoneStatusTone(status: number): Tone {
  return MILESTONE_STATUS_TONES[status] ?? "neutral";
}

export function certificateStatusTone(status: number): Tone {
  return CERTIFICATE_STATUS_TONES[status] ?? "neutral";
}

export function riskTierForScore(score: number): RiskTier {
  if (score <= 30) return "low";
  if (score <= 70) return "medium";
  return "high";
}

export function riskTierTone(tier: RiskTier): Tone {
  if (tier === "low") return "emerald";
  if (tier === "medium") return "amber";
  return "rose";
}

export function riskTierLabel(tier: RiskTier): string {
  return `${tier.charAt(0).toUpperCase()}${tier.slice(1)} risk`;
}

export function formatTokenAmount(value: bigint, decimals = IDRX_DECIMALS, maxFractionDigits = 4): string {
  const raw = formatUnits(value, decimals);
  const [whole, fraction = ""] = raw.split(".");
  const wholeFormatted = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const trimmedFraction = fraction.slice(0, maxFractionDigits).replace(/0+$/, "");
  return trimmedFraction.length > 0 ? `${wholeFormatted}.${trimmedFraction}` : wholeFormatted;
}

export function formatIDRX(value: bigint, maxFractionDigits = 4): string {
  return `${formatTokenAmount(value, IDRX_DECIMALS, maxFractionDigits)} IDRX`;
}

export function formatIdrxInput(value: bigint): string {
  const raw = formatUnits(value, IDRX_DECIMALS);
  if (!raw.includes(".")) return raw;
  const trimmed = raw.replace(/0+$/, "").replace(/\.$/, "");
  return trimmed || "0";
}

export function parseIdrxToBase(value: string): bigint {
  const trimmed = value.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(trimmed)) {
    throw new Error("IDRX amount must be a number >= 0 with up to 6 decimals.");
  }
  return parseUnits(trimmed, IDRX_DECIMALS);
}

export function parseSafeIntegerInput(
  value: string,
  label: string,
  options: { min?: number; max?: number } = {},
): number {
  const { min = 0, max = Number.MAX_SAFE_INTEGER } = options;
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`${label} must be an integer >= ${min}.`);
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${label} is outside the safe range (${min}–${max}).`);
  }
  return parsed;
}

export function tryParseSafeInteger(value: string, min = 0): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= min ? parsed : null;
}

export function bigintToJsonNumber(value: bigint, label: string): number {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(`${label} is too large for a safe JSON number.`);
  }
  return Number(value);
}

export function shortenAddress(value: string, start = 6, end = 4): string {
  if (!value || value.length <= start + end + 1) return value;
  return `${value.slice(0, start)}…${value.slice(-end)}`;
}

export function shortenHash(value: string, start = 10, end = 8): string {
  if (!value || value.length <= start + end + 1) return value;
  return `${value.slice(0, start)}…${value.slice(-end)}`;
}

export function shortenMiddle(value: string, start = 10, end = 8): string {
  if (!value || value.length <= start + end + 3) return value;
  return `${value.slice(0, start)}...${value.slice(-end)}`;
}

export function shortStatusReason(reason: string | null): string | null {
  if (!reason) return null;
  if (reason.includes("VITE_") || reason.includes("not configured")) {
    return "Preview: contract addresses are not configured (see banner).";
  }
  if (reason.startsWith("Connect a wallet") || reason.startsWith("Connect a beneficiary")) {
    return "Connect a wallet first.";
  }
  if (reason.startsWith("No EVM wallet")) return "No EVM wallet detected.";
  if (reason.startsWith("Switch to")) return "Switch wallet network first.";
  if (reason.length > 72) return `${reason.slice(0, 69).trimEnd()}…`;
  return reason;
}

export function formatTimestamp(seconds: bigint | number): string {
  const numeric = typeof seconds === "bigint" ? Number(seconds) : seconds;
  if (!Number.isFinite(numeric) || numeric <= 0) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(numeric * 1000));
}

export function formatUnixSeconds(seconds: bigint | number): string {
  const numeric = typeof seconds === "bigint" ? Number(seconds) : seconds;
  if (!Number.isFinite(numeric) || numeric <= 0) return "—";
  return new Date(numeric * 1000).toLocaleString("en-GB", { hour12: false });
}

export function formatCountdown(targetSeconds: bigint | number, nowMs = Date.now()): string {
  const target = typeof targetSeconds === "bigint" ? Number(targetSeconds) : targetSeconds;
  if (!Number.isFinite(target) || target <= 0) return "—";
  const diff = Math.floor(target - nowMs / 1000);
  if (diff <= 0) return "Expired";
  const days = Math.floor(diff / 86400);
  const hours = Math.floor((diff % 86400) / 3600);
  const minutes = Math.floor((diff % 3600) / 60);
  const seconds = diff % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0 || days > 0) parts.push(`${hours}h`);
  if (minutes > 0 || hours > 0 || days > 0) parts.push(`${minutes}m`);
  parts.push(`${seconds}s`);
  return parts.join(" ");
}

export function isExpired(targetSeconds: bigint | number, nowMs = Date.now()): boolean {
  const target = typeof targetSeconds === "bigint" ? Number(targetSeconds) : targetSeconds;
  if (!Number.isFinite(target) || target <= 0) return false;
  return Math.floor(nowMs / 1000) > target;
}

export function toLocalDateTimeInput(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000);
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}`;
}

export function parseLocalDateTimeToSeconds(value: string, label: string): number {
  if (!value.trim()) throw new Error(`${label} is required.`);
  const ms = new Date(value).getTime();
  if (!Number.isFinite(ms)) throw new Error(`${label} is invalid.`);
  return Math.floor(ms / 1000);
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : "Unknown error.";
}

const CUSTOM_ERROR_MESSAGES: Record<string, string> = {
  ZeroAddress: "Zero address is not allowed.",
  ZeroAmount: "Amount must be greater than 0.",
  InvalidProgramConfig: "Invalid challenge window or challenge bond configuration.",
  InvalidMilestoneArray: "Milestone list is empty or lengths do not match.",
  InvalidDeadline: "Milestone deadline must be in the future.",
  ProgramNotFound: "Program not found.",
  MilestoneNotFound: "Milestone not found.",
  NotBeneficiary: "Only the program beneficiary can call this action.",
  BeneficiaryNotVerified: "Beneficiary does not hold an active SBT.",
  InvalidMilestoneStatus: "Milestone status does not allow this action.",
  AttestationMismatch: "Attestation does not match the program, milestone, or parcel.",
  MilestoneExpired: "Milestone deadline has passed.",
  MilestoneNotExpired: "Milestone deadline has not passed.",
  ChallengeWindowActive: "Challenge window is still open.",
  ChallengeWindowClosed: "Challenge window is closed.",
  ReviewerApprovalRequired: "Medium-risk milestone requires reviewer approval.",
  DisputeAlreadyResolved: "Dispute is already resolved or the milestone is not Disputed.",
  SoulboundNonTransferable: "SBT is soulbound and cannot be transferred.",
  AlreadyVerified: "Account already holds an active SBT.",
  NotVerified: "Account does not hold an active SBT.",
  AttestationExpired: "Attestation has expired.",
  InvalidRiskScore: "Risk score is outside 0–100.",
  InvalidNdviBps: "NDVI bps is outside 0–10,000.",
  NonceAlreadyUsed: "Attestation nonce was already used for this program.",
  InvalidSigner: "Signature is not from an authorized role signer.",
  FutureObservation: "observedAt is in the future.",
  StaleOracleData: "Oracle data is stale.",
  InvalidOracleAge: "Invalid max oracle age configuration.",
  InvalidVintageYear: "Vintage year must be greater than 0.",
  InvalidThresholdConfig: "Invalid registry threshold configuration.",
  FinalMilestoneNotPaid: "The program's final milestone is not Paid.",
  ParcelAlreadyClaimed: "Parcel root is already claimed by another certificate.",
  CertificateAlreadyMinted: "A certificate for this program and vintage already exists.",
  CertificateNotFound: "Certificate not found.",
  CertificateNotActive: "Certificate is not Active.",
  CertificateFrozen: "Frozen certificate is locked and cannot be transferred or retired.",
  NonMonotonicObservation: "observedAt must be newer than the last observation.",
  BelowMinNdvi: "NDVI is below the registry minimum.",
  HotspotLimitExceeded: "Hotspot count exceeds the registry limit.",
  NoAnomalyDetected: "Satellite data shows no anomaly.",
  ERC20InsufficientBalance: "Insufficient IDRX balance.",
  ERC20InsufficientAllowance: "IDRX allowance is too low; approve first.",
  OwnableUnauthorizedAccount: "Only the token owner can perform this action.",
  EnforcedPause: "Contract is paused.",
  ExpectedPause: "Contract is not paused.",
  SafeERC20FailedOperation: "ERC-20 token transfer failed.",
  ERC1155InsufficientBalance: "Insufficient ERC-1155 certificate balance.",
  AccessControlUnauthorizedAccount: "Account lacks the required role.",
};

function customErrorMessage(name: string, args: readonly unknown[] = []): string {
  const base = CUSTOM_ERROR_MESSAGES[name] ?? "Transaction rejected by contract.";
  const renderedArgs = args
    .map((arg) => {
      if (typeof arg === "string") return shortenAddress(arg);
      return String(arg);
    })
    .join(", ");
  return renderedArgs ? `${base} (${name}: ${renderedArgs})` : `${base} (${name})`;
}

function findRevertName(error: unknown): { name: string; args: readonly unknown[] } | null {
  if (!error || typeof error !== "object") return null;
  const record = error as Record<string, unknown>;
  const revert = record.revert;
  if (revert && typeof revert === "object") {
    const revertRecord = revert as { name?: unknown; args?: unknown };
    if (typeof revertRecord.name === "string") {
      return {
        name: revertRecord.name,
        args: Array.isArray(revertRecord.args) ? revertRecord.args : [],
      };
    }
  }
  return null;
}

function collectErrorData(error: unknown, seen: WeakSet<object>, depth = 0): string[] {
  if (depth > 4 || !error || typeof error !== "object") return [];
  if (seen.has(error)) return [];
  seen.add(error);
  const record = error as Record<string, unknown>;
  const found: string[] = [];
  if (typeof record.data === "string" && /^0x[0-9a-fA-F]{8,}$/.test(record.data)) {
    found.push(record.data);
  }
  for (const key of ["error", "info", "originalError", "cause"]) {
    const nested = record[key];
    if (nested && typeof nested === "object") {
      found.push(...collectErrorData(nested, seen, depth + 1));
    }
  }
  return found;
}

export function decodeContractError(error: unknown, interfaces: Interface[]): string {
  if (!error) return "Transaction failed.";
  if (typeof error === "object") {
    const record = error as { code?: unknown; message?: unknown; shortMessage?: unknown; reason?: unknown };
    const code = String(record.code ?? "");
    const message = typeof record.message === "string" ? record.message : "";
    if (code === "4001" || code === "ACTION_REJECTED" || /user rejected|user denied/i.test(message)) {
      return "Transaction rejected in wallet.";
    }
    if (code === "INSUFFICIENT_FUNDS") {
      return "Insufficient ETH to pay gas.";
    }
  }

  const revert = findRevertName(error);
  if (revert) return customErrorMessage(revert.name, revert.args);

  const dataCandidates = collectErrorData(error, new WeakSet<object>());
  for (const data of dataCandidates) {
    for (const iface of interfaces) {
      try {
        const parsed = iface.parseError(data);
        if (parsed) {
          return customErrorMessage(parsed.name, Array.from(parsed.args));
        }
      } catch {
        // Try the next ABI interface.
      }
    }
  }

  if (error && typeof error === "object") {
    const record = error as { shortMessage?: unknown; reason?: unknown; message?: unknown };
    if (typeof record.reason === "string" && record.reason.trim()) {
      return record.reason.trim().slice(0, 220);
    }
    if (typeof record.shortMessage === "string" && record.shortMessage.trim()) {
      return record.shortMessage.trim().slice(0, 220);
    }
    if (typeof record.message === "string" && record.message.trim()) {
      const firstLine = record.message.split("\n")[0]?.trim() ?? "";
      if (firstLine) return firstLine.slice(0, 220);
    }
  }
  return errorMessage(error).slice(0, 220);
}
