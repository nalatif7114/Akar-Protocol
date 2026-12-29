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
  "sky",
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
    throw new Error("Nominal IDRX harus angka >= 0 dengan maksimal 6 desimal.");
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
    throw new Error(`${label} harus bilangan bulat >= ${min}.`);
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${label} di luar batas aman (${min}–${max}).`);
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
    throw new Error(`${label} terlalu besar untuk dikirim sebagai angka JSON yang aman.`);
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
  if (reason.includes("VITE_")) return "Preview: alamat kontrak belum diatur di banner atas.";
  if (reason.startsWith("Hubungkan wallet")) return "Hubungkan wallet terlebih dahulu.";
  if (reason.startsWith("Wallet EVM")) return "Wallet EVM tidak terdeteksi.";
  if (reason.startsWith("Pindah ke jaringan")) return "Jaringan wallet belum sesuai.";
  if (reason.length > 72) return `${reason.slice(0, 69).trimEnd()}…`;
  return reason;
}

export function formatTimestamp(seconds: bigint | number): string {
  const numeric = typeof seconds === "bigint" ? Number(seconds) : seconds;
  if (!Number.isFinite(numeric) || numeric <= 0) return "—";
  return new Intl.DateTimeFormat("id-ID", {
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
  if (diff <= 0) return "Kedaluwarsa";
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
  if (!value.trim()) throw new Error(`${label} wajib diisi.`);
  const ms = new Date(value).getTime();
  if (!Number.isFinite(ms)) throw new Error(`${label} tidak valid.`);
  return Math.floor(ms / 1000);
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : "Terjadi kesalahan tidak diketahui.";
}

const CUSTOM_ERROR_MESSAGES: Record<string, string> = {
  ZeroAddress: "Alamat nol tidak diizinkan.",
  ZeroAmount: "Nominal harus lebih dari 0.",
  InvalidProgramConfig: "Konfigurasi challenge window atau challenge bond tidak valid.",
  InvalidMilestoneArray: "Daftar milestone kosong atau panjangnya tidak cocok.",
  InvalidDeadline: "Deadline milestone harus di masa depan.",
  ProgramNotFound: "Program tidak ditemukan.",
  MilestoneNotFound: "Milestone tidak ditemukan.",
  NotBeneficiary: "Hanya beneficiary program yang dapat memanggil aksi ini.",
  BeneficiaryNotVerified: "Beneficiary belum memiliki SBT aktif.",
  InvalidMilestoneStatus: "Status milestone tidak sesuai untuk aksi ini.",
  AttestationMismatch: "Attestation tidak cocok dengan program/milestone/parcel.",
  MilestoneExpired: "Deadline milestone sudah lewat.",
  MilestoneNotExpired: "Milestone belum melewati deadline.",
  ChallengeWindowActive: "Challenge window masih terbuka.",
  ChallengeWindowClosed: "Challenge window sudah ditutup.",
  ReviewerApprovalRequired: "Milestone risiko medium butuh approval reviewer.",
  DisputeAlreadyResolved: "Sengketa sudah diputuskan atau milestone bukan Disputed.",
  SoulboundNonTransferable: "SBT bersifat soulbound dan tidak dapat ditransfer.",
  AlreadyVerified: "Akun sudah memiliki SBT aktif.",
  NotVerified: "Akun tidak memiliki SBT aktif.",
  AttestationExpired: "Attestation sudah kedaluwarsa.",
  InvalidRiskScore: "Risk score di luar batas 0–100.",
  InvalidNdviBps: "NDVI bps di luar batas 0–10.000.",
  NonceAlreadyUsed: "Nonce attestation sudah pernah dipakai untuk program ini.",
  InvalidSigner: "Signature tidak berasal dari signer dengan role yang benar.",
  FutureObservation: "observedAt berada di masa depan.",
  StaleOracleData: "Data oracle terlalu lama (stale).",
  InvalidOracleAge: "Konfigurasi max oracle age tidak valid.",
  InvalidVintageYear: "Vintage year harus lebih dari 0.",
  InvalidThresholdConfig: "Konfigurasi threshold registry tidak valid.",
  FinalMilestoneNotPaid: "Final milestone program belum berstatus Paid.",
  ParcelAlreadyClaimed: "Parcel root sudah diklaim sertifikat lain.",
  CertificateAlreadyMinted: "Sertifikat untuk program & vintage ini sudah ada.",
  CertificateNotFound: "Sertifikat tidak ditemukan.",
  CertificateNotActive: "Sertifikat tidak berstatus Active.",
  CertificateFrozen: "Sertifikat Frozen terkunci dan tidak dapat ditransfer/retire.",
  NonMonotonicObservation: "observedAt harus lebih baru dari observasi terakhir.",
  BelowMinNdvi: "NDVI di bawah batas minimum registry.",
  HotspotLimitExceeded: "Jumlah hotspot melebihi batas maksimum registry.",
  NoAnomalyDetected: "Data satelit tidak menunjukkan anomali.",
  ERC20InsufficientBalance: "Saldo IDRX tidak cukup.",
  ERC20InsufficientAllowance: "Allowance IDRX kurang; setujui terlebih dahulu.",
  OwnableUnauthorizedAccount: "Hanya owner token yang dapat melakukan aksi ini.",
  EnforcedPause: "Kontrak sedang dijeda.",
  ExpectedPause: "Kontrak tidak sedang dijeda.",
  SafeERC20FailedOperation: "Transfer token ERC-20 gagal.",
  ERC1155InsufficientBalance: "Saldo sertifikat ERC-1155 tidak cukup.",
  AccessControlUnauthorizedAccount: "Akun tidak memiliki role yang dibutuhkan.",
};

function customErrorMessage(name: string, args: readonly unknown[] = []): string {
  const base = CUSTOM_ERROR_MESSAGES[name] ?? "Transaksi ditolak oleh kontrak.";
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
  if (!error) return "Transaksi gagal.";
  if (typeof error === "object") {
    const record = error as { code?: unknown; message?: unknown; shortMessage?: unknown; reason?: unknown };
    const code = String(record.code ?? "");
    const message = typeof record.message === "string" ? record.message : "";
    if (code === "4001" || code === "ACTION_REJECTED" || /user rejected|user denied/i.test(message)) {
      return "Transaksi ditolak di wallet.";
    }
    if (code === "INSUFFICIENT_FUNDS") {
      return "Saldo ETH tidak cukup untuk membayar gas.";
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
