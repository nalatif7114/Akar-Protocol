// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import { AccessControl } from "@openzeppelin/contracts/access/AccessControl.sol";
import { Pausable } from "@openzeppelin/contracts/utils/Pausable.sol";
import { ReentrancyGuard } from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import { ERC1155 } from "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import { ERC1155Supply } from "@openzeppelin/contracts/token/ERC1155/extensions/ERC1155Supply.sol";
import { IAttestationGate } from "./interfaces/IAttestationGate.sol";
import { IGreenCSRVault } from "./interfaces/IGreenCSRVault.sol";
import { IImpactRegistry1155 } from "./interfaces/IImpactRegistry1155.sol";

/// @title ImpactRegistry1155
/// @notice ERC-1155 impact certificates tied to a funded CSR program and vintage year.
/// @dev Certificates can only be minted after the program's final milestone is paid, using a valid
///      Geo attestation. Active certificates can be retired; anomalous satellite observations freeze
///      them permissionlessly, permanently preventing transfers and retirement.
contract ImpactRegistry1155 is IImpactRegistry1155, ERC1155Supply, AccessControl, Pausable, ReentrancyGuard {
    bytes32 public constant override ISSUER_ROLE = keccak256("ISSUER_ROLE");
    bytes32 public constant override PAUSER_ROLE = keccak256("PAUSER_ROLE");

    IGreenCSRVault public immutable greenCSRVault;
    IAttestationGate public immutable attestationGate;

    uint16 public override minNdviBps;
    uint16 public override freezeNdviThreshold;
    uint16 public override maxHotspots;

    /// @notice Tracks claimed parcel roots globally to prevent double counting of land.
    mapping(bytes32 => bool) public override claimedParcelRoot;

    /// @notice Latest accepted geo observation timestamp for each program. `programId` is 1-based.
    mapping(uint256 => uint64) public override lastObservedAt;

    mapping(uint256 tokenId => ImpactRecord record) private _records;

    constructor(
        address admin,
        address greenCSRVault_,
        address attestationGate_,
        uint16 minNdviBps_,
        uint16 freezeNdviThreshold_,
        uint16 maxHotspots_
    ) ERC1155("") {
        if (admin == address(0) || greenCSRVault_ == address(0) || attestationGate_ == address(0)) {
            revert ZeroAddress();
        }
        _validateThresholds(minNdviBps_, freezeNdviThreshold_);

        _grantRole(DEFAULT_ADMIN_ROLE, admin);

        greenCSRVault = IGreenCSRVault(greenCSRVault_);
        attestationGate = IAttestationGate(attestationGate_);
        minNdviBps = minNdviBps_;
        freezeNdviThreshold = freezeNdviThreshold_;
        maxHotspots = maxHotspots_;
    }

    // ---------------------------------------------------------------------
    // Admin & pause
    // ---------------------------------------------------------------------

    /// @inheritdoc IImpactRegistry1155
    function setThresholds(uint16 minNdviBps_, uint16 freezeNdviThreshold_, uint16 maxHotspots_)
        external
        override
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        _validateThresholds(minNdviBps_, freezeNdviThreshold_);

        minNdviBps = minNdviBps_;
        freezeNdviThreshold = freezeNdviThreshold_;
        maxHotspots = maxHotspots_;

        emit ThresholdsUpdated(minNdviBps_, freezeNdviThreshold_, maxHotspots_);
    }

    /// @inheritdoc IImpactRegistry1155
    function pause() external override onlyRole(PAUSER_ROLE) {
        _pause();
    }

    /// @inheritdoc IImpactRegistry1155
    function unpause() external override onlyRole(PAUSER_ROLE) {
        _unpause();
    }

    // ---------------------------------------------------------------------
    // Mint
    // ---------------------------------------------------------------------

    /// @inheritdoc IImpactRegistry1155
    function mintImpactCertificate(
        uint256 programId,
        uint256 vintageYear,
        uint256 amount,
        IAttestationGate.GeoAttestation calldata att,
        bytes calldata sig
    ) external override nonReentrant onlyRole(ISSUER_ROLE) whenNotPaused returns (uint256 tokenId) {
        if (amount == 0) revert ZeroAmount();
        if (vintageYear == 0) revert InvalidVintageYear();
        if (att.programId != programId || att.parcelRoot == bytes32(0)) revert AttestationMismatch();
        if (!greenCSRVault.isFinalMilestonePaid(programId)) revert FinalMilestoneNotPaid();

        address sponsor = greenCSRVault.getProgram(programId).sponsor;
        if (sponsor == address(0)) revert ZeroAddress();

        if (claimedParcelRoot[att.parcelRoot]) revert ParcelAlreadyClaimed();

        tokenId = computeTokenId(programId, vintageYear);
        if (_records[tokenId].status != CertificateStatus.None) revert CertificateAlreadyMinted();

        if (att.ndviBps < minNdviBps) revert BelowMinNdvi();
        if (att.hotspotCount > maxHotspots) revert HotspotLimitExceeded();
        if (att.observedAt <= lastObservedAt[programId]) revert NonMonotonicObservation();

        // Effects before the external attestation gate interaction (CEI).
        claimedParcelRoot[att.parcelRoot] = true;
        _records[tokenId] = ImpactRecord({
            programId: programId,
            vintageYear: vintageYear,
            parcelRoot: att.parcelRoot,
            initialAmount: amount,
            retiredAmount: 0,
            initialNdviBps: att.ndviBps,
            latestNdviBps: att.ndviBps,
            latestHotspotCount: att.hotspotCount,
            lastObservedAt: att.observedAt,
            status: CertificateStatus.Active
        });
        lastObservedAt[programId] = att.observedAt;

        emit ImpactCertificateMinted(
            tokenId,
            programId,
            sponsor,
            vintageYear,
            att.parcelRoot,
            amount,
            att.ndviBps,
            att.hotspotCount,
            att.observedAt
        );

        // The gate validates signature, role, bounds, staleness, and nonce. If it reverts,
        // every state change above is rolled back by the EVM.
        // forge-lint: disable-next-line(unused-return, reentrancy-no-eth)
        attestationGate.consumeGeoAttestation(att, sig);

        _mint(sponsor, tokenId, amount, "");
    }

    // ---------------------------------------------------------------------
    // Anomaly freeze
    // ---------------------------------------------------------------------

    /// @inheritdoc IImpactRegistry1155
    /// @dev Permissionless and intentionally callable while paused so anomalies can always freeze certificates.
    function reportAnomalyAndFreeze(
        uint256 tokenId,
        IAttestationGate.GeoAttestation calldata att,
        bytes calldata sig
    ) external override nonReentrant {
        ImpactRecord storage rec = _records[tokenId];
        if (rec.status == CertificateStatus.None) revert CertificateNotFound();
        if (rec.status != CertificateStatus.Active) revert CertificateNotActive();
        if (att.programId != rec.programId || att.parcelRoot != rec.parcelRoot) revert AttestationMismatch();
        if (att.observedAt <= lastObservedAt[rec.programId]) revert NonMonotonicObservation();
        if (att.ndviBps >= freezeNdviThreshold && att.hotspotCount <= maxHotspots) revert NoAnomalyDetected();

        // Effects before the external attestation gate interaction (CEI).
        rec.status = CertificateStatus.Frozen;
        rec.latestNdviBps = att.ndviBps;
        rec.latestHotspotCount = att.hotspotCount;
        rec.lastObservedAt = att.observedAt;
        lastObservedAt[rec.programId] = att.observedAt;

        emit ImpactCertificateFrozen(tokenId, rec.programId, att.ndviBps, att.hotspotCount, att.observedAt);

        // forge-lint: disable-next-line(unused-return, reentrancy-no-eth)
        attestationGate.consumeGeoAttestation(att, sig);
    }

    // ---------------------------------------------------------------------
    // Retire
    // ---------------------------------------------------------------------

    /// @inheritdoc IImpactRegistry1155
    function retire(uint256 tokenId, uint256 amount) external override nonReentrant whenNotPaused {
        if (amount == 0) revert ZeroAmount();

        ImpactRecord storage rec = _records[tokenId];
        if (rec.status == CertificateStatus.None) revert CertificateNotFound();
        if (rec.status == CertificateStatus.Frozen) revert CertificateFrozen();
        if (rec.status != CertificateStatus.Active) revert CertificateNotActive();

        // Burn reverts automatically when the caller lacks balance; `_update` enforces Active status.
        _burn(msg.sender, tokenId, amount);
        rec.retiredAmount += amount;
        if (totalSupply(tokenId) == 0) {
            rec.status = CertificateStatus.Retired;
        }

        // forge-lint: disable-next-line(reentrancy-events)
        emit ImpactCertificateRetired(tokenId, msg.sender, amount, rec.status);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    /// @inheritdoc IImpactRegistry1155
    function computeTokenId(uint256 programId, uint256 vintageYear) public pure override returns (uint256) {
        return uint256(keccak256(abi.encode(programId, vintageYear)));
    }

    /// @inheritdoc IImpactRegistry1155
    function getRecord(uint256 tokenId) external view override returns (ImpactRecord memory) {
        ImpactRecord memory rec = _records[tokenId];
        if (rec.status == CertificateStatus.None) revert CertificateNotFound();
        return rec;
    }

    /// @inheritdoc IImpactRegistry1155
    function getStatus(uint256 tokenId) external view override returns (CertificateStatus) {
        return _records[tokenId].status;
    }

    /// @inheritdoc IImpactRegistry1155
    function isParcelClaimed(bytes32 parcelRoot) external view override returns (bool) {
        return claimedParcelRoot[parcelRoot];
    }

    // ---------------------------------------------------------------------
    // ERC-1155 status enforcement & introspection
    // ---------------------------------------------------------------------

    /// @dev Blocks transfers and burns unless every affected certificate is `Active`.
    ///      Frozen certificates revert with `CertificateFrozen`; any other non-active status reverts
    ///      with `CertificateNotActive`. Mints (`from == address(0)`) are allowed because they are
    ///      validated in `mintImpactCertificate`.
    function _update(address from, address to, uint256[] memory ids, uint256[] memory values) internal override {
        if (from != address(0)) {
            for (uint256 i = 0; i < ids.length; ++i) {
                CertificateStatus status = _records[ids[i]].status;
                // forge-lint: disable-next-line(require-revert-in-loop)
                if (status == CertificateStatus.Frozen) revert CertificateFrozen();
                // forge-lint: disable-next-line(require-revert-in-loop)
                if (status != CertificateStatus.Active) revert CertificateNotActive();
            }
        }
        super._update(from, to, ids, values);
    }

    function supportsInterface(bytes4 interfaceId) public view override(ERC1155, AccessControl) returns (bool) {
        return super.supportsInterface(interfaceId);
    }

    // ---------------------------------------------------------------------
    // Internal helpers
    // ---------------------------------------------------------------------

    function _validateThresholds(uint16 minNdviBps_, uint16 freezeNdviThreshold_) private pure {
        if (minNdviBps_ > 10_000 || freezeNdviThreshold_ > minNdviBps_) revert InvalidThresholdConfig();
    }
}
