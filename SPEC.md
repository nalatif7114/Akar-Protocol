# BakauVault — SPEC.md (MVP v0.1)

## Goal
Conditional CSR & Mangrove Rehabilitation Vault di Base Sepolia (chainId 84532) yang menggabungkan:
1. Milestone escrow dengan optimistic verification & challenge window.
2. Pra-audit laporan pertanggungjawaban (LPJ) via NLP (EIP-712 signed attestation).
3. Verifikasi satelit & anti-double-counting petak lahan (ERC-1155 impact certificate).

## Tech Stack
- Contracts: Solidity ^0.8.24, Foundry, OpenZeppelin v5 (AccessControl, EIP712, ECDSA, ReentrancyGuard, SafeERC20, Pausable, ERC721, ERC1155).
- Off-chain: FastAPI (Python, port 8001) + EIP-712 signer; Vite/React (port 5175).
- Settlement Token (MVP): MockIDRX (ERC-20, 6 decimals agar pembulatan bps rapi). Catatan: sesuaikan decimals saat integrasi token IDRX produksi.

## Core Contracts & Responsibilities

### 1. BeneficiarySBT.sol
- Minimal ERC-721 non-transferable (ERC-5192 style `locked(uint256)` always returns true).
- `ADMIN_ROLE` / `VERIFIER_ROLE` mints max 1 active SBT per verified organization/Pokmaswas address.
- Transfer & approval functions revert with `SoulboundNonTransferable()`.
- Allows revocation (`revoke`) oleh `VERIFIER_ROLE` bila organisasi terbukti curang.

### 2. AttestationGate.sol
- Two distinct signer roles: `NLP_AUDITOR_ROLE` and `GEO_ORACLE_ROLE`.
- EIP-712 domain: `name = "BakauVaultGate"`, `version = "1"`.
- Typed structs:
  - `LpjAttestation(uint256 programId, uint256 milestoneId, bytes32 reportHash, uint16 riskScore, uint256 nonce, uint256 deadline)`
  - `GeoAttestation(uint256 programId, bytes32 parcelRoot, uint16 ndviBps, uint16 hotspotCount, uint64 observedAt, uint256 nonce, uint256 deadline)`
- Security checks:
  - `block.timestamp <= deadline`
  - `riskScore <= 100`, `ndviBps <= 10_000`
  - Nonce tracking per `programId` / `subject` (`usedNonces` mapping) to prevent replay across milestones or programs.
  - Geo staleness check: `block.timestamp >= observedAt && block.timestamp - observedAt <= maxOracleAge` (configurable, e.g., 7 days prod / 1 hour demo).

### 3. GreenCSRVault.sol
- Roles: `DEFAULT_ADMIN_ROLE`, `REVIEWER_ROLE` (multisig pengawas), `PAUSER_ROLE`.
- State per Milestone:
  `Pending -> ChallengeWindow -> Approved -> Paid`
  `Pending/ChallengeWindow -> Disputed -> Approved | Rejected`
  `Pending -> ClawedBack` (jika melewati `milestoneDeadline` tanpa submission).
- Submission flow (`submitMilestone`):
  - Only beneficiary with valid `BeneficiarySBT` can submit.
  - Verifies `LpjAttestation` via `AttestationGate`.
  - Risk-tiered challenge window:
    - `riskScore <= 30`: `normalChallengeWindow` (mis. 72 jam prod / 120 detik demo), auto-finalize setelah window lewat tanpa sengketa.
    - `31 <= riskScore <= 70`: `extendedChallengeWindow` (mis. 7 hari prod / 300 detik demo) DAN butuh konfirmasi `REVIEWER_ROLE` (`reviewerApproved = true`).
    - `riskScore > 70`: langsung masuk state `Disputed`, dana terkunci sampai `REVIEWER_ROLE` memanggil `resolveDispute`.
- Challenge flow (`challengeMilestone`):
  - Permissionless selama masih di `ChallengeWindow`.
  - Penyangga wajib setor `challengeBond` (ERC-20 fixed amount dari konfigurasi program).
  - `resolveDispute(programId, milestoneId, upholdChallenge)`:
    - Jika `upholdChallenge == true`: bond dikembalikan ke penyangga, milestone kembali ke `Pending` (bisa diperbaiki) atau ditandai `Rejected` agar donor bisa clawback.
    - Jika `upholdChallenge == false`: bond disita ke `treasury` / pool program (anti-griefing), milestone lanjut ke `Approved`.
- Finalization & Payout (`finalizeAndPay`):
  - Cek status, ubah state ke `Paid` sebelum transfer (CEI), transfer dana ke beneficiary via `SafeERC20`.
- Clawback (`clawbackExpired`):
  - Permissionless jika `block.timestamp > milestoneDeadline` dan milestone masih `Pending`. Dana kembali ke `sponsor` (donor CSR).

### 4. ImpactRegistry1155.sol
- `tokenId` merepresentasikan program & tahun vintage: `uint256(keccak256(abi.encodePacked(programId, vintageYear)))`.
- Anti-double-counting: `mapping(bytes32 => bool) public claimedParcelRoot`. Registrasi lahan wajib unik.
- `mintImpactCertificate`: hanya bisa dipanggil setelah final milestone disetujui DAN `GeoAttestation` lolos `ndviBps >= minNdviBps` serta `hotspotCount <= maxHotspots`.
- Status per `tokenId`: `Active`, `Frozen`, `Retired`.
- `reportAnomalyAndFreeze`: permissionless submit `GeoAttestation` valid terbaru; jika `ndviBps < freezeNdviThreshold` atau `hotspotCount > maxHotspots` (dan `observedAt` lebih baru dari update terakhir agar tidak kena replay data lama), status otomatis menjadi `Frozen`.
- `retire(tokenId, amount)`: burn permanen hanya boleh dilakukan saat status `Active` (mencegah greenwashing pada lahan terbakar/rusak).

## Hard Invariants (Must Pass Foundry Invariant Tests)
1. **Fund Conservation:** `totalDeposited == totalPaid + totalEscrowed + totalClawedBack` (di luar saldo `challengeBond` yang dicatat terpisah dalam `totalActiveBonds`).
2. **Bond Isolation:** Dana `challengeBond` tidak pernah tercampur atau bisa ditarik sebagai dana program/clawback.
3. **No Double Payout:** Setiap `(programId, milestoneId)` maksimal hanya dapat masuk state `Paid` satu kali.
4. **No Replay / No Stale Geo:** `observedAt` yang lebih lama dari `lastObservedAt[programId]` wajib ditolak saat update status lahan.
5. **No Retire When Frozen:** Sertifikat berstatus `Frozen` tidak pernah bisa di-`retire` ataupun ditransfer untuk klaim baru.