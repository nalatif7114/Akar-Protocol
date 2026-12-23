"""EIP-712 helpers compatible with Solidity `AttestationGate.sol`.

Domain: name="AkarProtocolGate", version="1", chainId, verifyingContract.
The struct type strings and field order match `AttestationGate` exactly.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from typing import Any

from eth_account import Account
from eth_account.messages import encode_typed_data
from eth_utils import is_address, keccak, to_checksum_address

DOMAIN_NAME = "AkarProtocolGate"
DOMAIN_VERSION = "1"
DOMAIN_TYPE = "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
DOMAIN_TYPEHASH = keccak(text=DOMAIN_TYPE)

LPJ_TYPE = (
    "LpjAttestation(uint256 programId,uint256 milestoneId,bytes32 reportHash,"
    "uint16 riskScore,uint256 nonce,uint256 deadline)"
)
GEO_TYPE = (
    "GeoAttestation(uint256 programId,bytes32 parcelRoot,uint16 ndviBps,"
    "uint16 hotspotCount,uint64 observedAt,uint256 nonce,uint256 deadline)"
)
LPJ_TYPEHASH = keccak(text=LPJ_TYPE)
GEO_TYPEHASH = keccak(text=GEO_TYPE)

EIP712_DOMAIN_FIELDS = [
    {"name": "name", "type": "string"},
    {"name": "version", "type": "string"},
    {"name": "chainId", "type": "uint256"},
    {"name": "verifyingContract", "type": "address"},
]
LPJ_ATTESTATION_FIELDS = [
    {"name": "programId", "type": "uint256"},
    {"name": "milestoneId", "type": "uint256"},
    {"name": "reportHash", "type": "bytes32"},
    {"name": "riskScore", "type": "uint16"},
    {"name": "nonce", "type": "uint256"},
    {"name": "deadline", "type": "uint256"},
]
GEO_ATTESTATION_FIELDS = [
    {"name": "programId", "type": "uint256"},
    {"name": "parcelRoot", "type": "bytes32"},
    {"name": "ndviBps", "type": "uint16"},
    {"name": "hotspotCount", "type": "uint16"},
    {"name": "observedAt", "type": "uint64"},
    {"name": "nonce", "type": "uint256"},
    {"name": "deadline", "type": "uint256"},
]

MAX_UINT16 = 2**16 - 1
MAX_UINT64 = 2**64 - 1
MAX_UINT256 = 2**256 - 1


def canonical_json(payload: Any) -> str:
    """Serialize JSON canonically (sorted keys, compact separators, UTF-8 text)."""

    return json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)


def canonical_json_hash(payload: Any) -> str:
    """Return keccak256 of the canonical JSON as a 0x-prefixed bytes32 hex string."""

    return "0x" + keccak(text=canonical_json(payload)).hex()


def build_domain(chain_id: int, verifying_contract: str) -> dict[str, Any]:
    if not isinstance(chain_id, int) or chain_id < 1 or chain_id > MAX_UINT256:
        raise ValueError("chain_id must be a positive uint256")
    if not isinstance(verifying_contract, str) or not is_address(verifying_contract):
        raise ValueError("verifying_contract must be a valid address")
    return {
        "name": DOMAIN_NAME,
        "version": DOMAIN_VERSION,
        "chainId": chain_id,
        "verifyingContract": to_checksum_address(verifying_contract),
    }


def build_lpj_attestation(
    *,
    program_id: int,
    milestone_id: int,
    report_hash: str,
    risk_score: int,
    nonce: int,
    deadline: int,
) -> dict[str, Any]:
    attestation = {
        "programId": program_id,
        "milestoneId": milestone_id,
        "reportHash": report_hash,
        "riskScore": risk_score,
        "nonce": nonce,
        "deadline": deadline,
    }
    _validate_lpj_attestation(attestation)
    return attestation


def build_geo_attestation(
    *,
    program_id: int,
    parcel_root: str,
    ndvi_bps: int,
    hotspot_count: int,
    observed_at: int,
    nonce: int,
    deadline: int,
) -> dict[str, Any]:
    attestation = {
        "programId": program_id,
        "parcelRoot": parcel_root,
        "ndviBps": ndvi_bps,
        "hotspotCount": hotspot_count,
        "observedAt": observed_at,
        "nonce": nonce,
        "deadline": deadline,
    }
    _validate_geo_attestation(attestation)
    return attestation


def build_lpj_full_message(
    attestation: Mapping[str, Any], chain_id: int, verifying_contract: str
) -> dict[str, Any]:
    _validate_lpj_attestation(attestation)
    return {
        "types": {
            "EIP712Domain": EIP712_DOMAIN_FIELDS,
            "LpjAttestation": LPJ_ATTESTATION_FIELDS,
        },
        "primaryType": "LpjAttestation",
        "domain": build_domain(chain_id, verifying_contract),
        "message": dict(attestation),
    }


def build_geo_full_message(
    attestation: Mapping[str, Any], chain_id: int, verifying_contract: str
) -> dict[str, Any]:
    _validate_geo_attestation(attestation)
    return {
        "types": {
            "EIP712Domain": EIP712_DOMAIN_FIELDS,
            "GeoAttestation": GEO_ATTESTATION_FIELDS,
        },
        "primaryType": "GeoAttestation",
        "domain": build_domain(chain_id, verifying_contract),
        "message": dict(attestation),
    }


def digest_lpj_attestation(attestation: Mapping[str, Any], chain_id: int, verifying_contract: str) -> str:
    _validate_lpj_attestation(attestation)
    domain_separator = _domain_separator(chain_id, verifying_contract)
    struct_hash = keccak(
        b"".join(
            [
                LPJ_TYPEHASH,
                _uint_word(attestation["programId"]),
                _uint_word(attestation["milestoneId"]),
                _bytes32_word(attestation["reportHash"]),
                _uint_word(attestation["riskScore"]),
                _uint_word(attestation["nonce"]),
                _uint_word(attestation["deadline"]),
            ]
        )
    )
    return "0x" + keccak(b"\x19\x01" + domain_separator + struct_hash).hex()


def digest_geo_attestation(attestation: Mapping[str, Any], chain_id: int, verifying_contract: str) -> str:
    _validate_geo_attestation(attestation)
    domain_separator = _domain_separator(chain_id, verifying_contract)
    struct_hash = keccak(
        b"".join(
            [
                GEO_TYPEHASH,
                _uint_word(attestation["programId"]),
                _bytes32_word(attestation["parcelRoot"]),
                _uint_word(attestation["ndviBps"]),
                _uint_word(attestation["hotspotCount"]),
                _uint_word(attestation["observedAt"]),
                _uint_word(attestation["nonce"]),
                _uint_word(attestation["deadline"]),
            ]
        )
    )
    return "0x" + keccak(b"\x19\x01" + domain_separator + struct_hash).hex()


def sign_lpj_attestation(
    attestation: Mapping[str, Any], private_key: str, chain_id: int, verifying_contract: str
) -> dict[str, Any]:
    full_message = build_lpj_full_message(attestation, chain_id, verifying_contract)
    return _sign_full_message(full_message, dict(attestation), private_key)


def sign_geo_attestation(
    attestation: Mapping[str, Any], private_key: str, chain_id: int, verifying_contract: str
) -> dict[str, Any]:
    full_message = build_geo_full_message(attestation, chain_id, verifying_contract)
    return _sign_full_message(full_message, dict(attestation), private_key)


def recover_lpj_signer(
    attestation: Mapping[str, Any], signature: str | bytes, chain_id: int, verifying_contract: str
) -> str:
    full_message = build_lpj_full_message(attestation, chain_id, verifying_contract)
    return _recover_full_message(full_message, signature)


def recover_geo_signer(
    attestation: Mapping[str, Any], signature: str | bytes, chain_id: int, verifying_contract: str
) -> str:
    full_message = build_geo_full_message(attestation, chain_id, verifying_contract)
    return _recover_full_message(full_message, signature)


def _sign_full_message(
    full_message: dict[str, Any], attestation: dict[str, Any], private_key: str
) -> dict[str, Any]:
    signed = Account.sign_typed_data(private_key, full_message=full_message)
    signature_bytes = bytes(signed.signature)
    if len(signature_bytes) != 65:
        raise ValueError("signature must be 65 bytes")
    signature = "0x" + signature_bytes.hex()
    signable = encode_typed_data(full_message=full_message)
    signer = Account.recover_message(signable, signature=signature)
    digest = "0x" + bytes(signed.message_hash).hex()
    return {
        "attestation": attestation,
        "digest": digest,
        "signature": signature,
        "signer": signer,
    }


def _recover_full_message(full_message: dict[str, Any], signature: str | bytes) -> str:
    signable = encode_typed_data(full_message=full_message)
    return Account.recover_message(signable, signature=signature)


def _domain_separator(chain_id: int, verifying_contract: str) -> bytes:
    domain = build_domain(chain_id, verifying_contract)
    return keccak(
        b"".join(
            [
                DOMAIN_TYPEHASH,
                keccak(text=domain["name"]),
                keccak(text=domain["version"]),
                _uint_word(domain["chainId"]),
                _address_word(domain["verifyingContract"]),
            ]
        )
    )


def _uint_word(value: int) -> bytes:
    if not isinstance(value, int) or isinstance(value, bool) or value < 0 or value > MAX_UINT256:
        raise ValueError("uint value out of range")
    return value.to_bytes(32, "big")


def _bytes32_word(value: str) -> bytes:
    if not isinstance(value, str) or len(value) != 66 or not value.startswith("0x"):
        raise ValueError("bytes32 hex value must be 0x-prefixed and 32 bytes")
    try:
        return bytes.fromhex(value[2:])
    except ValueError as exc:
        raise ValueError("bytes32 hex value contains non-hex characters") from exc


def _address_word(value: str) -> bytes:
    if not is_address(value):
        raise ValueError("invalid address")
    return bytes.fromhex(to_checksum_address(value)[2:]).rjust(32, b"\x00")


def _validate_lpj_attestation(attestation: Mapping[str, Any]) -> None:
    _require_keys(
        attestation,
        ("programId", "milestoneId", "reportHash", "riskScore", "nonce", "deadline"),
    )
    _require_uint(attestation["programId"], "programId")
    _require_uint(attestation["milestoneId"], "milestoneId")
    _bytes32_word(attestation["reportHash"])
    risk_score = _require_uint(attestation["riskScore"], "riskScore")
    if risk_score > 100:
        raise ValueError("riskScore must be between 0 and 100")
    _require_uint(attestation["nonce"], "nonce")
    _require_uint(attestation["deadline"], "deadline")


def _validate_geo_attestation(attestation: Mapping[str, Any]) -> None:
    _require_keys(
        attestation,
        ("programId", "parcelRoot", "ndviBps", "hotspotCount", "observedAt", "nonce", "deadline"),
    )
    _require_uint(attestation["programId"], "programId")
    _bytes32_word(attestation["parcelRoot"])
    ndvi = _require_uint(attestation["ndviBps"], "ndviBps")
    if ndvi > 10_000:
        raise ValueError("ndviBps must be between 0 and 10000")
    hotspot = _require_uint(attestation["hotspotCount"], "hotspotCount")
    if hotspot > MAX_UINT16:
        raise ValueError("hotspotCount exceeds uint16")
    observed_at = _require_uint(attestation["observedAt"], "observedAt")
    if observed_at > MAX_UINT64:
        raise ValueError("observedAt exceeds uint64")
    _require_uint(attestation["nonce"], "nonce")
    _require_uint(attestation["deadline"], "deadline")


def _require_keys(attestation: Mapping[str, Any], keys: tuple[str, ...]) -> None:
    missing = [key for key in keys if key not in attestation]
    if missing:
        raise ValueError(f"attestation missing fields: {', '.join(missing)}")


def _require_uint(value: Any, name: str) -> int:
    if not isinstance(value, int) or isinstance(value, bool) or value < 0 or value > MAX_UINT256:
        raise ValueError(f"{name} must be an unsigned integer")
    return value
