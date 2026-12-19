# Opencode Agent Rules (BakauVault)

- Selalu baca `SPEC.md` sebelum menulis atau mengubah file.
- Kerjakan HANYA 1 modul/task yang diminta di prompt. Jangan refactor kontrak lain tanpa diminta.
- Solidity rules:
  - Gunakan custom errors, bukan string `require(...)` panjang.
  - Terapkan Checks-Effects-Interactions (CEI) dan `ReentrancyGuard` pada fungsi eksternal yang memindahkan token.
  - Gunakan `SafeERC20` untuk semua transfer ERC-20.
  - Hindari upgradeable proxy / ERC-7201 pada MVP kecuali diminta eksplisit; jaga arsitektur tetap modular & sederhana dulu.
  - Pisahkan pencatatan akuntansi `escrowBalance` dan `bondBalance` (jangan pakai `token.balanceOf(address(this))` untuk perhitungan distribusi).
  - Jangan pernah me-hardcode private key di skrip atau test.
- Setelah selesai edit file di `contracts/`, wajib jalankan:
  `forge build` dan `forge test` (atau test file terkait), lalu laporkan hasil outputnya secara ringkas.
- Jika menemukan ambiguitas di `SPEC.md`, berhenti dan tanyakan — jangan mengarang aturan bisnis baru.