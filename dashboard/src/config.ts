import { getAddress, isAddress } from "ethers";

export interface NetworkConfig {
  chainId: number;
  name: string;
  shortName: string;
  rpcUrl: string;
  currencySymbol: string;
  explorerUrl?: string;
}

export interface AddressBook {
  token: string | null;
  sbt: string | null;
  gate: string | null;
  vault: string | null;
  registry: string | null;
}

export interface AddressEnvIssue {
  key: string;
  kind: "missing" | "invalid";
}

function envValue(key: string): string | undefined {
  const env = import.meta.env as Record<string, string | undefined>;
  return env[key];
}

function parseChainId(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseUrl(value: string | undefined, fallback: string): string {
  const trimmed = (value ?? "").trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

const fallbackChainId = 31337;
const requestedChainId = parseChainId(envValue("VITE_CHAIN_ID"), fallbackChainId);
const supportedChainIds = [31337, 84532] as const;
const chainId = supportedChainIds.includes(requestedChainId as (typeof supportedChainIds)[number])
  ? requestedChainId
  : fallbackChainId;

const rawRpcUrl = parseUrl(
  envValue("VITE_RPC_URL"),
  chainId === 84532 ? "https://sepolia.base.org" : "http://127.0.0.1:8545",
);

export const NETWORKS: Record<number, NetworkConfig> = {
  31337: {
    chainId: 31337,
    name: "Anvil Local",
    shortName: "Anvil",
    rpcUrl: chainId === 31337 ? rawRpcUrl : "http://127.0.0.1:8545",
    currencySymbol: "ETH",
  },
  84532: {
    chainId: 84532,
    name: "Base Sepolia",
    shortName: "Base Sepolia",
    rpcUrl: chainId === 84532 ? rawRpcUrl : "https://sepolia.base.org",
    currencySymbol: "ETH",
    explorerUrl: "https://sepolia.basescan.org",
  },
};

const activeNetwork = NETWORKS[chainId];

const addressEnvKeys = {
  token: "VITE_MOCK_IDRX_ADDRESS",
  sbt: "VITE_BENEFICIARY_SBT_ADDRESS",
  gate: "VITE_ATTESTATION_GATE_ADDRESS",
  vault: "VITE_GREEN_CSRV_VAULT_ADDRESS",
  registry: "VITE_IMPACT_REGISTRY_1155_ADDRESS",
} as const;

function parseAddressEnv(key: string): { address: string | null; issue: AddressEnvIssue | null } {
  const raw = (envValue(key) ?? "").trim();
  if (raw.length === 0) {
    return { address: null, issue: { key, kind: "missing" } };
  }
  if (!isAddress(raw)) {
    return { address: null, issue: { key, kind: "invalid" } };
  }
  return { address: getAddress(raw), issue: null };
}

const token = parseAddressEnv(addressEnvKeys.token);
const sbt = parseAddressEnv(addressEnvKeys.sbt);
const gate = parseAddressEnv(addressEnvKeys.gate);
const vault = parseAddressEnv(addressEnvKeys.vault);
const registry = parseAddressEnv(addressEnvKeys.registry);

const addressEnvIssues = [token.issue, sbt.issue, gate.issue, vault.issue, registry.issue].filter(
  (issue): issue is AddressEnvIssue => issue !== null,
);

export const appConfig = {
  apiBaseUrl: parseUrl(envValue("VITE_API_BASE_URL"), "http://127.0.0.1:8001").replace(/\/+$/, ""),
  chainId,
  network: activeNetwork,
  networks: NETWORKS,
  addresses: {
    token: token.address,
    sbt: sbt.address,
    gate: gate.address,
    vault: vault.address,
    registry: registry.address,
  } satisfies AddressBook,
  addressEnvKeys,
  addressEnvIssues,
  missingAddressKeys: addressEnvIssues.filter((issue) => issue.kind === "missing").map((issue) => issue.key),
  invalidAddressKeys: addressEnvIssues.filter((issue) => issue.kind === "invalid").map((issue) => issue.key),
} as const;

export type AppConfig = typeof appConfig;
