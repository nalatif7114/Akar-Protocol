// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import { IAttestationGate } from "./IAttestationGate.sol";

/// @title IImpactRegistry1155
/// @notice ERC-1155 impact certificate registry with satellite-based anomaly freezing and retirement.
interface IImpactRegistry1155 {
    /// @notice Lifecycle status of an impact certificate.
    enum CertificateStatus {
        None,
        Active,
        Frozen,
        Retired
    }

    /// @notice Per-token impact certificate metadata and latest observation state.
    struct ImpactRecord {
        uint256 programId;
        uint256 vintageYear;
        bytes32 parcelRoot;
        uint256 initialAmount;
        uint256 retiredAmount;
        uint16 initialNdviBps;
        uint16 latestNdviBps;
        uint16 latestHotspotCount;
        uint64 lastObservedAt;
        CertificateStatus status;
    }

    /// @notice Thrown when a required address is the zero address.
    error ZeroAddress();

    /// @notice Thrown when a mint or retire amount is zero.
    error ZeroAmount();

    /// @notice Thrown when the vintage year is zero.
    error InvalidVintageYear();

    /// @notice Thrown when threshold configuration is out of bounds or inconsistent.
    error InvalidThresholdConfig();

    /// @notice Thrown when minting before the program's final milestone has been paid.
    error FinalMilestoneNotPaid();

    /// @notice Thrown when the parcel root was already claimed by another certificate.
    error ParcelAlreadyClaimed();

    /// @notice Thrown when the token id already has an impact record.
    error CertificateAlreadyMinted();

    /// @notice Thrown when the referenced certificate does not exist.
    error CertificateNotFound();

    /// @notice Thrown when the certificate is not in the required status.
    error CertificateNotActive();

    /// @notice Thrown when the certificate is frozen and cannot be transferred or retired.
    error CertificateFrozen();

    /// @notice Thrown when the geo attestation does not match the expected program or parcel.
    error AttestationMismatch();

    /// @notice Thrown when the observation timestamp is not strictly newer than the last recorded one.
    error NonMonotonicObservation();

    /// @notice Thrown when the observation NDVI is below the configured minimum.
    error BelowMinNdvi();

    /// @notice Thrown when the observation hotspot count exceeds the configured maximum.
    error HotspotLimitExceeded();

    /// @notice Thrown when an anomaly report contains healthy satellite data.
    error NoAnomalyDetected();

    /// @notice Emitted when an impact certificate is minted.
    event ImpactCertificateMinted(
        uint256 indexed tokenId,
        uint256 indexed programId,
        address indexed sponsor,
        uint256 vintageYear,
        bytes32 parcelRoot,
        uint256 amount,
        uint16 ndviBps,
        uint16 hotspotCount,
        uint64 observedAt
    );

    /// @notice Emitted when an impact certificate is frozen due to an anomaly.
    event ImpactCertificateFrozen(
        uint256 indexed tokenId,
        uint256 indexed programId,
        uint16 ndviBps,
        uint16 hotspotCount,
        uint64 observedAt
    );

    /// @notice Emitted when a certificate holder permanently retires impact tokens.
    event ImpactCertificateRetired(
        uint256 indexed tokenId, address indexed account, uint256 amount, CertificateStatus status
    );

    /// @notice Emitted when the registry thresholds are updated.
    event ThresholdsUpdated(uint16 minNdviBps, uint16 freezeNdviThreshold, uint16 maxHotspots);

    /// @notice Mints an impact certificate for a program and vintage year after final milestone payout.
    function mintImpactCertificate(
        uint256 programId,
        uint256 vintageYear,
        uint256 amount,
        IAttestationGate.GeoAttestation calldata att,
        bytes calldata sig
    ) external returns (uint256 tokenId);

    /// @notice Permissionlessly freezes an active certificate when a newer observation reports an anomaly.
    function reportAnomalyAndFreeze(
        uint256 tokenId,
        IAttestationGate.GeoAttestation calldata att,
        bytes calldata sig
    ) external;

    /// @notice Permanently burns `amount` of an active certificate from the caller's balance.
    function retire(uint256 tokenId, uint256 amount) external;

    /// @notice Updates satellite thresholds. Restricted to `DEFAULT_ADMIN_ROLE`.
    function setThresholds(uint16 minNdviBps_, uint16 freezeNdviThreshold_, uint16 maxHotspots_) external;

    /// @notice Pauses minting and retirement. Restricted to `PAUSER_ROLE`.
    function pause() external;

    /// @notice Unpauses the registry. Restricted to `PAUSER_ROLE`.
    function unpause() external;

    /// @notice Computes the deterministic token id for a program and vintage year.
    function computeTokenId(uint256 programId, uint256 vintageYear) external pure returns (uint256);

    /// @notice Returns the full record of an existing certificate.
    function getRecord(uint256 tokenId) external view returns (ImpactRecord memory);

    /// @notice Returns the current status of a certificate.
    function getStatus(uint256 tokenId) external view returns (CertificateStatus);

    /// @notice Returns true when `parcelRoot` has been claimed by any certificate.
    function isParcelClaimed(bytes32 parcelRoot) external view returns (bool);

    /// @notice Returns true when `parcelRoot` is registered in `claimedParcelRoot`.
    function claimedParcelRoot(bytes32 parcelRoot) external view returns (bool);

    /// @notice Returns the latest accepted observation timestamp for a program.
    function lastObservedAt(uint256 programId) external view returns (uint64);

    /// @notice Minimum accepted NDVI in basis points.
    function minNdviBps() external view returns (uint16);

    /// @notice NDVI threshold (in basis points) below which a certificate can be frozen.
    function freezeNdviThreshold() external view returns (uint16);

    /// @notice Maximum accepted hotspot count.
    function maxHotspots() external view returns (uint16);

    /// @notice Role allowed to mint impact certificates.
    function ISSUER_ROLE() external view returns (bytes32);

    /// @notice Role allowed to pause and unpause the registry.
    function PAUSER_ROLE() external view returns (bytes32);
}
