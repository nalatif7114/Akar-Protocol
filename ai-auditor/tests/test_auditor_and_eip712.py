"""Unit and API tests for LPJ heuristic auditing, EIP-712 signing, and FastAPI endpoints."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from eth_account import Account
from eth_account.messages import encode_typed_data
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.auditor import HeuristicAuditor, build_auditor, risk_tier_for_score
from app.config import ConfigError, Settings, load_settings
from app.eip712 import (
    build_geo_attestation,
    build_geo_full_message,
    build_lpj_attestation,
    build_lpj_full_message,
    canonical_json,
    canonical_json_hash,
    digest_geo_attestation,
    digest_lpj_attestation,
    recover_geo_signer,
    recover_lpj_signer,
    sign_geo_attestation,
    sign_lpj_attestation,
)
from app.geo import compute_parcel_root, list_scenarios
from app.main import GeoOracleRequest, LpjAttestationOut, create_app

FIXTURES_DIR = Path(__file__).resolve().parent.parent / "fixtures"
FIXTURE_NAMES = ("lpj_low_risk.json", "lpj_medium_risk.json", "lpj_high_risk.json")
FIXED_NOW = 1_800_000_000
CHAIN_ID = 31337


def load_fixture(name: str) -> dict[str, Any]:
    with (FIXTURES_DIR / name).open("r", encoding="utf-8") as handle:
        return json.load(handle)


def key_hex(account: Any) -> str:
    return "0x" + account.key.hex()


@pytest.fixture(scope="module")
def signer_accounts() -> dict[str, Any]:
    # Ephemeral keys generated at runtime; never hardcoded.
    nlp_account = Account.create()
    geo_account = Account.create()
    gate_account = Account.create()
    return {"nlp": nlp_account, "geo": geo_account, "gate": gate_account}


@pytest.fixture(scope="module")
def configured_settings(signer_accounts: dict[str, Any]) -> Settings:
    return Settings(
        port=8001,
        chain_id=CHAIN_ID,
        attestation_gate_address=signer_accounts["gate"].address,
        nlp_auditor_private_key=key_hex(signer_accounts["nlp"]),
        geo_oracle_private_key=key_hex(signer_accounts["geo"]),
        audit_engine_mode="heuristic",
        indobert_model_path="",
        cors_origins=["http://localhost:5175", "http://127.0.0.1:5175"],
    )


@pytest.fixture(scope="module")
def client(configured_settings: Settings) -> TestClient:
    app = create_app(configured_settings, now_fn=lambda: FIXED_NOW)
    return TestClient(app)


# ---------------------------------------------------------------------------
# Auditor heuristic & fixtures
# ---------------------------------------------------------------------------


def test_fixture_risk_tiers_and_findings() -> None:
    expected = {
        "lpj_low_risk.json": "low",
        "lpj_medium_risk.json": "medium",
        "lpj_high_risk.json": "high",
    }
    auditor = HeuristicAuditor()

    for filename in FIXTURE_NAMES:
        fixture = load_fixture(filename)
        request = fixture["request"]
        result = auditor.audit(request["rabItems"], request["expenses"], request.get("notes"))

        assert fixture["expectedRiskTier"] == expected[filename]
        assert result.risk_tier == expected[filename]
        assert 0 <= result.risk_score <= 100
        assert result.risk_tier == risk_tier_for_score(result.risk_score)

        if expected[filename] == "low":
            assert result.risk_score <= 30
            assert result.findings == []
        elif expected[filename] == "medium":
            assert 31 <= result.risk_score <= 70
            assert any("melebihi pagu RAB" in finding for finding in result.findings)
            assert any("menduplikasi" in finding for finding in result.findings)
        else:
            assert result.risk_score > 70
            joined = " ".join(result.findings)
            assert "di luar kategori RAB" in joined
            assert "hiburan" in joined
            assert "tunai tanpa nota" in joined
            assert "pinjaman pribadi" in joined
            assert "konsumsi mewah" in joined


def test_risk_tier_boundaries() -> None:
    assert risk_tier_for_score(0) == "low"
    assert risk_tier_for_score(30) == "low"
    assert risk_tier_for_score(31) == "medium"
    assert risk_tier_for_score(70) == "medium"
    assert risk_tier_for_score(71) == "high"
    assert risk_tier_for_score(100) == "high"


def test_indobert_placeholder_error_is_informative() -> None:
    with pytest.raises(Exception) as exc_info:
        build_auditor("indobert", "")
    assert "INDOBERT_MODEL_PATH" in str(exc_info.value)
    assert "heuristic" in str(exc_info.value)


# ---------------------------------------------------------------------------
# Canonical JSON hashing
# ---------------------------------------------------------------------------


def test_canonical_json_hash_is_deterministic_across_key_order() -> None:
    doc_a = {
        "programId": 1,
        "milestoneId": 0,
        "rabItems": [{"category": "pembibitan", "maxAmount": 100, "description": "bibit"}],
        "expenses": [{"amount": 50, "description": "bibit", "category": "pembibitan"}],
        "notes": "aman",
    }
    doc_b = {
        "notes": "aman",
        "expenses": [{"category": "pembibitan", "description": "bibit", "amount": 50}],
        "rabItems": [{"description": "bibit", "maxAmount": 100, "category": "pembibitan"}],
        "milestoneId": 0,
        "programId": 1,
    }

    assert canonical_json(doc_a) == canonical_json(doc_b)
    hash_a = canonical_json_hash(doc_a)
    hash_b = canonical_json_hash(doc_b)
    assert hash_a == hash_b
    assert hash_a.startswith("0x") and len(hash_a) == 66

    changed = dict(doc_a)
    changed["notes"] = "berubah"
    assert canonical_json_hash(changed) != hash_a


# ---------------------------------------------------------------------------
# EIP-712 signing/recovery
# ---------------------------------------------------------------------------


def test_lpj_attestation_sign_and_recover(signer_accounts: dict[str, Any]) -> None:
    nlp = signer_accounts["nlp"]
    gate = signer_accounts["gate"].address
    attestation = build_lpj_attestation(
        program_id=7,
        milestone_id=2,
        report_hash=canonical_json_hash({"item": "bibit", "amount": 1000}),
        risk_score=42,
        nonce=3,
        deadline=FIXED_NOW + 3600,
    )

    signed = sign_lpj_attestation(attestation, key_hex(nlp), CHAIN_ID, gate)

    assert signed["attestation"] == attestation
    assert signed["signer"] == nlp.address
    assert signed["signature"].startswith("0x")
    assert len(signed["signature"]) == 132
    assert len(bytes.fromhex(signed["signature"][2:])) == 65
    assert signed["digest"] == digest_lpj_attestation(attestation, CHAIN_ID, gate)
    assert recover_lpj_signer(attestation, signed["signature"], CHAIN_ID, gate) == nlp.address

    full_message = build_lpj_full_message(attestation, CHAIN_ID, gate)
    assert (
        Account.recover_message(
            encode_typed_data(full_message=full_message), signature=signed["signature"]
        )
        == nlp.address
    )

    tampered = dict(attestation)
    tampered["riskScore"] = attestation["riskScore"] + 1
    tampered_signer = Account.recover_message(
        encode_typed_data(full_message=build_lpj_full_message(tampered, CHAIN_ID, gate)),
        signature=signed["signature"],
    )
    assert tampered_signer != nlp.address
    assert tampered_signer == recover_lpj_signer(tampered, signed["signature"], CHAIN_ID, gate)


def test_geo_attestation_sign_and_recover(signer_accounts: dict[str, Any]) -> None:
    geo = signer_accounts["geo"]
    gate = signer_accounts["gate"].address
    parcel_root = compute_parcel_root("petak-001")
    attestation = build_geo_attestation(
        program_id=9,
        parcel_root=parcel_root,
        ndvi_bps=7_800,
        hotspot_count=0,
        observed_at=FIXED_NOW - 60,
        nonce=12,
        deadline=FIXED_NOW + 3600,
    )

    signed = sign_geo_attestation(attestation, key_hex(geo), CHAIN_ID, gate)

    assert signed["attestation"] == attestation
    assert signed["signer"] == geo.address
    assert len(signed["signature"]) == 132
    assert len(bytes.fromhex(signed["signature"][2:])) == 65
    assert signed["digest"] == digest_geo_attestation(attestation, CHAIN_ID, gate)
    assert recover_geo_signer(attestation, signed["signature"], CHAIN_ID, gate) == geo.address

    full_message = build_geo_full_message(attestation, CHAIN_ID, gate)
    assert (
        Account.recover_message(
            encode_typed_data(full_message=full_message), signature=signed["signature"]
        )
        == geo.address
    )

    tampered = dict(attestation)
    tampered["ndviBps"] = attestation["ndviBps"] - 1
    tampered_signer = Account.recover_message(
        encode_typed_data(full_message=build_geo_full_message(tampered, CHAIN_ID, gate)),
        signature=signed["signature"],
    )
    assert tampered_signer != geo.address


def test_parcel_root_and_geo_scenarios() -> None:
    root_a = compute_parcel_root("petak-001")
    root_b = compute_parcel_root("petak-001")
    root_c = compute_parcel_root("petak-002")

    assert root_a == root_b
    assert root_a != root_c
    assert root_a.startswith("0x") and len(root_a) == 66
    assert list_scenarios() == ["healthy", "degraded", "fire_hotspot"]
    with pytest.raises(ValueError):
        compute_parcel_root("   ")


# ---------------------------------------------------------------------------
# Config / validation safety
# ---------------------------------------------------------------------------


def test_config_validation_never_leaks_private_key() -> None:
    secret_like = "0xTHIS_IS_NOT_A_VALID_SECRET_KEY_VALUE"
    with pytest.raises(ConfigError) as exc_info:
        load_settings({"NLP_AUDITOR_PRIVATE_KEY": secret_like})
    assert secret_like not in str(exc_info.value)
    assert "NLP_AUDITOR_PRIVATE_KEY" not in str(exc_info.value)


def test_pydantic_bounds_are_strict() -> None:
    with pytest.raises(ValidationError):
        LpjAttestationOut(
            programId=1,
            milestoneId=0,
            reportHash="0x" + "11" * 32,
            riskScore=101,
            nonce=0,
            deadline=1,
        )
    with pytest.raises(ValidationError):
        GeoOracleRequest(programId=1, parcelId="x", scenario="healthy", ndviBps=10_001, nonce=0)
    with pytest.raises(ValidationError):
        GeoOracleRequest(programId=0, parcelId="x", scenario="healthy", nonce=0)


# ---------------------------------------------------------------------------
# FastAPI endpoints
# ---------------------------------------------------------------------------


def test_health_endpoint_reports_configuration_without_keys(
    client: TestClient, signer_accounts: dict[str, Any]
) -> None:
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["chainId"] == CHAIN_ID
    assert body["auditEngineMode"] == "heuristic"
    assert body["gateConfigured"] is True
    assert body["gateAddress"] == signer_accounts["gate"].address
    assert body["nlpAuditorSignerConfigured"] is True
    assert body["geoOracleSignerConfigured"] is True

    raw = response.text
    assert signer_accounts["nlp"].key.hex() not in raw
    assert key_hex(signer_accounts["nlp"]) not in raw
    assert signer_accounts["geo"].key.hex() not in raw
    assert key_hex(signer_accounts["geo"]) not in raw


def test_fixtures_endpoint_returns_three_ready_samples(client: TestClient) -> None:
    response = client.get("/fixtures/lpj")
    assert response.status_code == 200
    fixtures = response.json()
    assert len(fixtures) == 3
    assert [item["expectedRiskTier"] for item in fixtures] == ["low", "medium", "high"]
    for item in fixtures:
        request = item["request"]
        assert request["programId"] == 1
        assert request["rabItems"] and request["expenses"]


def test_audit_lpj_endpoint_all_fixtures_and_signing(
    client: TestClient, signer_accounts: dict[str, Any]
) -> None:
    nlp = signer_accounts["nlp"]
    for filename in FIXTURE_NAMES:
        fixture = load_fixture(filename)
        response = client.post("/audit/lpj", json=fixture["request"])
        assert response.status_code == 200, response.text
        body = response.json()

        assert body["riskTier"] == fixture["expectedRiskTier"]
        assert body["signed"] is True
        assert body["signer"] == nlp.address
        assert body["signature"].startswith("0x")
        assert len(body["signature"]) == 132
        assert body["digest"].startswith("0x") and len(body["digest"]) == 66
        assert body["reportHash"].startswith("0x") and len(body["reportHash"]) == 66
        assert body["attestation"]["reportHash"] == body["reportHash"]
        assert body["attestation"]["riskScore"] == body["riskScore"]

        full_message = build_lpj_full_message(
            body["attestation"], CHAIN_ID, signer_accounts["gate"].address
        )
        recovered = Account.recover_message(
            encode_typed_data(full_message=full_message), signature=body["signature"]
        )
        assert recovered == nlp.address

        raw = response.text
        assert nlp.key.hex() not in raw
        assert key_hex(nlp) not in raw
        assert signer_accounts["geo"].key.hex() not in raw


def test_audit_lpj_unsigned_mode_skips_signature(
    client: TestClient, signer_accounts: dict[str, Any]
) -> None:
    fixture = load_fixture("lpj_low_risk.json")
    payload = dict(fixture["request"])
    payload["sign"] = False
    response = client.post("/audit/lpj", json=payload)
    assert response.status_code == 200
    body = response.json()
    assert body["signed"] is False
    assert body["signature"] is None
    assert body["signer"] is None
    assert body["digest"] is not None
    assert "sign=false" in body["signingSkippedReason"]
    assert signer_accounts["nlp"].key.hex() not in response.text


def test_audit_lpj_validation_errors(client: TestClient, signer_accounts: dict[str, Any]) -> None:
    fixture = load_fixture("lpj_low_risk.json")
    base = fixture["request"]

    bad_program = dict(base)
    bad_program["programId"] = 0
    resp_program = client.post("/audit/lpj", json=bad_program)
    assert resp_program.status_code == 422

    bad_milestone = dict(base)
    bad_milestone["milestoneId"] = -1
    resp_milestone = client.post("/audit/lpj", json=bad_milestone)
    assert resp_milestone.status_code == 422

    bad_amount = dict(base)
    bad_amount["expenses"] = [dict(base["expenses"][0])]
    bad_amount["expenses"][0]["amount"] = 0
    resp_amount = client.post("/audit/lpj", json=bad_amount)
    assert resp_amount.status_code == 422

    for response in (resp_program, resp_milestone, resp_amount):
        assert signer_accounts["nlp"].key.hex() not in response.text
        assert key_hex(signer_accounts["nlp"]) not in response.text


def test_oracle_geo_endpoint_signing_and_recovery(
    client: TestClient, signer_accounts: dict[str, Any]
) -> None:
    geo = signer_accounts["geo"]
    response = client.post(
        "/oracle/geo",
        json={
            "programId": 1,
            "parcelId": "petak-001",
            "scenario": "healthy",
            "nonce": 4,
            "deadlineSeconds": 1800,
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()

    assert body["signed"] is True
    assert body["signer"] == geo.address
    assert body["scenario"] == "healthy"
    assert body["attestation"]["parcelRoot"] == compute_parcel_root("petak-001")
    assert body["attestation"]["ndviBps"] == 7_800
    assert body["attestation"]["hotspotCount"] == 0
    assert body["attestation"]["observedAt"] == FIXED_NOW
    assert body["attestation"]["deadline"] == FIXED_NOW + 1800
    assert body["digest"] == digest_geo_attestation(
        body["attestation"], CHAIN_ID, signer_accounts["gate"].address
    )
    assert len(body["signature"]) == 132

    full_message = build_geo_full_message(
        body["attestation"], CHAIN_ID, signer_accounts["gate"].address
    )
    recovered = Account.recover_message(
        encode_typed_data(full_message=full_message), signature=body["signature"]
    )
    assert recovered == geo.address

    raw = response.text
    assert geo.key.hex() not in raw
    assert key_hex(geo) not in raw
    assert signer_accounts["nlp"].key.hex() not in raw


def test_oracle_geo_manual_input_and_validation_errors(
    client: TestClient, signer_accounts: dict[str, Any]
) -> None:
    parcel_root = "0x" + "ab" * 32
    manual = client.post(
        "/oracle/geo",
        json={
            "programId": 2,
            "parcelRoot": parcel_root,
            "ndviBps": 4_300,
            "hotspotCount": 2,
            "observedAt": FIXED_NOW - 30,
            "nonce": 1,
            "sign": False,
        },
    )
    assert manual.status_code == 200
    body = manual.json()
    assert body["signed"] is False
    assert body["signature"] is None
    assert body["attestation"]["parcelRoot"] == parcel_root
    assert body["attestation"]["ndviBps"] == 4_300
    assert body["attestation"]["hotspotCount"] == 2
    assert body["attestation"]["observedAt"] == FIXED_NOW - 30

    invalid_ndvi = client.post(
        "/oracle/geo",
        json={
            "programId": 2,
            "parcelId": "petak-001",
            "ndviBps": 10_001,
            "hotspotCount": 0,
            "nonce": 1,
        },
    )
    assert invalid_ndvi.status_code == 422

    invalid_program = client.post(
        "/oracle/geo",
        json={"programId": 0, "parcelId": "petak-001", "scenario": "healthy", "nonce": 1},
    )
    assert invalid_program.status_code == 422

    future_observation = client.post(
        "/oracle/geo",
        json={
            "programId": 2,
            "parcelId": "petak-001",
            "ndviBps": 4_300,
            "hotspotCount": 2,
            "observedAt": FIXED_NOW + 1,
            "nonce": 1,
        },
    )
    assert future_observation.status_code == 422

    both_sources = client.post(
        "/oracle/geo",
        json={
            "programId": 2,
            "parcelId": "petak-001",
            "scenario": "healthy",
            "ndviBps": 4_300,
            "nonce": 1,
        },
    )
    assert both_sources.status_code == 422

    for response in (invalid_ndvi, invalid_program, future_observation, both_sources):
        assert signer_accounts["geo"].key.hex() not in response.text
        assert key_hex(signer_accounts["geo"]) not in response.text


def test_unsigned_when_env_missing_never_leaks_keys() -> None:
    settings = Settings(
        port=8001,
        chain_id=CHAIN_ID,
        attestation_gate_address="",
        nlp_auditor_private_key="",
        geo_oracle_private_key="",
        audit_engine_mode="heuristic",
    )
    unsigned_client = TestClient(create_app(settings, now_fn=lambda: FIXED_NOW))
    fixture = load_fixture("lpj_low_risk.json")

    audit_resp = unsigned_client.post("/audit/lpj", json=fixture["request"])
    assert audit_resp.status_code == 200
    audit_body = audit_resp.json()
    assert audit_body["signed"] is False
    assert audit_body["signature"] is None
    assert audit_body["digest"] is None
    assert "ATTESTATION_GATE_ADDRESS" in audit_body["signingSkippedReason"]

    geo_resp = unsigned_client.post(
        "/oracle/geo",
        json={"programId": 1, "parcelId": "petak-001", "scenario": "healthy", "nonce": 0},
    )
    assert geo_resp.status_code == 200
    geo_body = geo_resp.json()
    assert geo_body["signed"] is False
    assert geo_body["signature"] is None
    assert geo_body["digest"] is None

    health = unsigned_client.get("/health").json()
    assert health["status"] == "ok"
    assert health["gateConfigured"] is False
    assert health["nlpAuditorSignerConfigured"] is False
    assert health["geoOracleSignerConfigured"] is False
