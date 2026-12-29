export type Tone = "neutral" | "emerald" | "amber" | "rose" | "sky";
export type RiskTier = "low" | "medium" | "high";
export type DashboardTab = "ledger" | "escrow" | "audit" | "impact";

export interface ProgramData {
  programId: bigint;
  sponsor: string;
  beneficiary: string;
  treasury: string;
  normalChallengeWindow: bigint;
  extendedChallengeWindow: bigint;
  challengeBond: bigint;
  milestoneCount: number;
}

export interface MilestoneData {
  milestoneId: number;
  amount: bigint;
  deadline: bigint;
  status: number;
  reportHash: string;
  riskScore: number;
  challengeEndTime: bigint;
  requiresReviewerApproval: boolean;
  reviewerApproved: boolean;
  challenger: string;
  bondLocked: bigint;
}

export interface LedgerMetrics {
  totalDeposited: bigint;
  totalPaid: bigint;
  totalEscrowed: bigint;
  totalClawedBack: bigint;
  totalActiveBonds: bigint;
  totalSlashedBonds: bigint;
}

export interface ImpactRecordData {
  programId: bigint;
  vintageYear: bigint;
  parcelRoot: string;
  initialAmount: bigint;
  retiredAmount: bigint;
  initialNdviBps: number;
  latestNdviBps: number;
  latestHotspotCount: number;
  lastObservedAt: bigint;
  status: number;
}

export interface CertificateView {
  tokenId: bigint;
  programId: bigint;
  vintageYear: bigint;
  status: number;
  record: ImpactRecordData | null;
  totalSupply: bigint;
  balance: bigint;
}
