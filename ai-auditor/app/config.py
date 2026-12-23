"""Environment-backed application configuration.

All secrets are read from environment variables (optionally via `.env`). No private key
is ever hardcoded, logged, or returned by API models.
"""

from __future__ import annotations

import os
import re
from collections.abc import Mapping
from pathlib import Path
from typing import Literal

from dotenv import load_dotenv
from eth_utils import is_address, to_checksum_address
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

ENV_FILE = Path(__file__).resolve().parent.parent / ".env"
DEFAULT_CORS_ORIGINS = ["http://localhost:5175", "http://127.0.0.1:5175"]
_HEX_PRIVATE_KEY_RE = re.compile(r"^0x[0-9a-fA-F]{64}$")

AuditEngineMode = Literal["heuristic", "indobert"]


class ConfigError(ValueError):
    """Raised when environment configuration is invalid (never includes secret values)."""


class Settings(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    port: int = Field(default=8001, ge=1, le=65535)
    chain_id: int = Field(default=31337, ge=1)
    attestation_gate_address: str = ""
    nlp_auditor_private_key: str = Field(default="", repr=False)
    geo_oracle_private_key: str = Field(default="", repr=False)
    audit_engine_mode: AuditEngineMode = "heuristic"
    indobert_model_path: str = ""
    cors_origins: list[str] = Field(default_factory=lambda: list(DEFAULT_CORS_ORIGINS))

    @field_validator("attestation_gate_address")
    @classmethod
    def _validate_gate_address(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            return ""
        if not is_address(cleaned):
            raise ValueError("ATTESTATION_GATE_ADDRESS must be a valid 20-byte hex address")
        return to_checksum_address(cleaned)

    @field_validator("nlp_auditor_private_key", "geo_oracle_private_key")
    @classmethod
    def _validate_private_key(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            return ""
        if not _HEX_PRIVATE_KEY_RE.fullmatch(cleaned):
            raise ValueError("private key env must be a 32-byte 0x-prefixed hex string")
        return cleaned

    @field_validator("audit_engine_mode", mode="before")
    @classmethod
    def _normalize_engine_mode(cls, value: object) -> str:
        if value is None or str(value).strip() == "":
            return "heuristic"
        return str(value).strip().lower()

    @field_validator("indobert_model_path")
    @classmethod
    def _clean_model_path(cls, value: str) -> str:
        return value.strip()

    @property
    def gate_configured(self) -> bool:
        return bool(self.attestation_gate_address)

    @property
    def nlp_signer_configured(self) -> bool:
        return bool(self.nlp_auditor_private_key)

    @property
    def geo_signer_configured(self) -> bool:
        return bool(self.geo_oracle_private_key)

    def audit_signing_ready(self) -> bool:
        return self.gate_configured and self.nlp_signer_configured

    def geo_signing_ready(self) -> bool:
        return self.gate_configured and self.geo_signer_configured


def _parse_cors_origins(raw: str) -> list[str]:
    origins = [item.strip() for item in raw.split(",") if item.strip()]
    return origins or list(DEFAULT_CORS_ORIGINS)


def _read_int(env: Mapping[str, str], name: str, default: int, *, minimum: int, maximum: int) -> int:
    raw = env.get(name, "").strip()
    if not raw:
        return default
    try:
        value = int(raw)
    except ValueError as exc:
        raise ConfigError(f"{name} must be an integer") from exc
    if value < minimum or value > maximum:
        raise ConfigError(f"{name} must be between {minimum} and {maximum}")
    return value


def load_settings(env: Mapping[str, str] | None = None) -> Settings:
    """Load and validate settings from a mapping or process environment.

    When `env` is omitted, `.env` in `ai-auditor/` is loaded via python-dotenv without
    overriding already-exported environment variables.
    """

    if env is None:
        load_dotenv(ENV_FILE, override=False)
        source: Mapping[str, str] = os.environ
    else:
        source = env

    raw_mode = source.get("AUDIT_ENGINE_MODE", "heuristic").strip().lower() or "heuristic"
    if raw_mode not in {"heuristic", "indobert"}:
        raise ConfigError("AUDIT_ENGINE_MODE must be 'heuristic' or 'indobert'")

    raw_origins = source.get("CORS_ORIGINS", "")
    cors_origins = _parse_cors_origins(raw_origins) if raw_origins.strip() else list(DEFAULT_CORS_ORIGINS)

    try:
        return Settings(
            port=_read_int(source, "PORT", 8001, minimum=1, maximum=65535),
            chain_id=_read_int(source, "CHAIN_ID", 31337, minimum=1, maximum=2**256 - 1),
            attestation_gate_address=source.get("ATTESTATION_GATE_ADDRESS", ""),
            nlp_auditor_private_key=source.get("NLP_AUDITOR_PRIVATE_KEY", ""),
            geo_oracle_private_key=source.get("GEO_ORACLE_PRIVATE_KEY", ""),
            audit_engine_mode=raw_mode,  # type: ignore[arg-type]
            indobert_model_path=source.get("INDOBERT_MODEL_PATH", ""),
            cors_origins=cors_origins,
        )
    except ValidationError as exc:
        # Build a sanitized summary: Pydantic's default `str(exc)` includes input values.
        safe_parts = []
        for error in exc.errors():
            location = ".".join(str(part) for part in error.get("loc", ()))
            message = str(error.get("msg", "invalid value"))
            safe_parts.append(f"{location}: {message}")
        raise ConfigError("Invalid configuration: " + "; ".join(safe_parts)) from None
    except ValueError as exc:
        raise ConfigError(str(exc)) from None
