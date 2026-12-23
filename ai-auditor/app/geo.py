"""MVP satellite feed simulator and parcel identity helpers."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from eth_utils import keccak

SCENARIOS: dict[str, dict[str, int]] = {
    "healthy": {"ndviBps": 7_800, "hotspotCount": 0},
    "degraded": {"ndviBps": 4_300, "hotspotCount": 2},
    "fire_hotspot": {"ndviBps": 2_500, "hotspotCount": 4},
}


def compute_parcel_root(parcel_id: str) -> str:
    """Return a deterministic 0x-prefixed bytes32 keccak256 commitment for a parcel id."""

    if not isinstance(parcel_id, str) or not parcel_id.strip():
        raise ValueError("parcel_id must be a non-empty string")
    return "0x" + keccak(text=parcel_id.strip()).hex()


def list_scenarios() -> list[str]:
    return list(SCENARIOS.keys())


def resolve_geo_scenario(
    scenario: str | None,
    *,
    ndvi_bps: int | None,
    hotspot_count: int | None,
    observed_at: int | None,
    now: int,
) -> dict[str, int]:
    """Resolve either a named scenario or manual geo readings into an observation payload."""

    if scenario is not None:
        if scenario not in SCENARIOS:
            raise ValueError(f"scenario must be one of: {', '.join(SCENARIOS)}")
        if ndvi_bps is not None or hotspot_count is not None:
            raise ValueError("use either scenario or manual ndviBps/hotspotCount, not both")
        preset: Mapping[str, Any] = SCENARIOS[scenario]
        resolved_ndvi = int(preset["ndviBps"])
        resolved_hotspots = int(preset["hotspotCount"])
    else:
        if ndvi_bps is None or hotspot_count is None:
            raise ValueError("ndviBps and hotspotCount are required when scenario is omitted")
        resolved_ndvi = ndvi_bps
        resolved_hotspots = hotspot_count

    resolved_observed_at = now if observed_at is None else observed_at
    if resolved_observed_at > now:
        raise ValueError("observedAt must not be in the future")
    if resolved_observed_at < 0:
        raise ValueError("observedAt must be non-negative")

    return {
        "ndviBps": resolved_ndvi,
        "hotspotCount": resolved_hotspots,
        "observedAt": resolved_observed_at,
    }
