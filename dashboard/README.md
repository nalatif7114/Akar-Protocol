# Akar Protocol Dashboard (Stage 6c)

Frontend operasional untuk **Akar Protocol** — dashboard escrow CSR kondisional (`GreenCSRVault`), pre-auditor LPJ AI (`ai-auditor`), dan sertifikat dampak ERC-1155 (`ImpactRegistry1155`) dengan oracle geo satelit.

Stack: **Vite + React + TypeScript + ethers v6 + lucide-react**, port dev **5175** (`strictPort`).

## Prasyarat

- Node.js 20+ dan npm
- (Opsional untuk transaksi on-chain) Anvil / Base Sepolia + wallet EVM (MetaMask atau kompatibel)
- (Opsional) Backend FastAPI `ai-auditor` berjalan di `http://127.0.0.1:8001`

Dashboard tetap ter-render penuh dalam **mode preview/offline** meskipun wallet belum terhubung, kontrak belum dideploy, atau backend mati. Panel **AI LPJ Pre-Auditor** dan **Satellite Oracle** tetap memanggil FastAPI di port `8001` bila tersedia.

## Konfigurasi environment

1. Salin contoh env:

   ```bash
   cd dashboard
   cp .env.example .env
   ```

2. Isi alamat kontrak dari log `Deploy.s.sol` (hanya alamat publik dan URL/RPC publik — **jangan pernah menaruh private key** di `.env` frontend):

   ```env
   VITE_API_BASE_URL=http://127.0.0.1:8001
   VITE_CHAIN_ID=31337
   VITE_RPC_URL=http://127.0.0.1:8545
   VITE_MOCK_IDRX_ADDRESS=0x...
   VITE_BENEFICIARY_SBT_ADDRESS=0x...
   VITE_ATTESTATION_GATE_ADDRESS=0x...
   VITE_GREEN_CSRV_VAULT_ADDRESS=0x...
   VITE_IMPACT_REGISTRY_1155_ADDRESS=0x...
   ```

   Catatan: `Deploy.s.sol` mencetak `GREEN_CSRV_VAULT_ADDRESS`, sehingga key frontend adalah `VITE_GREEN_CSRV_VAULT_ADDRESS` (dengan `CSRV`).

   Untuk Base Sepolia gunakan `VITE_CHAIN_ID=84532` dan `VITE_RPC_URL=https://sepolia.base.org`.

## Menjalankan dashboard

```bash
cd dashboard
npm install
npm run dev
```

Buka `http://localhost:5175`.

Script lain:

```bash
npm run build      # tsc --noEmit && vite build
npm run typecheck  # tsc --noEmit
npm run preview    # preview build produksi di port 5175
```

## Menjalankan backend AI + Geo Oracle (opsional)

Dari folder `ai-auditor/` (lihat `ai-auditor/.env.example`):

```bash
python -m app.main
```

Backend berjalan di `http://127.0.0.1:8001` dan menyediakan:

- `GET /health`
- `GET /fixtures/lpj`
- `POST /audit/lpj`
- `POST /oracle/geo`

Agar attestation EIP-712 ditandatangani (`signed: true`), isi `ATTESTATION_GATE_ADDRESS` dan signer key (`NLP_AUDITOR_PRIVATE_KEY` / `GEO_ORACLE_PRIVATE_KEY`) di environment backend. Bila belum diisi, respons tetap valid tetapi `signature` kosong dan tombol submit/mint/freeze otomatis terkunci dengan penjelasan.

## Alur singkat pemakaian

1. **Topbar** — pantau status API, jaringan wallet, connect/switch chain. Banner kuning menampilkan env alamat yang belum diatur.
2. **Accounting Ledger & Invariant** — membaca getter vault (`totalDeposited`, `totalPaid`, `totalEscrowed`, `totalClawedBack`, `totalActiveBonds`, `totalSlashedBonds`) dan memeriksa invarian `Deposited == Paid + Escrowed + ClawedBack`.
3. **Program & Milestone Escrow** — buat program (auto-approve MockIDRX lalu `createProgram`), helper mint SBT bagi wallet dengan `VERIFIER_ROLE`, pilih program/milestone, lalu jalankan aksi sesuai status (`approveMediumRisk`, `challengeMilestone` dengan bond, `resolveDispute`, `finalizeAndPay`, `clawbackExpired`).
4. **AI LPJ Pre-Auditor** — pilih fixture low/medium/high risk atau edit RAB/pengeluaran, jalankan `Run AI Audit & Sign`, lalu `Submit Milestone to Vault` menggunakan signature backend.
5. **Impact Certificates & Satellite Oracle** — baca status via `getStatus(tokenId)` (dan `getRecord` hanya jika status ≠ `None`), buat geo attestation (preset `healthy` / `degraded` / `fire_hotspot` atau manual), lalu `Mint Impact Certificate` (final milestone `Paid` + `ISSUER_ROLE`), `Report Anomaly & Freeze` (permissionless), dan `Retire Certificate` (terkunci otomatis saat `Frozen`/`Retired`).

## Catatan keamanan

- Frontend tidak menyimpan atau meminta private key; semua transaksi ditandatangani wallet pengguna via `window.ethereum`.
- Tidak ada penggunaan `dangerouslySetInnerHTML` dan tidak ada penyimpanan data sensitif di `localStorage`.
- Semua transfer ERC-20 dari dashboard memakai alur `approve` eksplisit ke alamat kontrak vault/registry dengan nominal sesuai kontrak.
