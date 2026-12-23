import { appConfig } from "./config";
import type { RiskTier } from "./types";

export type { RiskTier };
export type GeoScenario = "healthy" | "degraded" | "fire_hotspot";

export interface HealthResponse {
  status: string;
  chainId: number;
  auditEngineMode: string;
  auditEngineAvailable: boolean;
  gateConfigured: boolean;
  gateAddressConfigured: boolean;
  gateAddress: string | null;
  nlpAuditorSignerConfigured: boolean;
  geoOracleSignerConfigured: boolean;
  signerEnvConfigured: {
    nlpAuditor: boolean;
    geoOracle: boolean;
  };
}

export interface RabItemApi {
  category: string;
  description: string;
  maxAmount: number;
}

export interface ExpenseItemApi {
  description: string;
  category: string | null;
  amount: number;
}

export interface LpjAuditRequest {
  programId: number;
  milestoneId: number;
  nonce: number;
  deadlineSeconds: number;
  rabItems: RabItemApi[];
  expenses: ExpenseItemApi[];
  notes?: string | string[] | null;
  sign?: boolean;
}

export interface LpjFixture {
  id: string;
  title: string;
  description: string;
  expectedRiskTier: RiskTier;
  request: LpjAuditRequest;
}

export interface LpjAttestationApi {
  programId: number;
  milestoneId: number;
  reportHash: string;
  riskScore: number;
  nonce: number;
  deadline: number;
}

export interface LpjAuditResponse {
  reportHash: string;
  riskScore: number;
  riskTier: RiskTier;
  findings: string[];
  engineMode: string;
  signed: boolean;
  attestation: LpjAttestationApi;
  digest: string | null;
  signature: string | null;
  signer: string | null;
  signingSkippedReason: string | null;
}

export interface GeoOracleRequest {
  programId: number;
  parcelId?: string;
  parcelRoot?: string;
  scenario?: GeoScenario;
  ndviBps?: number;
  hotspotCount?: number;
  observedAt?: number;
  nonce: number;
  deadlineSeconds?: number;
  sign?: boolean;
}

export interface GeoAttestationApi {
  programId: number;
  parcelRoot: string;
  ndviBps: number;
  hotspotCount: number;
  observedAt: number;
  nonce: number;
  deadline: number;
}

export interface GeoOracleResponse {
  signed: boolean;
  attestation: GeoAttestationApi;
  digest: string | null;
  signature: string | null;
  signer: string | null;
  scenario: string | null;
  signingSkippedReason: string | null;
}

export class ApiError extends Error {
  readonly status: number | null;

  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function extractDetail(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const detail = (body as { detail?: unknown }).detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    const messages = detail
      .map((entry) => {
        if (!entry || typeof entry !== "object") return null;
        const record = entry as { loc?: unknown; msg?: unknown };
        const location = Array.isArray(record.loc) ? record.loc.join(".") : "";
        const message = typeof record.msg === "string" ? record.msg : "";
        if (!message) return null;
        return location ? `${location}: ${message}` : message;
      })
      .filter((part): part is string => Boolean(part));
    if (messages.length > 0) return messages.join("; ");
  }
  return null;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(`${appConfig.apiBaseUrl}${path}`, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      },
      signal: controller.signal,
    });

    let body: unknown = null;
    const text = await response.text();
    if (text) {
      try {
        body = JSON.parse(text) as unknown;
      } catch {
        body = text;
      }
    }

    if (!response.ok) {
      const detail = extractDetail(body) ?? `HTTP ${response.status}`;
      throw new ApiError(detail, response.status);
    }
    return body as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ApiError("Permintaan ke ai-auditor timeout. Pastikan backend berjalan di port 8001.");
    }
    throw new ApiError(
      `Tidak dapat terhubung ke ai-auditor di ${appConfig.apiBaseUrl}. Pastikan FastAPI berjalan di port 8001.`,
    );
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export function getHealth(): Promise<HealthResponse> {
  return request<HealthResponse>("/health");
}

export async function getLpjFixtures(): Promise<LpjFixture[]> {
  const body = await request<LpjFixture[] | { fixtures: LpjFixture[] }>("/fixtures/lpj");
  return Array.isArray(body) ? body : body.fixtures;
}

export function auditLpj(payload: LpjAuditRequest): Promise<LpjAuditResponse> {
  return request<LpjAuditResponse>("/audit/lpj", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function requestGeoAttestation(payload: GeoOracleRequest): Promise<GeoOracleResponse> {
  return request<GeoOracleResponse>("/oracle/geo", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}
