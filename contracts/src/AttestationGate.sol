// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import { AccessControl } from "@openzeppelin/contracts/access/AccessControl.sol";
import { EIP712 } from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import { ECDSA } from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import { IAttestationGate } from "./interfaces/IAttestationGate.sol";

/// @title AttestationGate
/// @notice Verifies EIP-712 signed LPJ (NLP audit) and Geo (satellite) attestations for Akar Protocol.
/// @dev Signers must hold `NLP_AUDITOR_ROLE` (LPJ) or `GEO_ORACLE_ROLE` (Geo); only `CONSUMER_ROLE`
///      can consume attestations. Nonces are tracked per program and per attestation kind.
contract AttestationGate is IAttestationGate, AccessControl, EIP712 {
    bytes32 public constant NLP_AUDITOR_ROLE = keccak256("NLP_AUDITOR_ROLE");
    bytes32 public constant GEO_ORACLE_ROLE = keccak256("GEO_ORACLE_ROLE");
    bytes32 public constant CONSUMER_ROLE = keccak256("CONSUMER_ROLE");

    /// @dev keccak256("LpjAttestation(uint256 programId,uint256 milestoneId,bytes32 reportHash,uint16 riskScore,uint256 nonce,uint256 deadline)")
    bytes32 public constant LPJ_ATTESTATION_TYPEHASH = keccak256(
        "LpjAttestation(uint256 programId,uint256 milestoneId,bytes32 reportHash,uint16 riskScore,uint256 nonce,uint256 deadline)"
    );

    /// @dev keccak256("GeoAttestation(uint256 programId,bytes32 parcelRoot,uint16 ndviBps,uint16 hotspotCount,uint64 observedAt,uint256 nonce,uint256 deadline)")
    bytes32 public constant GEO_ATTESTATION_TYPEHASH = keccak256(
        "GeoAttestation(uint256 programId,bytes32 parcelRoot,uint16 ndviBps,uint16 hotspotCount,uint64 observedAt,uint256 nonce,uint256 deadline)"
    );

    uint256 private _maxOracleAge;

    mapping(uint256 programId => mapping(uint256 nonce => bool used)) private _usedLpjNonces;
    mapping(uint256 programId => mapping(uint256 nonce => bool used)) private _usedGeoNonces;

    constructor(address admin, uint256 initialMaxOracleAge) EIP712("AkarProtocolGate", "1") {
        if (admin == address(0)) revert ZeroAddress();
        if (initialMaxOracleAge == 0) revert InvalidOracleAge();

        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _maxOracleAge = initialMaxOracleAge;
    }

    // ---------------------------------------------------------------------
    // Admin
    // ---------------------------------------------------------------------

    /// @notice Updates the maximum accepted age of a Geo observation.
    /// @param newMaxOracleAge New maximum age in seconds. Must be non-zero.
    function setMaxOracleAge(uint256 newMaxOracleAge) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (newMaxOracleAge == 0) revert InvalidOracleAge();

        uint256 oldMaxOracleAge = _maxOracleAge;
        _maxOracleAge = newMaxOracleAge;

        emit MaxOracleAgeUpdated(oldMaxOracleAge, newMaxOracleAge);
    }

    // ---------------------------------------------------------------------
    // Consume
    // ---------------------------------------------------------------------

    /// @inheritdoc IAttestationGate
    function consumeLpjAttestation(LpjAttestation calldata att, bytes calldata signature)
        external
        onlyRole(CONSUMER_ROLE)
        returns (address signer)
    {
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp > att.deadline) revert AttestationExpired();
        if (att.riskScore > 100) revert InvalidRiskScore();
        if (_usedLpjNonces[att.programId][att.nonce]) revert NonceAlreadyUsed();

        signer = ECDSA.recover(_hashTypedDataV4(hashLpjAttestation(att)), signature);
        if (!hasRole(NLP_AUDITOR_ROLE, signer)) revert InvalidSigner();

        // Effects: mark the nonce as used before any downstream interaction.
        _usedLpjNonces[att.programId][att.nonce] = true;

        emit LpjAttestationConsumed(att.programId, att.milestoneId, att.reportHash, att.riskScore, att.nonce, signer);
    }

    /// @inheritdoc IAttestationGate
    function consumeGeoAttestation(GeoAttestation calldata att, bytes calldata signature)
        external
        onlyRole(CONSUMER_ROLE)
        returns (address signer)
    {
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp > att.deadline) revert AttestationExpired();
        if (att.ndviBps > 10_000) revert InvalidNdviBps();
        // forge-lint: disable-next-line(block-timestamp)
        if (att.observedAt > block.timestamp) revert FutureObservation();
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp - att.observedAt > _maxOracleAge) revert StaleOracleData();
        if (_usedGeoNonces[att.programId][att.nonce]) revert NonceAlreadyUsed();

        signer = ECDSA.recover(_hashTypedDataV4(hashGeoAttestation(att)), signature);
        if (!hasRole(GEO_ORACLE_ROLE, signer)) revert InvalidSigner();

        // Effects: mark the nonce as used before any downstream interaction.
        _usedGeoNonces[att.programId][att.nonce] = true;

        emit GeoAttestationConsumed(
            att.programId, att.parcelRoot, att.ndviBps, att.hotspotCount, att.observedAt, att.nonce, signer
        );
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    /// @inheritdoc IAttestationGate
    function hashLpjAttestation(LpjAttestation calldata att) public pure returns (bytes32) {
        return keccak256(
            abi.encode(
                LPJ_ATTESTATION_TYPEHASH,
                att.programId,
                att.milestoneId,
                att.reportHash,
                att.riskScore,
                att.nonce,
                att.deadline
            )
        );
    }

    /// @inheritdoc IAttestationGate
    function hashGeoAttestation(GeoAttestation calldata att) public pure returns (bytes32) {
        return keccak256(
            abi.encode(
                GEO_ATTESTATION_TYPEHASH,
                att.programId,
                att.parcelRoot,
                att.ndviBps,
                att.hotspotCount,
                att.observedAt,
                att.nonce,
                att.deadline
            )
        );
    }

    /// @inheritdoc IAttestationGate
    function digestLpjAttestation(LpjAttestation calldata att) external view returns (bytes32) {
        return _hashTypedDataV4(hashLpjAttestation(att));
    }

    /// @inheritdoc IAttestationGate
    function digestGeoAttestation(GeoAttestation calldata att) external view returns (bytes32) {
        return _hashTypedDataV4(hashGeoAttestation(att));
    }

    /// @inheritdoc IAttestationGate
    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    /// @inheritdoc IAttestationGate
    function isLpjNonceUsed(uint256 programId, uint256 nonce) external view returns (bool) {
        return _usedLpjNonces[programId][nonce];
    }

    /// @inheritdoc IAttestationGate
    function isGeoNonceUsed(uint256 programId, uint256 nonce) external view returns (bool) {
        return _usedGeoNonces[programId][nonce];
    }

    /// @inheritdoc IAttestationGate
    function maxOracleAge() external view returns (uint256) {
        return _maxOracleAge;
    }
}
