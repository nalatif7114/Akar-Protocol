# Akar Protocol

[![CI](https://github.com/nalatif7114/Akar-Protocol/actions/workflows/ci.yml/badge.svg)](https://github.com/nalatif7114/Akar-Protocol/actions/workflows/ci.yml)

Akar Protocol is a conditional CSR and mangrove rehabilitation escrow vault built with Solidity, Foundry, FastAPI, and React/Vite for Base Sepolia (`84532`) and local Anvil (`31337`).

Most corporate CSR and conservation programs in Indonesia run into the same four operational problems: inflated or fabricated expense reports (LPJ), funds sitting idle when a project stalls, the same land parcel being counted twice, and greenwashing when planted mangroves burn or die after impact certificates are already issued. This repository puts those controls into separate on-chain and off-chain boundaries instead of relying on a single admin dashboard.

## How it works

1. A sponsor creates a program in `GreenCSRVault`, locking `MockIDRX` across milestone tranches with deadlines and a fixed `challengeBond`.
2. Only organizations holding a non-transferable `BeneficiarySBT` can submit milestones.
3. The FastAPI service (`ai-auditor/`) scores an LPJ report against the budget (RAB), hashes the canonical JSON payload, and signs an EIP-712 `LpjAttestation` under the `AkarProtocolGate` (v1) domain.
4. `GreenCSRVault` enforces a risk-tiered payout flow based on that score:
   - `0-30` (low): enters the normal `ChallengeWindow`, then becomes finalizable once the window passes with no dispute.
   - `31-70` (medium): enters an extended `ChallengeWindow` and also requires explicit approval from `REVIEWER_ROLE`.
   - `71-100` (high): goes straight into `Disputed` with no bond locked until a reviewer resolves it.
5. Anyone can challenge a milestone during its `ChallengeWindow` by posting the `challengeBond`. Upheld challenges refund the bond (if any) and either reopen the milestone (`Pending`) or reject it (`Rejected`). Rejected challenges slash the bond to `treasury`, kept separate from the program escrow ledger.
6. If a milestone stays `Pending` past its deadline or is marked `Rejected`, anyone can call `clawbackExpired` to return the tranche to the sponsor.
7. Once the final milestone is paid, `ISSUER_ROLE` can mint an ERC-1155 impact certificate in `ImpactRegistry1155` using a satellite `GeoAttestation` tied to a unique `parcelRoot`.
8. Later, anyone can submit a newer `GeoAttestation` showing vegetation drop (`ndviBps < freezeNdviThreshold`) or excess fire hotspots (`hotspotCount > maxHotspots`) to freeze the certificate. Frozen certificates cannot be transferred or retired.

```mermaid
flowchart LR
    S["Sponsor"] -->|"createProgram (MockIDRX)"| V["GreenCSRVault"]
    B["Beneficiary (SBT)"] -->|"submitMilestone"| V
    AI["ai-auditor (FastAPI :8001)"] -->|"EIP-712 LpjAttestation"| B
    V -->|"verify & consume nonce"| G["AttestationGate (AkarProtocolGate v1)"]

    V -->|"riskScore <= 30"| CW1["Normal ChallengeWindow"]
    V -->|"riskScore 31..70"| CW2["Extended Window + REVIEWER_ROLE"]
    V -->|"riskScore > 70 (no bond)"| D["Disputed"]

    C["Anyone"] -->|"challengeMilestone + bond"| D
    R["REVIEWER_ROLE"] -->|"resolveDispute"| D
    D -->|"slashed bond"| T["Treasury"]
    D -->|"upheld (refund if bonded)"| C
    CW1 -->|"finalizeAndPay"| B
    CW2 -->|"finalizeAndPay (approved)"| B
    V -->|"clawbackExpired"| S

    V -.->|"isFinalMilestonePaid"| I["ImpactRegistry1155"]
    GEO["Geo Oracle"] -->|"EIP-712 GeoAttestation"| I
    I -->|"consume nonce"| G
    I -->|"mint (unique parcelRoot)"| S
    C -->|"reportAnomalyAndFreeze"| I
```

## Repository layout

```text
Akar-Protocol/
├── .github/workflows/ci.yml
├── contracts/
│   ├── src/
│   │   ├── interfaces/
│   │   ├── mocks/MockIDRX.sol
│   │   ├── BeneficiarySBT.sol
│   │   ├── AttestationGate.sol
│   │   ├── GreenCSRVault.sol
│   │   └── ImpactRegistry1155.sol
│   ├── script/Deploy.s.sol
│   ├── test/unit/
│   ├── test/invariant/
│   ├── foundry.toml
│   └── .env.example
├── ai-auditor/
│   ├── app/
│   │   ├── config.py
│   │   ├── eip712.py
│   │   ├── auditor.py
│   │   ├── geo.py
│   │   └── main.py
│   ├── fixtures/
│   ├── tests/
│   ├── requirements.txt
│   ├── requirements-ml.txt
│   └── .env.example
├── dashboard/
│   ├── src/
│   │   ├── components/
│   │   ├── hooks/
│   │   └── lib/
│   ├── vite.config.ts
│   └── .env.example
├── README.md
├── SECURITY.md
└── LICENSE
```

## Contracts overview

All contracts compile with Solidity `0.8.24` (optimizer enabled, 200 runs) using OpenZeppelin Contracts `v5.1.0`. Roles outside `DEFAULT_ADMIN_ROLE` are granted explicitly; nothing is auto-granted to the admin account.

| Contract | Purpose | Notable checks |
| --- | --- | --- |
| `MockIDRX` | Settlement ERC-20 for local and testnet runs | 6 decimals for clean bps/integer math; `onlyOwner` mint |
| `BeneficiarySBT` | ERC-721 identity token for verified organizations | ERC-5192 style `locked()` always true; transfers and approvals revert `SoulboundNonTransferable()`; max 1 active SBT per address; `VERIFIER_ROLE` mint and revoke |
| `AttestationGate` | EIP-712 verifier (`AkarProtocolGate`, version `1`) | Separate `NLP_AUDITOR_ROLE`, `GEO_ORACLE_ROLE`, and `CONSUMER_ROLE`; independent nonce namespaces for LPJ and Geo per `programId`; deadline, score bounds, and oracle staleness checks; OZ `ECDSA.recover` |
| `GreenCSRVault` | Milestone escrow and dispute handler | `programId` is 1-based, `milestoneId` is 0-based; internal accounting separated from `balanceOf(vault)`; `resolveDispute` and `clawbackExpired` remain callable while paused |
| `ImpactRegistry1155` | ERC-1155 impact certificates with freeze logic | `tokenId = uint256(keccak256(abi.encode(programId, vintageYear)))`; unique `claimedParcelRoot`; monotonic `lastObservedAt` per program; permissionless `reportAnomalyAndFreeze` remains callable while paused; `retire` burns supply and marks `Retired` at zero supply |

A couple of implementation details worth knowing before integrating against the ABI:
- Calling `ImpactRegistry1155.getRecord(tokenId)` on an unminted token reverts with `CertificateNotFound()`. Check `getStatus(tokenId)` first.
- Passing `bytes32(0)` as `parcelRoot` reverts with `AttestationMismatch()`.

## Stateful invariants

The Foundry invariant suite (`contracts/test/invariant/VaultInvariant.t.sol` with `AkarProtocolHandler.sol`) runs with `runs = 128`, `depth = 64`, and `fail_on_revert = true` (8,192 calls, 0 reverts). Five invariants are checked across randomized multi-actor flows and negative probes:

- Fund conservation: `totalDeposited == totalPaid + totalEscrowed + totalClawedBack`, `balanceOf(vault) == totalEscrowed + totalActiveBonds`, and total tokens across all actors plus the vault match total minted supply.
- Bond isolation: `totalActiveBonds` tracks posted, refunded, and slashed bonds independently; slashed bonds go only to `treasury`, and beneficiary/sponsor/challenger balances reconcile against ghost accounting.
- No double payout and terminal states: every milestone pays out at most once, and `Paid` or `ClawedBack` never transition back.
- Monotonic geo data and unique parcels: `lastObservedAt` never moves backward, minted `parcelRoot` values stay unique, and replay/stale negative probes revert.
- Certificate lifecycle and supply conservation: `totalSupply + retiredAmount == initialAmount`, `(totalSupply == 0) == (status == Retired)`, `Frozen`/`Retired` never revert to `Active`, and frozen transfer/retire probes revert.

## Off-chain services

### AI Auditor and Geo Oracle (`ai-auditor/`, port `8001`)

- `GET /health` - service status, active chain ID, engine mode, and whether gate address and signer keys are configured (never returns key values).
- `GET /fixtures/lpj` - three sample Indonesian LPJ payloads covering low, medium, and high risk tiers.
- `POST /audit/lpj` - compares reported expenses against RAB items (over-budget items, out-of-scope categories, duplicate entries, red-flag phrases), computes canonical JSON `keccak256`, and signs `LpjAttestation` when signer env vars are set.
- `POST /oracle/geo` - produces signed `GeoAttestation` payloads from presets (`healthy`, `degraded`, `fire_hotspot`) or manual `ndviBps`, `hotspotCount`, and `observedAt` values.

By default, `AUDIT_ENGINE_MODE` runs a deterministic `heuristic` scorer so the service stays lightweight and easy to reproduce locally. An optional `indobert` adapter interface is included for loading a fine-tuned local model after installing `requirements-ml.txt`.

### Dashboard (`dashboard/`, port `5175`)

Built with Vite, React, TypeScript, and `ethers` v6 (no private keys in frontend code). It works with injected browser wallets on Anvil (`31337`) or Base Sepolia (`84532`) and keeps the AI audit and geo oracle panels usable in preview mode even when wallet or contract addresses are not configured.

## Running locally

### Prerequisites

- Foundry (`forge`, `cast`, `anvil`)
- Python 3.11 or 3.12 (tested with 3.11.9; recommended over 3.14 for wheel compatibility)
- Node.js 18+ and npm
- A browser wallet (such as MetaMask) for interacting with the dashboard

### 1. Clone and install Foundry dependencies

`contracts/lib/` is intentionally excluded from Git to keep the repository lightweight. Install the pinned versions inside `contracts/`:

```bash
git clone [https://github.com/nalatif7114/Akar-Protocol.git](https://github.com/nalatif7114/Akar-Protocol.git)
cd Akar-Protocol/contracts
forge install foundry-rs/forge-std@v1.18.0 openzeppelin/openzeppelin-contracts@v5.1.0 --no-git
```

If your Foundry release uses `--no-commit` instead of `--no-git`, substitute that flag and keep `contracts/lib/` ignored.

### 2. Start Anvil and deploy contracts

Terminal 1:

```bash
anvil
```

Terminal 2 (use a test account private key printed by Anvil, never a real wallet key):

```bash
cd contracts
export DEPLOYER_PRIVATE_KEY="<ANVIL_ACCOUNT_0_KEY>"
export DEMO_MODE=true
forge script script/Deploy.s.sol --rpc-url [http://127.0.0.1:8545](http://127.0.0.1:8545) --broadcast
```

On PowerShell, set environment variables with `$env:DEPLOYER_PRIVATE_KEY="..."` and `$env:DEMO_MODE="true"`.

`DEMO_MODE=true` lowers `MAX_ORACLE_AGE` from `604800` (7 days) to `3600` (1 hour). Other defaults are `MIN_NDVI_BPS=5000`, `FREEZE_NDVI_BPS=3500`, and `MAX_HOTSPOTS=2`. Demo seeding (`SEED_DEMO`) is `false` by default. Copy the printed `KEY=VALUE` contract addresses into the `.env` files below.

### 3. Start `ai-auditor` (port `8001`)

```bash
cd ../ai-auditor
python3.11 -m venv .venv
source .venv/bin/activate        # PowerShell: .\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
cp .env.example .env
```

Set `CHAIN_ID=31337`, `ATTESTATION_GATE_ADDRESS`, `NLP_AUDITOR_PRIVATE_KEY`, and `GEO_ORACLE_PRIVATE_KEY` (using Anvil test keys that hold the corresponding roles) in `ai-auditor/.env`. Without signer keys, endpoints still respond in `unsigned` mode.

```bash
uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload
```

### 4. Start `dashboard` (port `5175`)

```bash
cd ../dashboard
npm install
cp .env.example .env
```

Fill the `VITE_*` contract addresses printed by `Deploy.s.sol` (keeping `VITE_API_BASE_URL=http://127.0.0.1:8001`, `VITE_CHAIN_ID=31337`, and `VITE_RPC_URL=http://127.0.0.1:8545`), then start the dev server:

```bash
npm run dev
```

Open `http://127.0.0.1:5175`. Note that `dashboard/.env` values are bundled client-side, so never place private keys in any `VITE_*` variable.

For quick manual time advancement on Anvil during challenge-window testing:

```bash
cast rpc evm_increaseTime 65 --rpc-url [http://127.0.0.1:8545](http://127.0.0.1:8545)
cast rpc evm_mine --rpc-url [http://127.0.0.1:8545](http://127.0.0.1:8545)
```

## Testing and checks

Contracts (`contracts/`):

```bash
forge build --force
forge lint
forge test
```

Latest verified suite results:
- `BeneficiarySBT.t.sol`: 19 passed
- `AttestationGate.t.sol`: 44 passed
- `GreenCSRVault.t.sol`: 68 passed
- `ImpactRegistry1155.t.sol`: 27 passed
- `DeployScript.t.sol`: 4 passed
- `VaultInvariant.t.sol`: 1 suite test covering 5 invariant functions (128 runs, 8,192 calls, 0 reverts)
- Full `forge test`: 6 suites, 163 tests passed, 0 failed, 0 skipped
- `forge lint`: clean; `semgrep --config auto contracts/`: 0 findings

Backend (`ai-auditor/`):

```bash
pytest
```

Latest result: 17 passed (one upstream Starlette/httpx deprecation warning), `semgrep --config auto ai-auditor/`: 0 findings.

Dashboard (`dashboard/`):

```bash
npx tsc --noEmit
npm run build
npm audit --omit=dev
```

Latest result: typecheck exit 0, Vite production build succeeded (non-fatal chunk size warning from `ethers`), `npm audit --omit=dev`: 0 vulnerabilities, `semgrep --config auto dashboard/src`: 0 findings, Playwright smoke check clean at `375px` and `1280px`.

## Current scope and limitations

- This is a portfolio/MVP prototype built for Base Sepolia and local Anvil. It has not been externally audited and is not meant for mainnet funds.
- `MockIDRX` uses 6 decimals for testing convenience; adjust decimal handling before pointing at a production IDRX token contract.
- LPJ scoring defaults to deterministic heuristics. Integrating a trained IndoBERT/FinBERT checkpoint requires installing `requirements-ml.txt` and setting `INDOBERT_MODEL_PATH`.
- Satellite data comes from simulated presets (`healthy`, `degraded`, `fire_hotspot`) rather than a live remote-sensing pipeline.
- Contracts are intentionally non-upgradeable for simplicity in this MVP.
- Public Base Sepolia deployment addresses are not yet published; local Anvil deployment simulation (`chainId 31337`) is verified via `Deploy.s.sol`.

For the role matrix, key-compromise impact, and known trust assumptions, see [SECURITY.md](SECURITY.md).

## License

Apache-2.0. See [LICENSE](LICENSE).