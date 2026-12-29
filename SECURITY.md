# Security Policy and Trust Assumptions

Akar Protocol is a portfolio/MVP prototype intended for local Anvil (`31337`) and Base Sepolia (`84532`). The contracts have not undergone an external audit and must not hold mainnet funds.

## Reporting a vulnerability

If you find an issue in the contracts, FastAPI signer, or dashboard, please avoid posting exploit details in a public issue. Use GitHub's private vulnerability reporting on the repository's **Security** tab (`nalatif7114/Akar-Protocol`).

## Role matrix and key-compromise impact

Except for `DEFAULT_ADMIN_ROLE`, no operational role is granted automatically to the admin account during deployment. Each role must be granted explicitly.

| Contract | Role | Capabilities | Risk if key is compromised |
| --- | --- | --- | --- |
| `MockIDRX` | `owner` | Mint test ERC-20 tokens | Unlimited test token minting (testnet/demo only) |
| `BeneficiarySBT` | `VERIFIER_ROLE` | Mint and revoke non-transferable beneficiary SBTs | Can onboard malicious beneficiaries or block legitimate ones from creating/submitting milestones |
| `AttestationGate` | `DEFAULT_ADMIN_ROLE` | Grant/revoke roles, call `setMaxOracleAge` | Can authorize arbitrary signers/consumers or weaken oracle freshness bounds |
| `AttestationGate` | `NLP_AUDITOR_ROLE` | Sign EIP-712 `LpjAttestation` payloads | Can assign low risk scores to fraudulent LPJs (still bounded by `ChallengeWindow` and permissionless challenges) |
| `AttestationGate` | `GEO_ORACLE_ROLE` | Sign EIP-712 `GeoAttestation` payloads | Can sign inflated NDVI/hotspot metrics for minting or trigger false freezes |
| `AttestationGate` | `CONSUMER_ROLE` | Call `consumeLpjAttestation` / `consumeGeoAttestation` | Can burn valid nonces early; restricted to `GreenCSRVault` and `ImpactRegistry1155` |
| `GreenCSRVault` | `REVIEWER_ROLE` | Call `approveMediumRisk` and `resolveDispute` | Can approve medium-risk reports, settle disputes arbitrarily, or slash/refund challenger bonds |
| `GreenCSRVault` | `PAUSER_ROLE` | Pause/unpause vault state transitions | Can halt deposits, submissions, challenges, and payouts (cannot block `resolveDispute` or `clawbackExpired`) |
| `ImpactRegistry1155` | `ISSUER_ROLE` | Call `mintImpactCertificate` | Can mint impact certificates for programs whose final milestone is already paid and pass geo thresholds |
| `ImpactRegistry1155` | `DEFAULT_ADMIN_ROLE` | Grant/revoke roles, call `setThresholds` | Can relax `minNdviBps`/`maxHotspots` or adjust `freezeNdviThreshold` |
| `ImpactRegistry1155` | `PAUSER_ROLE` | Pause/unpause minting, transfers, and retirements | Can block normal certificate activity (cannot block `reportAnomalyAndFreeze`) |

## Key design choices and mitigations

- **Non-upgradeable contracts:** Contracts intentionally omit proxy patterns to avoid upgrade-key takeover and storage-collision risks in the MVP. Changes require redeploying a new stack.
- **Pause escape hatches:** `GreenCSRVault.resolveDispute`, `GreenCSRVault.clawbackExpired`, and `ImpactRegistry1155.reportAnomalyAndFreeze` intentionally remain callable while paused so sponsor funds, challenger bonds, and emergency freezes are not trapped.
- **Ledger separation:** `GreenCSRVault` tracks `totalDeposited`, `totalPaid`, `totalEscrowed`, `totalClawedBack`, `totalActiveBonds`, and `totalSlashedBonds` internally instead of relying on `balanceOf(vault)`. Slashed bonds go straight to `treasury` so unsolicited transfers or slashing cannot distort program escrow accounting.
- **Replay and stale-data protection:** `AttestationGate` isolates LPJ and Geo nonces per `programId`, checks EIP-712 signatures with OpenZeppelin `ECDSA.recover` (rejecting malleable high-`s` signatures) under domain `AkarProtocolGate` version `1`, and enforces deadline and `maxOracleAge` bounds. `ImpactRegistry1155` additionally enforces strictly monotonic `observedAt` per program and unique `claimedParcelRoot` values.
- **Reentrancy and CEI:** External calls and token transfers follow checks-effects-interactions and are guarded with `ReentrancyGuard` and `SafeERC20`.
- **No frontend secrets:** `dashboard/` bundles `VITE_*` variables publicly and only requests signatures from an injected browser wallet. Private keys belong solely in local/server environment files for `ai-auditor/` and deployment scripts.

## Known MVP trust assumptions

- **Centralized off-chain signers:** `ai-auditor/` currently acts as a single signer for both `NLP_AUDITOR_ROLE` and `GEO_ORACLE_ROLE` (or separate EOA keys in env). Production deployments should move `DEFAULT_ADMIN_ROLE` to a multisig/timelock and decentralize oracle/auditor signers.
- **Heuristic scoring and simulated geo feeds:** The default `heuristic` LPJ engine and satellite presets (`healthy`, `degraded`, `fire_hotspot`) are deterministic MVP implementations, not production ML or remote-sensing pipelines.
- **Single-use mint amount:** `mintImpactCertificate` relies on `ISSUER_ROLE` to specify the certificate `amount` manually after final milestone payout.
- **Token decimals and callbacks:** `MockIDRX` uses 6 decimals for testing convenience. `ImpactRegistry1155._mint` invokes ERC-1155 receiver hooks if a `sponsor` is a smart contract; a reverting hook reverts the entire transaction atomically.
- **Permissionless challenge economics:** Anyone can challenge during `ChallengeWindow` by posting `challengeBond` (no self-challenge block). A sponsor or beneficiary could theoretically self-challenge to stall payout until `REVIEWER_ROLE` resolves the dispute.
- **Static analysis scope:** Contracts, backend, and dashboard are verified with `forge lint`, Foundry stateful invariant testing (128 runs, 8,192 calls), `pytest`, `npm audit --omit=dev`, and `semgrep --config auto` (0 findings). Slither and formal external review have not been run yet.