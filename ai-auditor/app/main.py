"""FastAPI service for LPJ pre-auditing and simulated geo attestations.

Default port is 8001. Private keys are only read from environment configuration and are
never returned by any endpoint or included in error messages.
"""

from __future__ import annotations

import json
import re
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .auditor import AuditEngine, AuditEngineUnavailable, build_auditor
from .config import Settings, load_settings
from .eip712 import (
    build_geo_attestation,
    build_lpj_attestation,
    canonical_json_hash,
    digest_geo_attestation,
    digest_lpj_attestation,
    sign_geo_attestation,
    sign_lpj_attestation,
)
from .geo import compute_parcel_root, resolve_geo_scenario

FIXTURES_DIR = Path(__file__).resolve().parent.parent / "fixtures"
FIXTURE_FILES = ("lpj_low_risk.json", "lpj_medium_risk.json", "lpj_high_risk.json")
MAX_UINT256 = 2**256 - 1
MAX_UINT64 = 2**64 - 1
HEX_BYTES32_PATTERN = r"^0x[0-9a-fA-F]{64}$"
HEX_BYTES32_RE = re.compile(HEX_BYTES32_PATTERN)
MAX_DEADLINE_SECONDS = 31_536_000


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class RabItem(StrictModel):
    category: str = Field(min_length=1)
    description: str = ""
    maxAmount: int = Field(gt=0, le=MAX_UINT256)

    @field_validator("category")
    @classmethod
    def _category_non_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("category must not be blank")
        return cleaned

    @field_validator("description")
    @classmethod
    def _description_clean(cls, value: str) -> str:
        return value.strip()


class ExpenseItem(StrictModel):
    description: str = Field(min_length=1)
    category: str | None = None
    amount: int = Field(gt=0, le=MAX_UINT256)

    @field_validator("description")
    @classmethod
    def _description_non_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("description must not be blank")
        return cleaned

    @field_validator("category")
    @classmethod
    def _category_clean(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("category must not be blank when provided")
        return cleaned


class LpjAuditRequest(StrictModel):
    programId: int = Field(ge=1, le=MAX_UINT256)
    milestoneId: int = Field(ge=0, le=MAX_UINT256)
    nonce: int = Field(ge=0, le=MAX_UINT256)
    deadlineSeconds: int = Field(default=3600, ge=1, le=MAX_DEADLINE_SECONDS)
    rabItems: list[RabItem] = Field(min_length=1)
    expenses: list[ExpenseItem] = Field(min_length=1)
    notes: str | list[str] | None = None
    sign: bool = True


class LpjAttestationOut(StrictModel):
    programId: int = Field(ge=1, le=MAX_UINT256)
    milestoneId: int = Field(ge=0, le=MAX_UINT256)
    reportHash: str = Field(pattern=HEX_BYTES32_PATTERN)
    riskScore: int = Field(ge=0, le=100)
    nonce: int = Field(ge=0, le=MAX_UINT256)
    deadline: int = Field(ge=0, le=MAX_UINT256)


class LpjAuditResponse(StrictModel):
    reportHash: str = Field(pattern=HEX_BYTES32_PATTERN)
    riskScore: int = Field(ge=0, le=100)
    riskTier: Literal["low", "medium", "high"]
    findings: list[str]
    engineMode: str
    signed: bool
    attestation: LpjAttestationOut
    digest: str | None = None
    signature: str | None = None
    signer: str | None = None
    signingSkippedReason: str | None = None


class GeoOracleRequest(StrictModel):
    programId: int = Field(ge=1, le=MAX_UINT256)
    parcelId: str | None = None
    parcelRoot: str | None = None
    scenario: Literal["healthy", "degraded", "fire_hotspot"] | None = None
    ndviBps: int | None = Field(default=None, ge=0, le=10_000)
    hotspotCount: int | None = Field(default=None, ge=0, le=65_535)
    observedAt: int | None = Field(default=None, ge=0, le=MAX_UINT64)
    nonce: int = Field(ge=0, le=MAX_UINT256)
    deadlineSeconds: int = Field(default=3600, ge=1, le=MAX_DEADLINE_SECONDS)
    sign: bool = True

    @model_validator(mode="after")
    def _validate_geo_inputs(self) -> "GeoOracleRequest":
        if (self.parcelId is None) == (self.parcelRoot is None):
            raise ValueError("provide exactly one of parcelId or parcelRoot")
        if self.parcelId is not None and not self.parcelId.strip():
            raise ValueError("parcelId must not be blank")
        if self.parcelRoot is not None:
            if HEX_BYTES32_RE.fullmatch(self.parcelRoot) is None:
                raise ValueError("parcelRoot must be a 0x-prefixed 32-byte hex string")
            if int(self.parcelRoot, 16) == 0:
                raise ValueError("parcelRoot must not be zero")

        if self.scenario is not None:
            if self.ndviBps is not None or self.hotspotCount is not None:
                raise ValueError("use either scenario or manual ndviBps/hotspotCount, not both")
        elif self.ndviBps is None or self.hotspotCount is None:
            raise ValueError("ndviBps and hotspotCount are required when scenario is omitted")
        return self


class GeoAttestationOut(StrictModel):
    programId: int = Field(ge=1, le=MAX_UINT256)
    parcelRoot: str = Field(pattern=HEX_BYTES32_PATTERN)
    ndviBps: int = Field(ge=0, le=10_000)
    hotspotCount: int = Field(ge=0, le=65_535)
    observedAt: int = Field(ge=0, le=MAX_UINT64)
    nonce: int = Field(ge=0, le=MAX_UINT256)
    deadline: int = Field(ge=0, le=MAX_UINT256)


class GeoOracleResponse(StrictModel):
    signed: bool
    attestation: GeoAttestationOut
    digest: str | None = None
    signature: str | None = None
    signer: str | None = None
    scenario: str | None = None
    signingSkippedReason: str | None = None


def _load_fixtures() -> list[dict[str, Any]]:
    fixtures: list[dict[str, Any]] = []
    for filename in FIXTURE_FILES:
        path = FIXTURES_DIR / filename
        with path.open("r", encoding="utf-8") as handle:
            fixture = json.load(handle)
        # Validate fixture shape at startup so demo samples never fail at request time.
        LpjAuditRequest.model_validate(fixture["request"])
        fixtures.append(fixture)
    return fixtures


def _build_report_document(request: LpjAuditRequest) -> dict[str, Any]:
    return {
        "programId": request.programId,
        "milestoneId": request.milestoneId,
        "rabItems": [
            {
                "category": item.category,
                "description": item.description,
                "maxAmount": item.maxAmount,
            }
            for item in request.rabItems
        ],
        "expenses": [
            {
                "description": expense.description,
                "category": expense.category,
                "amount": expense.amount,
            }
            for expense in request.expenses
        ],
        "notes": request.notes if request.notes is not None else "",
    }


def _signing_skipped_reason(settings: Settings, *, nlp_signer: bool) -> str:
    missing: list[str] = []
    if not settings.gate_configured:
        missing.append("ATTESTATION_GATE_ADDRESS")
    if nlp_signer:
        if not settings.nlp_signer_configured:
            missing.append("NLP_AUDITOR_PRIVATE_KEY")
    else:
        if not settings.geo_signer_configured:
            missing.append("GEO_ORACLE_PRIVATE_KEY")
    return "Signing dinonaktifkan karena env belum lengkap: " + ", ".join(missing)


def create_app(
    settings: Settings | None = None,
    now_fn: Callable[[], float] | None = None,
) -> FastAPI:
    resolved_settings = settings or load_settings()
    clock: Callable[[], float] = now_fn or time.time

    app = FastAPI(
        title="Akar-Protocol AI Auditor & Geo Oracle",
        version="0.1.0",
        description="LPJ pre-audit heuristic engine and MVP geo attestation signer for Akar Protocol.",
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=resolved_settings.cors_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["*"],
    )

    fixtures = _load_fixtures()
    auditor: AuditEngine | None
    auditor_error: str | None = None
    try:
        auditor = build_auditor(resolved_settings.audit_engine_mode, resolved_settings.indobert_model_path)
    except AuditEngineUnavailable as exc:
        auditor = None
        auditor_error = str(exc)

    app.state.settings = resolved_settings
    app.state.auditor = auditor
    app.state.fixtures = fixtures

    @app.get("/health")
    def health() -> dict[str, Any]:
        return {
            "status": "ok" if auditor is not None else "degraded",
            "chainId": resolved_settings.chain_id,
            "auditEngineMode": resolved_settings.audit_engine_mode,
            "auditEngineAvailable": auditor is not None,
            "gateConfigured": resolved_settings.gate_configured,
            "gateAddressConfigured": resolved_settings.gate_configured,
            "gateAddress": resolved_settings.attestation_gate_address or None,
            "nlpAuditorSignerConfigured": resolved_settings.nlp_signer_configured,
            "geoOracleSignerConfigured": resolved_settings.geo_signer_configured,
            "signerEnvConfigured": {
                "nlpAuditor": resolved_settings.nlp_signer_configured,
                "geoOracle": resolved_settings.geo_signer_configured,
            },
        }

    @app.get("/fixtures/lpj")
    def lpj_fixtures() -> list[dict[str, Any]]:
        return fixtures

    @app.post("/audit/lpj", response_model=LpjAuditResponse)
    def audit_lpj(request: LpjAuditRequest) -> LpjAuditResponse:
        if auditor is None:
            raise HTTPException(
                status_code=503,
                detail=auditor_error or "Audit engine tidak tersedia.",
            )

        document = _build_report_document(request)
        report_hash = canonical_json_hash(document)
        result = auditor.audit(
            [item.model_dump() for item in request.rabItems],
            [expense.model_dump() for expense in request.expenses],
            request.notes,
        )

        now = int(clock())
        deadline = now + request.deadlineSeconds
        attestation_dict = build_lpj_attestation(
            program_id=request.programId,
            milestone_id=request.milestoneId,
            report_hash=report_hash,
            risk_score=result.risk_score,
            nonce=request.nonce,
            deadline=deadline,
        )

        digest: str | None = None
        signature: str | None = None
        signer: str | None = None
        signed = False
        skipped_reason: str | None = None

        if resolved_settings.gate_configured:
            digest = digest_lpj_attestation(
                attestation_dict,
                resolved_settings.chain_id,
                resolved_settings.attestation_gate_address,
            )

        if not request.sign:
            skipped_reason = "sign=false: mode unsigned diminta."
        elif resolved_settings.audit_signing_ready():
            try:
                signed_payload = sign_lpj_attestation(
                    attestation_dict,
                    resolved_settings.nlp_auditor_private_key,
                    resolved_settings.chain_id,
                    resolved_settings.attestation_gate_address,
                )
            except Exception:
                raise HTTPException(
                    status_code=500,
                    detail="Gagal menandatangani LPJ attestation; periksa konfigurasi signer.",
                ) from None
            signed = True
            digest = signed_payload["digest"]
            signature = signed_payload["signature"]
            signer = signed_payload["signer"]
        else:
            skipped_reason = _signing_skipped_reason(resolved_settings, nlp_signer=True)

        return LpjAuditResponse(
            reportHash=report_hash,
            riskScore=result.risk_score,
            riskTier=result.risk_tier,  # type: ignore[arg-type]
            findings=result.findings,
            engineMode=result.engine_mode,
            signed=signed,
            attestation=LpjAttestationOut.model_validate(attestation_dict),
            digest=digest,
            signature=signature,
            signer=signer,
            signingSkippedReason=skipped_reason,
        )

    @app.post("/oracle/geo", response_model=GeoOracleResponse)
    def oracle_geo(request: GeoOracleRequest) -> GeoOracleResponse:
        if request.parcelRoot is not None:
            parcel_root = request.parcelRoot.lower()
        else:
            try:
                parcel_root = compute_parcel_root(request.parcelId or "")
            except ValueError as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from None

        now = int(clock())
        try:
            observation = resolve_geo_scenario(
                request.scenario,
                ndvi_bps=request.ndviBps,
                hotspot_count=request.hotspotCount,
                observed_at=request.observedAt,
                now=now,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from None

        deadline = now + request.deadlineSeconds
        attestation_dict = build_geo_attestation(
            program_id=request.programId,
            parcel_root=parcel_root,
            ndvi_bps=observation["ndviBps"],
            hotspot_count=observation["hotspotCount"],
            observed_at=observation["observedAt"],
            nonce=request.nonce,
            deadline=deadline,
        )

        digest: str | None = None
        signature: str | None = None
        signer: str | None = None
        signed = False
        skipped_reason: str | None = None

        if resolved_settings.gate_configured:
            digest = digest_geo_attestation(
                attestation_dict,
                resolved_settings.chain_id,
                resolved_settings.attestation_gate_address,
            )

        if not request.sign:
            skipped_reason = "sign=false: mode unsigned diminta."
        elif resolved_settings.geo_signing_ready():
            try:
                signed_payload = sign_geo_attestation(
                    attestation_dict,
                    resolved_settings.geo_oracle_private_key,
                    resolved_settings.chain_id,
                    resolved_settings.attestation_gate_address,
                )
            except Exception:
                raise HTTPException(
                    status_code=500,
                    detail="Gagal menandatangani Geo attestation; periksa konfigurasi signer.",
                ) from None
            signed = True
            digest = signed_payload["digest"]
            signature = signed_payload["signature"]
            signer = signed_payload["signer"]
        else:
            skipped_reason = _signing_skipped_reason(resolved_settings, nlp_signer=False)

        return GeoOracleResponse(
            signed=signed,
            attestation=GeoAttestationOut.model_validate(attestation_dict),
            digest=digest,
            signature=signature,
            signer=signer,
            scenario=request.scenario,
            signingSkippedReason=skipped_reason,
        )

    return app


app = create_app()


if __name__ == "__main__":
    import uvicorn

    runtime_settings = load_settings()
    uvicorn.run(app, host="127.0.0.1", port=runtime_settings.port)
