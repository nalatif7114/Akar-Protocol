// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title IAttestationGate
/// @notice EIP-712 attestation verifier for Akar Protocol LPJ (NLP audit) and Geo (satellite) reports.
interface IAttestationGate {
    /// @notice LPJ (Laporan Pertanggungjawaban) attestation signed by an NLP auditor.
    struct LpjAttestation {
        uint256 programId;
        uint256 milestoneId;
        bytes32 reportHash;
        uint16 riskScore;
        uint256 nonce;
        uint256 deadline;
    }

    /// @notice Geo/satellite attestation signed by the geo oracle.
    struct GeoAttestation {
        uint256 programId;
        bytes32 parcelRoot;
        uint16 ndviBps;
        uint16 hotspotCount;
        uint64 observedAt;
        uint256 nonce;
        uint256 deadline;
    }

    /// @notice Thrown when the attestation deadline has passed.
    error AttestationExpired();

    /// @notice Thrown when the LPJ risk score is above 100.
    error InvalidRiskScore();

    /// @notice Thrown when NDVI bps is above 10_000.
    error InvalidNdviBps();

    /// @notice Thrown when an attestation nonce was already consumed for the program.
    error NonceAlreadyUsed();

    /// @notice Thrown when the recovered signer lacks the required attestation role.
    error InvalidSigner();

    /// @notice Thrown when the geo observation timestamp is in the future.
    error FutureObservation();

    /// @notice Thrown when the geo observation is older than `maxOracleAge`.
    error StaleOracleData();

    /// @notice Thrown when `maxOracleAge` is set to zero.
    error InvalidOracleAge();

    /// @notice Thrown when a required address is the zero address.
    error ZeroAddress();

    /// @notice Emitted when an LPJ attestation is consumed.
    event LpjAttestationConsumed(
        uint256 indexed programId,
        uint256 indexed milestoneId,
        bytes32 reportHash,
        uint16 riskScore,
        uint256 nonce,
        address indexed signer
    );

    /// @notice Emitted when a Geo attestation is consumed.
    event GeoAttestationConsumed(
        uint256 indexed programId,
        bytes32 parcelRoot,
        uint16 ndviBps,
        uint16 hotspotCount,
        uint64 observedAt,
        uint256 nonce,
        address indexed signer
    );

    /// @notice Emitted when `maxOracleAge` is updated.
    event MaxOracleAgeUpdated(uint256 oldMaxOracleAge, uint256 newMaxOracleAge);

    /// @notice Verifies and consumes an LPJ attestation. Restricted to `CONSUMER_ROLE`.
    /// @param att The LPJ attestation payload.
    /// @param signature 65-byte ECDSA signature over the EIP-712 digest.
    /// @return signer The recovered signer, which holds `NLP_AUDITOR_ROLE`.
    function consumeLpjAttestation(LpjAttestation calldata att, bytes calldata signature)
        external
        returns (address signer);

    /// @notice Verifies and consumes a Geo attestation. Restricted to `CONSUMER_ROLE`.
    /// @param att The Geo attestation payload.
    /// @param signature 65-byte ECDSA signature over the EIP-712 digest.
    /// @return signer The recovered signer, which holds `GEO_ORACLE_ROLE`.
    function consumeGeoAttestation(GeoAttestation calldata att, bytes calldata signature)
        external
        returns (address signer);

    /// @notice Returns the EIP-712 struct hash of an LPJ attestation.
    function hashLpjAttestation(LpjAttestation calldata att) external view returns (bytes32);

    /// @notice Returns the EIP-712 struct hash of a Geo attestation.
    function hashGeoAttestation(GeoAttestation calldata att) external view returns (bytes32);

    /// @notice Returns the EIP-712 digest (domain separator + struct hash) of an LPJ attestation.
    function digestLpjAttestation(LpjAttestation calldata att) external view returns (bytes32);

    /// @notice Returns the EIP-712 digest (domain separator + struct hash) of a Geo attestation.
    function digestGeoAttestation(GeoAttestation calldata att) external view returns (bytes32);

    /// @notice Returns the current EIP-712 domain separator.
    function domainSeparator() external view returns (bytes32);

    /// @notice Returns true when `nonce` was consumed for `programId` by an LPJ attestation.
    function isLpjNonceUsed(uint256 programId, uint256 nonce) external view returns (bool);

    /// @notice Returns true when `nonce` was consumed for `programId` by a Geo attestation.
    function isGeoNonceUsed(uint256 programId, uint256 nonce) external view returns (bool);

    /// @notice Maximum accepted age (in seconds) of a Geo observation.
    function maxOracleAge() external view returns (uint256);
}
