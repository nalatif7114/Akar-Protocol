import {
  AlertTriangle,
  CheckCircle2,
  Flame,
  Landmark,
  Leaf,
  Recycle,
  RefreshCw,
  Satellite,
  ShieldCheck,
  TreePine,
} from "lucide-react";
import { useEffect, useState } from "react";

import {
  requestGeoAttestation,
  type GeoOracleRequest,
  type GeoOracleResponse,
  type GeoScenario,
} from "../api";
import { appConfig } from "../config";
import type { WalletState } from "../hooks/useWallet";
import {
  ABI_INTERFACES,
  computeTokenIdLocal,
  getReadProvider,
  getRegistryContract,
  getVaultContract,
} from "../lib/contracts";
import {
  CERTIFICATE_STATUS_LABELS,
  decodeContractError,
  errorMessage,
  formatTimestamp,
  parseSafeIntegerInput,
  shortStatusReason,
  shortenMiddle,
  tryParseSafeInteger,
} from "../lib/format";
import type { CertificateView, DashboardTab, ImpactRecordData, Tone } from "../types";
import { Badge, CopyButton, EmptyState, HashLine, Notice, Panel, Spinner, SubCard } from "./ui";

type GeoMode = GeoScenario | "manual";

interface RawImpactRecord {
  programId: bigint;
  vintageYear: bigint;
  parcelRoot: string;
  initialAmount: bigint;
  retiredAmount: bigint;
  initialNdviBps: number | bigint;
  latestNdviBps: number | bigint;
  latestHotspotCount: number | bigint;
  lastObservedAt: bigint;
  status: number | bigint;
}

interface Thresholds {
  minNdviBps: number;
  freezeNdviThreshold: number;
  maxHotspots: number;
}

function mapRecord(raw: RawImpactRecord): ImpactRecordData {
  return {
    programId: BigInt(raw.programId),
    vintageYear: BigInt(raw.vintageYear),
    parcelRoot: raw.parcelRoot,
    initialAmount: BigInt(raw.initialAmount),
    retiredAmount: BigInt(raw.retiredAmount),
    initialNdviBps: Number(raw.initialNdviBps),
    latestNdviBps: Number(raw.latestNdviBps),
    latestHotspotCount: Number(raw.latestHotspotCount),
    lastObservedAt: BigInt(raw.lastObservedAt),
    status: Number(raw.status),
  };
}

function certificateStatusLabel(status: number): string {
  return CERTIFICATE_STATUS_LABELS[status] ?? "None";
}

function certificateStatusTone(status: number): Tone {
  if (status === 1) return "emerald";
  if (status === 2) return "rose";
  if (status === 3) return "neutral";
  return "neutral";
}

function formatUnits(value: bigint): string {
  return value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

const GEO_PRESETS: Array<{
  mode: GeoMode;
  label: string;
  detail: string;
}> = [
  { mode: "healthy", label: "Healthy", detail: "NDVI 7800 bps · 0 hotspot" },
  { mode: "degraded", label: "Degraded", detail: "NDVI 4300 bps · 2 hotspot" },
  { mode: "fire_hotspot", label: "Fire Hotspot", detail: "NDVI 2500 bps · 4 hotspot" },
  { mode: "manual", label: "Manual", detail: "Input NDVI bps & hotspot manual" },
];

export function ImpactPanel({
  wallet,
  refreshSignal,
  onChainChange,
  onNavigate,
}: {
  wallet: WalletState;
  refreshSignal: number;
  onChainChange: () => void;
  onNavigate: (tab: DashboardTab) => void;
}) {
  const [programId, setProgramId] = useState("1");
  const [vintageYear, setVintageYear] = useState(String(new Date().getFullYear()));
  const [parcelId, setParcelId] = useState("parcel-bakau-001");
  const [nonce, setNonce] = useState("0");
  const [deadlineSeconds, setDeadlineSeconds] = useState("3600");
  const [amount, setAmount] = useState("1000");
  const [retireAmount, setRetireAmount] = useState("100");
  const [geoMode, setGeoMode] = useState<GeoMode>("healthy");
  const [manualNdvi, setManualNdvi] = useState("4300");
  const [manualHotspots, setManualHotspots] = useState("2");

  const [certificate, setCertificate] = useState<CertificateView | null>(null);
  const [certLoading, setCertLoading] = useState(false);
  const [certError, setCertError] = useState<string | null>(null);
  const [certLoadedAt, setCertLoadedAt] = useState<number | null>(null);

  const [geoResult, setGeoResult] = useState<GeoOracleResponse | null>(null);
  const [geoLoading, setGeoLoading] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);

  const [isIssuerRole, setIsIssuerRole] = useState(false);
  const [finalMilestonePaid, setFinalMilestonePaid] = useState<boolean | null>(null);
  const [thresholds, setThresholds] = useState<Thresholds | null>(null);

  const [actionKey, setActionKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [localRefresh, setLocalRefresh] = useState(0);

  const parsedProgramId = tryParseSafeInteger(programId, 1);
  const parsedVintageYear = tryParseSafeInteger(vintageYear, 1);
  const tokenIdPreview =
    parsedProgramId !== null && parsedVintageYear !== null
      ? computeTokenIdLocal(BigInt(parsedProgramId), BigInt(parsedVintageYear))
      : null;
  const fullTokenId = tokenIdPreview !== null ? tokenIdPreview.toString() : null;

  // Load registry thresholds and the connected wallet's ISSUER_ROLE.
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (!appConfig.addresses.registry) {
        if (!cancelled) {
          setThresholds(null);
          setIsIssuerRole(false);
        }
        return;
      }
      const registry = getRegistryContract(getReadProvider());
      try {
        const [minNdvi, freezeNdvi, maxHotspots] = await Promise.all([
          registry.minNdviBps(),
          registry.freezeNdviThreshold(),
          registry.maxHotspots(),
        ]);
        if (!cancelled) {
          setThresholds({
            minNdviBps: Number(minNdvi),
            freezeNdviThreshold: Number(freezeNdvi),
            maxHotspots: Number(maxHotspots),
          });
        }
      } catch {
        if (!cancelled) setThresholds(null);
      }

      const account = wallet.account;
      if (!account) {
        if (!cancelled) setIsIssuerRole(false);
        return;
      }
      try {
        const role = (await registry.ISSUER_ROLE()) as string;
        const allowed = Boolean(await registry.hasRole(role, account));
        if (!cancelled) setIsIssuerRole(allowed);
      } catch {
        if (!cancelled) setIsIssuerRole(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [wallet.account, refreshSignal, localRefresh]);

  // Read certificate state: getStatus(tokenId) FIRST, then getRecord only when status != None.
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setCertError(null);
      if (parsedProgramId === null || parsedVintageYear === null) {
        setCertificate(null);
        setCertLoading(false);
        return;
      }
      const pid = BigInt(parsedProgramId);
      const vintage = BigInt(parsedVintageYear);
      const tokenId = computeTokenIdLocal(pid, vintage);

      if (!appConfig.addresses.registry) {
        setCertificate({
          tokenId,
          programId: pid,
          vintageYear: vintage,
          status: 0,
          record: null,
          totalSupply: 0n,
          balance: 0n,
        });
        setCertLoadedAt(Date.now());
        setCertLoading(false);
        return;
      }

      setCertLoading(true);
      try {
        const registry = getRegistryContract(getReadProvider());
        const status = Number(await registry.getStatus(tokenId));

        let record: ImpactRecordData | null = null;
        if (status !== 0) {
          const raw = await registry.getRecord(tokenId);
          record = mapRecord(raw as unknown as RawImpactRecord);
        }

        const account = wallet.account;
        const [supplyResult, balanceResult] = await Promise.allSettled([
          registry.totalSupply(tokenId),
          account ? registry.balanceOf(account, tokenId) : Promise.resolve(0n),
        ]);
        const totalSupply =
          supplyResult.status === "fulfilled" ? BigInt(supplyResult.value as bigint) : 0n;
        const balance = balanceResult.status === "fulfilled" ? BigInt(balanceResult.value as bigint) : 0n;

        if (!cancelled) {
          setCertificate({
            tokenId,
            programId: pid,
            vintageYear: vintage,
            status,
            record,
            totalSupply,
            balance,
          });
          setCertLoadedAt(Date.now());
        }
      } catch (loadError) {
        if (!cancelled) {
          setCertificate(null);
          setCertError(decodeContractError(loadError, ABI_INTERFACES));
        }
      } finally {
        if (!cancelled) setCertLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [parsedProgramId, parsedVintageYear, wallet.account, refreshSignal, localRefresh]);

  // Check whether the final milestone of the program is already Paid.
  useEffect(() => {
    let cancelled = false;
    if (parsedProgramId === null || !appConfig.addresses.vault) {
      setFinalMilestonePaid(null);
      return;
    }
    const vault = getVaultContract(getReadProvider());
    vault
      .isFinalMilestonePaid(BigInt(parsedProgramId))
      .then((paid: boolean) => {
        if (!cancelled) setFinalMilestonePaid(Boolean(paid));
      })
      .catch(() => {
        if (!cancelled) setFinalMilestonePaid(null);
      });
    return () => {
      cancelled = true;
    };
  }, [parsedProgramId, refreshSignal, localRefresh]);

  const walletReason = ((): string | null => {
    if (!wallet.available) return "Wallet EVM tidak terdeteksi di browser.";
    if (!wallet.account || !wallet.signer) return "Hubungkan wallet terlebih dahulu.";
    if (!wallet.isCorrectChain) {
      return `Pindah ke jaringan ${appConfig.network.name} (${appConfig.chainId}) terlebih dahulu.`;
    }
    return null;
  })();

  const certificateBusy = certLoading || actionKey !== null;

  const buildGeoPayload = (): GeoOracleRequest => {
    const pid = parseSafeIntegerInput(programId, "Program ID", { min: 1 });
    const parsedNonce = parseSafeIntegerInput(nonce, "Nonce", { min: 0 });
    const deadline = parseSafeIntegerInput(deadlineSeconds, "Deadline (detik)", {
      min: 1,
      max: 31_536_000,
    });
    const parcel = parcelId.trim();
    if (!parcel) throw new Error("Parcel ID wajib diisi.");

    const base = {
      programId: pid,
      parcelId: parcel,
      nonce: parsedNonce,
      deadlineSeconds: deadline,
      sign: true,
    };

    if (geoMode === "manual") {
      const ndvi = parseSafeIntegerInput(manualNdvi, "NDVI (bps)", { min: 0, max: 10_000 });
      const hotspots = parseSafeIntegerInput(manualHotspots, "Hotspot count", {
        min: 0,
        max: 65_535,
      });
      return { ...base, ndviBps: ndvi, hotspotCount: hotspots };
    }
    return { ...base, scenario: geoMode };
  };

  const handleRequestGeo = async () => {
    setGeoError(null);
    setActionError(null);
    setActionSuccess(null);
    let payload: GeoOracleRequest;
    try {
      payload = buildGeoPayload();
    } catch (buildError) {
      setGeoError(errorMessage(buildError));
      return;
    }
    setGeoLoading(true);
    try {
      const response = await requestGeoAttestation(payload);
      setGeoResult(response);
    } catch (requestError) {
      setGeoError(errorMessage(requestError));
      setGeoResult(null);
    } finally {
      setGeoLoading(false);
    }
  };

  const geoAttestation = geoResult?.attestation ?? null;
  const geoSignature = geoResult?.signed ? geoResult.signature : null;

  const geoProgramMismatch =
    geoAttestation !== null &&
    parsedProgramId !== null &&
    geoAttestation.programId !== parsedProgramId;

  const record = certificate?.record ?? null;
  const retiredAmount = record?.retiredAmount ?? 0n;
  const initialAmount = record?.initialAmount ?? (certificate ? certificate.totalSupply + retiredAmount : 0n);
  const retiredBps = initialAmount > 0n ? Number((retiredAmount * 10_000n) / initialAmount) : 0;
  const progressPercent = Math.min(100, Math.max(0, retiredBps / 100));

  const mintDisabledReason = ((): string | null => {
    if (!appConfig.addresses.registry) return "VITE_IMPACT_REGISTRY_1155_ADDRESS belum diatur.";
    if (!appConfig.addresses.vault) return "VITE_GREEN_CSR_VAULT_ADDRESS belum diatur.";
    if (walletReason) return walletReason;
    if (parsedProgramId === null || parsedVintageYear === null) {
      return "Isi Program ID dan Vintage Year yang valid (>= 1).";
    }
    if (tryParseSafeInteger(amount, 1) === null) {
      return "Amount sertifikat harus bilangan bulat >= 1.";
    }
    if (!isIssuerRole) return "Wallet ini tidak memiliki ISSUER_ROLE pada ImpactRegistry1155.";
    if (finalMilestonePaid !== true) return "Final milestone program belum berstatus Paid.";
    if (!geoResult || !geoSignature) {
      if (geoResult && !geoResult.signed) {
        return `Geo attestation unsigned: ${geoResult.signingSkippedReason ?? "backend belum menandatangani."}`;
      }
      return "Buat geo attestation bertanda tangan terlebih dahulu.";
    }
    if (geoProgramMismatch) return "Program ID geo attestation tidak cocok dengan form.";
    if (certLoading) return "Memuat status sertifikat...";
    if (certError) return "Status sertifikat gagal dibaca; periksa RPC.";
    if (!certificate) return "Status sertifikat belum siap.";
    if (certificate.status !== 0) {
      return `Sertifikat sudah ada dengan status ${certificateStatusLabel(certificate.status)}.`;
    }
    return null;
  })();

  const freezeDisabledReason = ((): string | null => {
    if (!appConfig.addresses.registry) return "VITE_IMPACT_REGISTRY_1155_ADDRESS belum diatur.";
    if (walletReason) return walletReason;
    if (!geoResult || !geoSignature) {
      if (geoResult && !geoResult.signed) {
        return `Geo attestation unsigned: ${geoResult.signingSkippedReason ?? "backend belum menandatangani."}`;
      }
      return "Buat geo attestation (disarankan skenario Fire Hotspot) terlebih dahulu.";
    }
    if (geoProgramMismatch) return "Program ID geo attestation tidak cocok dengan form.";
    if (certLoading) return "Memuat status sertifikat...";
    if (certError) return "Status sertifikat gagal dibaca; periksa RPC.";
    if (!certificate) return "Status sertifikat belum siap.";
    if (certificate.status !== 1) {
      if (certificate.status === 0) return "Sertifikat belum ada (None).";
      if (certificate.status === 2) return "Sertifikat sudah Frozen.";
      return "Sertifikat sudah Retired.";
    }
    if (!record) return "Record sertifikat belum terbaca.";
    if (
      geoAttestation &&
      geoAttestation.parcelRoot.toLowerCase() !== record.parcelRoot.toLowerCase()
    ) {
      return "Parcel root geo attestation tidak sama dengan parcel root sertifikat.";
    }
    if (geoAttestation && geoAttestation.observedAt <= Number(record.lastObservedAt)) {
      return "observedAt harus lebih baru dari lastObservedAt sertifikat.";
    }
    if (thresholds && geoAttestation) {
      const anomaly =
        geoAttestation.ndviBps < thresholds.freezeNdviThreshold ||
        geoAttestation.hotspotCount > thresholds.maxHotspots;
      if (!anomaly) {
        return `Tidak ada anomali: butuh ndviBps < ${thresholds.freezeNdviThreshold} atau hotspotCount > ${thresholds.maxHotspots}. Coba skenario Fire Hotspot.`;
      }
    }
    return null;
  })();

  const retireDisabledReason = ((): string | null => {
    if (!appConfig.addresses.registry) return "VITE_IMPACT_REGISTRY_1155_ADDRESS belum diatur.";
    if (walletReason) return walletReason;
    if (certLoading) return "Memuat status sertifikat...";
    if (certError) return "Status sertifikat gagal dibaca; periksa RPC.";
    if (!certificate) return "Status sertifikat belum siap.";
    if (certificate.status === 2) return "Sertifikat Frozen terkunci dan tidak dapat di-retire.";
    if (certificate.status === 3) return "Sertifikat sudah Retired penuh.";
    if (certificate.status !== 1) return "Sertifikat belum ada (None).";
    const retireValue = tryParseSafeInteger(retireAmount, 1);
    if (retireValue === null) return "Jumlah retire harus bilangan bulat >= 1.";
    if (BigInt(retireValue) > certificate.balance) {
      return `Jumlah retire melebihi saldo wallet (${formatUnits(certificate.balance)} unit).`;
    }
    return null;
  })();

  const attestationTuple = (): unknown[] | null => {
    if (!geoAttestation) return null;
    return [
      BigInt(geoAttestation.programId),
      geoAttestation.parcelRoot,
      BigInt(geoAttestation.ndviBps),
      BigInt(geoAttestation.hotspotCount),
      BigInt(geoAttestation.observedAt),
      BigInt(geoAttestation.nonce),
      BigInt(geoAttestation.deadline),
    ];
  };

  const handleMint = async () => {
    setActionError(null);
    setActionSuccess(null);
    if (mintDisabledReason) {
      setActionError(mintDisabledReason);
      return;
    }
    if (!wallet.signer || !geoSignature || geoAttestation === null || !certificate) return;
    const tuple = attestationTuple();
    if (!tuple) return;
    setActionKey("mint");
    try {
      const pid = parseSafeIntegerInput(programId, "Program ID", { min: 1 });
      const vintage = parseSafeIntegerInput(vintageYear, "Vintage year", { min: 1 });
      const mintAmount = parseSafeIntegerInput(amount, "Amount", { min: 1 });
      const registry = getRegistryContract(wallet.signer);
      const tx = await registry.mintImpactCertificate(
        BigInt(pid),
        BigInt(vintage),
        BigInt(mintAmount),
        tuple,
        geoSignature,
      );
      await tx.wait();
      setActionSuccess(
        `Sertifikat dampak berhasil di-mint: program #${pid}, vintage ${vintage}, ${formatUnits(
          BigInt(mintAmount),
        )} unit.`,
      );
      setLocalRefresh((value) => value + 1);
      onChainChange();
    } catch (mintError) {
      setActionError(decodeContractError(mintError, ABI_INTERFACES));
    } finally {
      setActionKey(null);
    }
  };

  const handleFreeze = async () => {
    setActionError(null);
    setActionSuccess(null);
    if (freezeDisabledReason) {
      setActionError(freezeDisabledReason);
      return;
    }
    if (!wallet.signer || !geoSignature || !certificate) return;
    const tuple = attestationTuple();
    if (!tuple) return;
    setActionKey("freeze");
    try {
      const registry = getRegistryContract(wallet.signer);
      const tx = await registry.reportAnomalyAndFreeze(certificate.tokenId, tuple, geoSignature);
      await tx.wait();
      setActionSuccess(
        `Anomali dilaporkan; sertifikat token #${certificate.tokenId.toString()} dibekukan (Frozen).`,
      );
      setLocalRefresh((value) => value + 1);
      onChainChange();
    } catch (freezeError) {
      setActionError(decodeContractError(freezeError, ABI_INTERFACES));
    } finally {
      setActionKey(null);
    }
  };

  const handleRetire = async () => {
    setActionError(null);
    setActionSuccess(null);
    if (retireDisabledReason) {
      setActionError(retireDisabledReason);
      return;
    }
    if (!wallet.signer || !certificate) return;
    setActionKey("retire");
    try {
      const retireValue = parseSafeIntegerInput(retireAmount, "Jumlah retire", { min: 1 });
      const registry = getRegistryContract(wallet.signer);
      const tx = await registry.retire(certificate.tokenId, BigInt(retireValue));
      await tx.wait();
      setActionSuccess(
        `Sebanyak ${formatUnits(BigInt(retireValue))} unit sertifikat berhasil di-retire.`,
      );
      setLocalRefresh((value) => value + 1);
      onChainChange();
    } catch (retireError) {
      setActionError(decodeContractError(retireError, ABI_INTERFACES));
    } finally {
      setActionKey(null);
    }
  };

  const statusBadge = certificate ? (
    <Badge tone={certificateStatusTone(certificate.status)} dot>
      {certificateStatusLabel(certificate.status)}
    </Badge>
  ) : (
    <Badge tone="neutral">None</Badge>
  );

  const retireInputLocked =
    certificate !== null && (certificate.status === 2 || certificate.status === 3);

  const actionDisabledReasons = [mintDisabledReason, freezeDisabledReason, retireDisabledReason];
  const hasEnvActionBlock = actionDisabledReasons.some((reason) => reason?.includes("VITE_"));
  const isEnvReason = (reason: string | null): boolean => Boolean(reason?.includes("VITE_"));

  return (
    <Panel
      icon={<TreePine size={19} />}
      eyebrow="Impact & MRV"
      title="Impact Certificates & Satellite Oracle"
      description="Sertifikat dampak ERC-1155 per program & vintage. Oracle geo menghasilkan attestation EIP-712 untuk mint, freeze anomali, dan retire."
      actions={
        <>
          {wallet.account ? (
            <Badge tone={isIssuerRole ? "emerald" : "neutral"} title="ISSUER_ROLE pada ImpactRegistry1155">
              <ShieldCheck size={11} /> {isIssuerRole ? "ISSUER_ROLE aktif" : "Tanpa ISSUER_ROLE"}
            </Badge>
          ) : null}
          {finalMilestonePaid !== null ? (
            <Badge tone={finalMilestonePaid ? "emerald" : "amber"}>
              Final milestone {finalMilestonePaid ? "Paid" : "belum Paid"}
            </Badge>
          ) : null}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigate("escrow")}
          >
            <Landmark size={12} /> Cek Escrow
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setLocalRefresh((value) => value + 1)}
            disabled={certLoading || !appConfig.addresses.registry}
          >
            {certLoading ? <Spinner size={12} /> : <RefreshCw size={12} />}
            Refresh sertifikat
          </button>
        </>
      }
    >
      {actionError ? <Notice tone="rose">{actionError}</Notice> : null}
      {actionSuccess ? (
        <Notice tone="emerald">
          <CheckCircle2 size={15} /> <span>{actionSuccess}</span>
        </Notice>
      ) : null}

      <div className="impact-grid">
        <div className="stack">
          <SubCard
            title="Impact Certificate Explorer"
            description="Token ID = uint256(keccak256(abi.encode(programId, vintageYear))). Status dibaca via getStatus lebih dulu; getRecord hanya dipanggil bila status bukan None."
            actions={statusBadge}
          >
            <div className="form-grid cols-2">
              <label className="field">
                <span className="field-label">Program ID</span>
                <input
                  className="input mono"
                  inputMode="numeric"
                  value={programId}
                  onChange={(event) => setProgramId(event.target.value)}
                  disabled={certificateBusy}
                />
              </label>
              <label className="field">
                <span className="field-label">Vintage Year</span>
                <input
                  className="input mono"
                  inputMode="numeric"
                  value={vintageYear}
                  onChange={(event) => setVintageYear(event.target.value)}
                  disabled={certificateBusy}
                />
              </label>
              <div className="field token-id-field">
                <span className="field-label">Token ID</span>
                <div className="token-id-box">
                  <code className="token-id-pill" title={fullTokenId ?? undefined}>
                    {fullTokenId !== null ? shortenMiddle(fullTokenId, 10, 8) : "—"}
                  </code>
                  {fullTokenId !== null ? (
                    <CopyButton value={fullTokenId} label="Copy" copiedLabel="Copied" />
                  ) : null}
                </div>
              </div>
            </div>

            {certError ? <Notice tone="rose">{certError}</Notice> : null}

            {certLoading && !certificate ? (
              <div className="loading-row">
                <Spinner size={15} /> Membaca status sertifikat on-chain…
              </div>
            ) : null}

            {certificate && certificate.status === 0 ? (
              <EmptyState icon={<Leaf size={20} />} title="Sertifikat belum di-mint (None)">
                {appConfig.addresses.registry
                  ? "getStatus(tokenId) mengembalikan None, sehingga getRecord(tokenId) tidak dipanggil. Selesaikan final milestone Paid lalu mint dengan geo attestation."
                  : "Mode preview: isi alamat registry di dashboard/.env untuk membaca status on-chain."}
              </EmptyState>
            ) : null}

            {record ? (
              <>
                <div className="progress-block">
                  <div className="progress-head">
                    <span>
                      <strong>Retired:</strong> {formatUnits(record.retiredAmount)} /{" "}
                      {formatUnits(record.initialAmount)} unit
                    </span>
                    <span className="mono">{progressPercent.toFixed(2)}%</span>
                  </div>
                  <div
                    className="progress-track"
                    role="progressbar"
                    aria-label="Rasio retired terhadap initial supply"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(progressPercent)}
                  >
                    <div
                      className={`progress-fill ${progressPercent >= 100 ? "done" : ""}`}
                      style={{ width: `${progressPercent}%` }}
                    />
                  </div>
                  <div className="progress-foot">
                    <span>Supply aktif saat ini: {formatUnits(certificate?.totalSupply ?? 0n)} unit</span>
                    <span>Saldo wallet: {formatUnits(certificate?.balance ?? 0n)} unit</span>
                  </div>
                </div>

                <div className="meta-grid">
                  <div className="meta-item">
                    <span>Status</span>
                    <strong>
                      <Badge tone={certificateStatusTone(record.status)} dot>
                        {certificateStatusLabel(record.status)}
                      </Badge>
                    </strong>
                  </div>
                  <div className="meta-item">
                    <span>Program / Vintage</span>
                    <strong className="mono">
                      #{record.programId.toString()} · {record.vintageYear.toString()}
                    </strong>
                  </div>
                  <div className="meta-item">
                    <span>Initial amount</span>
                    <strong className="mono">{formatUnits(record.initialAmount)} unit</strong>
                  </div>
                  <div className="meta-item">
                    <span>Retired amount</span>
                    <strong className="mono">{formatUnits(record.retiredAmount)} unit</strong>
                  </div>
                  <div className="meta-item">
                    <span>NDVI awal → terbaru</span>
                    <strong className="mono">
                      {record.initialNdviBps} → {record.latestNdviBps} bps
                    </strong>
                  </div>
                  <div className="meta-item">
                    <span>Hotspot terbaru</span>
                    <strong className="mono">{record.latestHotspotCount}</strong>
                  </div>
                  <div className="meta-item">
                    <span>Observasi terakhir</span>
                    <strong>{formatTimestamp(record.lastObservedAt)}</strong>
                  </div>
                  <div className="meta-item">
                    <span>Threshold registry</span>
                    <strong className="mono">
                      {thresholds
                        ? `min ${thresholds.minNdviBps} · freeze < ${thresholds.freezeNdviThreshold} · max ${thresholds.maxHotspots} hotspot`
                        : "—"}
                    </strong>
                  </div>
                </div>
                <HashLine label="Parcel Root (bytes32)" value={record.parcelRoot} />
              </>
            ) : null}

            {certificate && certificate.status !== 0 && !record && !certLoading ? (
              <Notice tone="amber">
                Status sertifikat {certificateStatusLabel(certificate.status)} tetapi record belum
                terbaca. Tekan Refresh sertifikat.
              </Notice>
            ) : null}

            <div className="cert-footer">
              <span className="updated-at">
                {certLoadedAt
                  ? `Diperbarui ${new Date(certLoadedAt).toLocaleTimeString("id-ID")}`
                  : "Belum diperbarui"}
                {thresholds ? ` · min NDVI ${thresholds.minNdviBps} bps` : ""}
              </span>
            </div>
          </SubCard>

          <SubCard
            title="Certificate Actions"
            description="Mint butuh final milestone Paid + ISSUER_ROLE. Freeze permissionless (butuh geo anomaly attestation). Retire mengunci otomatis saat Frozen/Retired."
          >
            {hasEnvActionBlock ? (
              <p className="action-help action-hint" title="Lengkapi alamat kontrak di dashboard/.env.">
                Preview: alamat kontrak belum diatur di banner atas.
              </p>
            ) : null}
            <div className="impact-action-grid">
              <div className="impact-action">
                <div className="impact-action-head">
                  <strong>
                    <Leaf size={14} /> Mint Impact Certificate
                  </strong>
                  <span className="action-help">Final milestone Paid + ISSUER_ROLE</span>
                </div>
                <p className="action-help">
                  Gunakan geo attestation yang lolos batas registry (mis. skenario <strong>Healthy</strong>:
                  NDVI 7800 bps, 0 hotspot) dan parcel yang belum diklaim.
                </p>
                <label className="field">
                  <span className="field-label">Amount sertifikat (unit)</span>
                  <input
                    className="input mono"
                    inputMode="numeric"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    disabled={certificateBusy}
                  />
                </label>
                <button
                  type="button"
                  className="btn btn-primary btn-block"
                  onClick={() => void handleMint()}
                  disabled={certificateBusy || mintDisabledReason !== null}
                  title={mintDisabledReason ?? "Mint sertifikat ERC-1155"}
                >
                  {actionKey === "mint" ? <Spinner size={13} /> : <Leaf size={13} />}
                  {actionKey === "mint" ? "Minting certificate..." : "Mint Impact Certificate"}
                </button>
                {mintDisabledReason && !isEnvReason(mintDisabledReason) ? (
                  <p className="action-help action-hint" title={mintDisabledReason}>
                    {shortStatusReason(mintDisabledReason)}
                  </p>
                ) : null}
              </div>

              <div className="impact-action">
                <div className="impact-action-head">
                  <strong>
                    <Flame size={14} /> Report Anomaly &amp; Freeze
                  </strong>
                  <span className="action-help">Permissionless · status harus Active</span>
                </div>
                <p className="action-help">
                  Menggunakan geo attestation terbaru yang bertanda tangan. Gunakan skenario{" "}
                  <strong>Fire Hotspot</strong> (NDVI 2500, 4 hotspot) agar anomali terdeteksi.
                </p>
                <button
                  type="button"
                  className="btn btn-amber btn-block"
                  onClick={() => void handleFreeze()}
                  disabled={certificateBusy || freezeDisabledReason !== null}
                  title={freezeDisabledReason ?? "Laporkan anomali dan bekukan sertifikat"}
                >
                  {actionKey === "freeze" ? <Spinner size={13} /> : <Flame size={13} />}
                  {actionKey === "freeze" ? "Melaporkan anomali..." : "Report Anomaly & Freeze"}
                </button>
                {freezeDisabledReason && !isEnvReason(freezeDisabledReason) ? (
                  <p className="action-help action-hint" title={freezeDisabledReason}>
                    {shortStatusReason(freezeDisabledReason)}
                  </p>
                ) : null}
              </div>

              <div className="impact-action">
                <div className="impact-action-head">
                  <strong>
                    <Recycle size={14} /> Retire Certificate
                  </strong>
                  <span className="action-help">Auto-locked saat Frozen / Retired</span>
                </div>
                <label className="field">
                  <span className="field-label">
                    Jumlah retire (unit) · saldo wallet:{" "}
                    {certificate ? formatUnits(certificate.balance) : "—"}
                  </span>
                  <input
                    className="input mono"
                    inputMode="numeric"
                    value={retireAmount}
                    onChange={(event) => setRetireAmount(event.target.value)}
                    disabled={certificateBusy || retireInputLocked}
                    placeholder={retireInputLocked ? "Terkunci" : "100"}
                  />
                </label>
                <button
                  type="button"
                  className="btn btn-secondary btn-block"
                  onClick={() => void handleRetire()}
                  disabled={certificateBusy || retireDisabledReason !== null}
                  title={retireDisabledReason ?? "Retire sertifikat milik wallet"}
                >
                  {actionKey === "retire" ? <Spinner size={13} /> : <Recycle size={13} />}
                  {actionKey === "retire" ? "Retiring certificate..." : "Retire Certificate"}
                </button>
                {retireDisabledReason && !isEnvReason(retireDisabledReason) ? (
                  <p className="action-help action-hint" title={retireDisabledReason}>
                    {shortStatusReason(retireDisabledReason)}
                  </p>
                ) : null}
              </div>
            </div>
          </SubCard>
        </div>

        <div className="stack">
          <SubCard
            title="Satellite Oracle · POST /oracle/geo"
            description="Pilih preset skenario atau isi NDVI bps dan hotspot manual. Backend mengembalikan attestation EIP-712 bertanda tangan untuk dipakai on-chain."
            actions={
              <Badge tone="neutral" title="Endpoint FastAPI">
                {appConfig.apiBaseUrl}
              </Badge>
            }
          >
            <div className="form-grid cols-3">
              <label className="field">
                <span className="field-label">Program ID</span>
                <input
                  className="input mono"
                  inputMode="numeric"
                  value={programId}
                  onChange={(event) => setProgramId(event.target.value)}
                  disabled={certificateBusy}
                />
              </label>
              <label className="field grow">
                <span className="field-label">Parcel ID</span>
                <input
                  className="input mono"
                  value={parcelId}
                  onChange={(event) => setParcelId(event.target.value)}
                  disabled={geoLoading}
                  placeholder="parcel-bakau-001"
                />
              </label>
              <label className="field">
                <span className="field-label">Nonce</span>
                <input
                  className="input mono"
                  inputMode="numeric"
                  value={nonce}
                  onChange={(event) => setNonce(event.target.value)}
                  disabled={geoLoading}
                />
              </label>
            </div>

            <div className="field-group">
              <div className="field-group-head">
                <span className="field-label">Skenario observasi</span>
                <label className="inline-deadline">
                  <span className="field-label">Deadline (detik)</span>
                  <input
                    className="input mono"
                    inputMode="numeric"
                    value={deadlineSeconds}
                    onChange={(event) => setDeadlineSeconds(event.target.value)}
                    disabled={geoLoading}
                  />
                </label>
              </div>
              <div className="preset-grid" role="group" aria-label="Skenario geo oracle">
                {GEO_PRESETS.map((preset) => (
                  <button
                    key={preset.mode}
                    type="button"
                    className={`preset-card ${geoMode === preset.mode ? "selected" : ""}`}
                    aria-pressed={geoMode === preset.mode}
                    onClick={() => setGeoMode(preset.mode)}
                    disabled={geoLoading}
                  >
                    <strong>{preset.label}</strong>
                    <span>{preset.detail}</span>
                  </button>
                ))}
              </div>
            </div>

            {geoMode === "manual" ? (
              <div className="form-grid cols-2">
                <label className="field">
                  <span className="field-label">NDVI (bps, 0–10.000)</span>
                  <input
                    className="input mono"
                    inputMode="numeric"
                    value={manualNdvi}
                    onChange={(event) => setManualNdvi(event.target.value)}
                    disabled={geoLoading}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Hotspot count (0–65.535)</span>
                  <input
                    className="input mono"
                    inputMode="numeric"
                    value={manualHotspots}
                    onChange={(event) => setManualHotspots(event.target.value)}
                    disabled={geoLoading}
                  />
                </label>
              </div>
            ) : null}

            {geoError ? <Notice tone="rose">{geoError}</Notice> : null}
            {geoProgramMismatch ? (
              <Notice tone="amber">
                Geo attestation terakhir untuk program #{geoAttestation?.programId.toString()}, bukan #
                {parsedProgramId ?? "?"}. Buat ulang attestation atau samakan Program ID.
              </Notice>
            ) : null}

            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={() => void handleRequestGeo()}
              disabled={geoLoading}
            >
              {geoLoading ? <Spinner size={13} /> : <Satellite size={14} />}
              {geoLoading ? "Meminta geo attestation..." : "Request Geo Attestation"}
            </button>
            <p className="action-help">
              Memanggil FastAPI <code>POST /oracle/geo</code> di {appConfig.apiBaseUrl}. Panel ini tetap
              berfungsi meskipun wallet belum terhubung.
            </p>
          </SubCard>

          <SubCard
            title="Geo Attestation Result"
            description="Attestation siap dipakai untuk mintImpactCertificate atau reportAnomalyAndFreeze."
            actions={
              geoResult ? (
                <Badge tone={geoResult.signed ? "emerald" : "amber"} dot>
                  {geoResult.signed ? "Signed" : "Unsigned"}
                </Badge>
              ) : null
            }
          >
            {geoLoading ? (
              <div className="loading-row">
                <Spinner size={16} /> Menghubungi oracle geo…
              </div>
            ) : !geoResult ? (
              <EmptyState icon={<Satellite size={20} />} title="Belum ada geo attestation">
                Pilih skenario di atas lalu tekan Request Geo Attestation. Hasilnya menampilkan
                attestation, digest, signature, dan status signer backend.
              </EmptyState>
            ) : (
              <>
                {geoResult.signed ? (
                  <div className="signed-line">
                    <ShieldCheck size={14} />
                    <span>
                      Signed{geoResult.scenario ? ` · skenario ${geoResult.scenario}` : " · manual"}
                    </span>
                    {geoResult.signer ? <code className="mono">{geoResult.signer}</code> : null}
                  </div>
                ) : (
                  <Notice tone="amber">
                    <AlertTriangle size={15} />
                    <span>
                      <strong>Unsigned:</strong>{" "}
                      {geoResult.signingSkippedReason ??
                        "Backend belum menandatangani attestation; mint/freeze membutuhkan signature."}
                    </span>
                  </Notice>
                )}

                <div className="meta-grid">
                  <div className="meta-item">
                    <span>Program ID</span>
                    <strong className="mono">{geoResult.attestation.programId}</strong>
                  </div>
                  <div className="meta-item">
                    <span>NDVI</span>
                    <strong className="mono">{geoResult.attestation.ndviBps} bps</strong>
                  </div>
                  <div className="meta-item">
                    <span>Hotspot count</span>
                    <strong className="mono">{geoResult.attestation.hotspotCount}</strong>
                  </div>
                  <div className="meta-item">
                    <span>Nonce</span>
                    <strong className="mono">{geoResult.attestation.nonce}</strong>
                  </div>
                  <div className="meta-item">
                    <span>Observed at</span>
                    <strong>{formatTimestamp(geoResult.attestation.observedAt)}</strong>
                  </div>
                  <div className="meta-item">
                    <span>Deadline</span>
                    <strong>{formatTimestamp(geoResult.attestation.deadline)}</strong>
                  </div>
                </div>

                <HashLine label="Parcel Root (bytes32)" value={geoResult.attestation.parcelRoot} />
                <HashLine label="EIP-712 Digest" value={geoResult.digest} />
                <HashLine
                  label="Signature (65-byte hex)"
                  value={geoResult.signature}
                  emptyText="Unsigned — belum ada signature dari backend"
                />
                <HashLine label="Signer" value={geoResult.signer} />
              </>
            )}
          </SubCard>
        </div>
      </div>
    </Panel>
  );
}
