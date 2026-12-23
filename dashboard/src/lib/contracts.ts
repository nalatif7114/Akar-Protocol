import { AbiCoder, Contract, Interface, JsonRpcProvider, keccak256, type Provider, type Signer } from "ethers";

import {
  ATTESTATION_GATE_ABI,
  BENEFICIARY_SBT_ABI,
  GREEN_CSR_VAULT_ABI,
  IMPACT_REGISTRY_1155_ABI,
  MOCK_IDRX_ABI,
} from "../abis";
import { appConfig } from "../config";

export const ABI_INTERFACES: Interface[] = [
  new Interface(MOCK_IDRX_ABI),
  new Interface(BENEFICIARY_SBT_ABI),
  new Interface(GREEN_CSR_VAULT_ABI),
  new Interface(IMPACT_REGISTRY_1155_ABI),
  new Interface(ATTESTATION_GATE_ABI),
];

let cachedReadProvider: JsonRpcProvider | null = null;

export function getReadProvider(): JsonRpcProvider {
  if (!cachedReadProvider) {
    cachedReadProvider = new JsonRpcProvider(appConfig.network.rpcUrl, appConfig.chainId);
  }
  return cachedReadProvider;
}

function requireAddress(address: string | null, envKey: string): string {
  if (!address) {
    throw new Error(`Konfigurasi ${envKey} belum diatur atau tidak valid.`);
  }
  return address;
}

export function getTokenContract(runner: Provider | Signer): Contract {
  return new Contract(
    requireAddress(appConfig.addresses.token, appConfig.addressEnvKeys.token),
    MOCK_IDRX_ABI,
    runner,
  );
}

export function getSbtContract(runner: Provider | Signer): Contract {
  return new Contract(
    requireAddress(appConfig.addresses.sbt, appConfig.addressEnvKeys.sbt),
    BENEFICIARY_SBT_ABI,
    runner,
  );
}

export function getVaultContract(runner: Provider | Signer): Contract {
  return new Contract(
    requireAddress(appConfig.addresses.vault, appConfig.addressEnvKeys.vault),
    GREEN_CSR_VAULT_ABI,
    runner,
  );
}

export function getRegistryContract(runner: Provider | Signer): Contract {
  return new Contract(
    requireAddress(appConfig.addresses.registry, appConfig.addressEnvKeys.registry),
    IMPACT_REGISTRY_1155_ABI,
    runner,
  );
}

export function getGateContract(runner: Provider | Signer): Contract {
  return new Contract(
    requireAddress(appConfig.addresses.gate, appConfig.addressEnvKeys.gate),
    ATTESTATION_GATE_ABI,
    runner,
  );
}

/** Off-chain preview helper: uint256(keccak256(abi.encode(programId, vintageYear))). */
export function computeTokenIdLocal(programId: bigint, vintageYear: bigint): bigint {
  const encoded = AbiCoder.defaultAbiCoder().encode(
    ["uint256", "uint256"],
    [programId, vintageYear],
  );
  return BigInt(keccak256(encoded));
}
