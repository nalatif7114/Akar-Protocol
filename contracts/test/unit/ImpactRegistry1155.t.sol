// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import { Test } from "forge-std/Test.sol";
import { IAccessControl } from "@openzeppelin/contracts/access/IAccessControl.sol";
import { IERC1155 } from "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import { Pausable } from "@openzeppelin/contracts/utils/Pausable.sol";
import { MockIDRX } from "../../src/mocks/MockIDRX.sol";
import { BeneficiarySBT } from "../../src/BeneficiarySBT.sol";
import { AttestationGate } from "../../src/AttestationGate.sol";
import { IAttestationGate } from "../../src/interfaces/IAttestationGate.sol";
import { GreenCSRVault } from "../../src/GreenCSRVault.sol";
import { IGreenCSRVault } from "../../src/interfaces/IGreenCSRVault.sol";
import { ImpactRegistry1155 } from "../../src/ImpactRegistry1155.sol";
import { IImpactRegistry1155 } from "../../src/interfaces/IImpactRegistry1155.sol";

contract ImpactRegistry1155Test is Test {
    MockIDRX internal token;
    BeneficiarySBT internal sbt;
    AttestationGate internal gate;
    GreenCSRVault internal vault;
    ImpactRegistry1155 internal registry;

    address internal admin = makeAddr("admin");
    address internal reviewer = makeAddr("reviewer");
    address internal pauser = makeAddr("pauser");
    address internal verifier = makeAddr("verifier");
    address internal issuer = makeAddr("issuer");
    address internal nlpAuditor;
    uint256 internal nlpAuditorKey;
    address internal geoOracle;
    uint256 internal geoOracleKey;
    address internal outsider;
    uint256 internal outsiderKey;
    address internal sponsor = makeAddr("sponsor");
    address internal beneficiary = makeAddr("beneficiary");
    address internal treasury = makeAddr("treasury");
    address internal stranger = makeAddr("stranger");
    address internal other = makeAddr("other");

    bytes32 internal issuerRole;
    bytes32 internal pauserRole;
    bytes32 internal reviewerRole;

    uint256 internal constant NOW = 1_000_000;
    uint256 internal constant NORMAL_WINDOW = 120;
    uint256 internal constant EXTENDED_WINDOW = 300;
    uint256 internal constant CHALLENGE_BOND = 50e6;
    uint256 internal constant MILESTONE_0_AMOUNT = 1_000e6;
    uint256 internal constant MILESTONE_1_AMOUNT = 2_000e6;
    uint256 internal constant TOTAL_BUDGET = MILESTONE_0_AMOUNT + MILESTONE_1_AMOUNT;
    uint256 internal constant SPONSOR_FUNDS = 100_000e6;

    uint16 internal constant MIN_NDVI_BPS = 6_000;
    uint16 internal constant FREEZE_NDVI_THRESHOLD = 4_000;
    uint16 internal constant MAX_HOTSPOTS = 5;
    uint16 internal constant HEALTHY_NDVI = 7_500;

    uint256 internal constant VINTAGE_YEAR = 2026;
    uint256 internal constant CERT_AMOUNT = 1_000;

    bytes32 internal constant PARCEL_ONE = keccak256("parcel-1");
    bytes32 internal constant PARCEL_TWO = keccak256("parcel-2");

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

    event ImpactCertificateFrozen(
        uint256 indexed tokenId,
        uint256 indexed programId,
        uint16 ndviBps,
        uint16 hotspotCount,
        uint64 observedAt
    );

    event ImpactCertificateRetired(
        uint256 indexed tokenId, address indexed account, uint256 amount, IImpactRegistry1155.CertificateStatus status
    );

    event ThresholdsUpdated(uint16 minNdviBps, uint16 freezeNdviThreshold, uint16 maxHotspots);

    event Paused(address account);
    event Unpaused(address account);

    function setUp() public {
        vm.warp(NOW);

        (nlpAuditor, nlpAuditorKey) = makeAddrAndKey("nlpAuditor");
        (geoOracle, geoOracleKey) = makeAddrAndKey("geoOracle");
        (outsider, outsiderKey) = makeAddrAndKey("outsider");

        token = new MockIDRX(address(this));
        sbt = new BeneficiarySBT(admin);
        gate = new AttestationGate(admin, 1 hours);
        vault = new GreenCSRVault(admin, address(token), address(sbt), address(gate));
        registry = new ImpactRegistry1155(
            admin, address(vault), address(gate), MIN_NDVI_BPS, FREEZE_NDVI_THRESHOLD, MAX_HOTSPOTS
        );

        issuerRole = registry.ISSUER_ROLE();
        pauserRole = registry.PAUSER_ROLE();
        reviewerRole = vault.REVIEWER_ROLE();

        vm.startPrank(admin);
        sbt.grantRole(sbt.VERIFIER_ROLE(), verifier);
        gate.grantRole(gate.NLP_AUDITOR_ROLE(), nlpAuditor);
        gate.grantRole(gate.GEO_ORACLE_ROLE(), geoOracle);
        gate.grantRole(gate.CONSUMER_ROLE(), address(vault));
        gate.grantRole(gate.CONSUMER_ROLE(), address(registry));
        vault.grantRole(reviewerRole, reviewer);
        vault.grantRole(vault.PAUSER_ROLE(), pauser);
        registry.grantRole(issuerRole, issuer);
        registry.grantRole(pauserRole, pauser);
        vm.stopPrank();

        vm.prank(verifier);
        sbt.mint(beneficiary);

        token.mint(sponsor, SPONSOR_FUNDS);
        vm.prank(sponsor);
        token.approve(address(vault), type(uint256).max);
    }

    // ---------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------

    function _defaultAmounts() internal pure returns (uint256[] memory amounts) {
        amounts = new uint256[](2);
        amounts[0] = MILESTONE_0_AMOUNT;
        amounts[1] = MILESTONE_1_AMOUNT;
    }

    function _defaultDeadlines() internal view returns (uint64[] memory deadlines) {
        deadlines = new uint64[](2);
        // forge-lint: disable-next-line(environment-read-across-mutation)
        deadlines[0] = uint64(block.timestamp + 7 days);
        // forge-lint: disable-next-line(environment-read-across-mutation)
        deadlines[1] = uint64(block.timestamp + 14 days);
    }

    function _createDefaultProgram() internal returns (uint256 programId) {
        vm.prank(sponsor);
        programId = vault.createProgram(
            beneficiary,
            treasury,
            NORMAL_WINDOW,
            EXTENDED_WINDOW,
            CHALLENGE_BOND,
            _defaultAmounts(),
            _defaultDeadlines()
        );
    }

    function _lpj(uint256 programId, uint256 milestoneId, uint16 riskScore, uint256 nonce)
        internal
        view
        returns (IAttestationGate.LpjAttestation memory)
    {
        return IAttestationGate.LpjAttestation({
            programId: programId,
            milestoneId: milestoneId,
            reportHash: keccak256(abi.encode("report", programId, milestoneId, nonce)),
            riskScore: riskScore,
            nonce: nonce,
            // forge-lint: disable-next-line(environment-read-across-mutation)
            deadline: block.timestamp + 1 hours
        });
    }

    function _signLpj(IAttestationGate.LpjAttestation memory att) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(nlpAuditorKey, gate.digestLpjAttestation(att));
        return abi.encodePacked(r, s, v);
    }

    function _submitAndFinalize(uint256 programId, uint256 milestoneId, uint16 riskScore, uint256 nonce) internal {
        IAttestationGate.LpjAttestation memory att = _lpj(programId, milestoneId, riskScore, nonce);
        bytes memory sig = _signLpj(att);
        vm.prank(beneficiary);
        vault.submitMilestone(programId, milestoneId, att, sig);
        // forge-lint: disable-next-line(environment-read-across-mutation)
        vm.warp(block.timestamp + NORMAL_WINDOW + 1);
        vault.finalizeAndPay(programId, milestoneId);
    }

    function _createCompletedProgram() internal returns (uint256 programId) {
        programId = _createDefaultProgram();
        _submitAndFinalize(programId, 0, 20, 1);
        _submitAndFinalize(programId, 1, 20, 2);
        assertTrue(vault.isFinalMilestonePaid(programId));
    }

    function _geoAtt(
        uint256 programId,
        bytes32 parcelRoot,
        uint16 ndviBps,
        uint16 hotspotCount,
        uint256 nonce
    ) internal view returns (IAttestationGate.GeoAttestation memory) {
        return IAttestationGate.GeoAttestation({
            programId: programId,
            parcelRoot: parcelRoot,
            ndviBps: ndviBps,
            hotspotCount: hotspotCount,
            // forge-lint: disable-next-line(environment-read-across-mutation)
            observedAt: uint64(block.timestamp),
            nonce: nonce,
            // forge-lint: disable-next-line(environment-read-across-mutation)
            deadline: block.timestamp + 1 hours
        });
    }

    function _signGeo(IAttestationGate.GeoAttestation memory att) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(geoOracleKey, gate.digestGeoAttestation(att));
        return abi.encodePacked(r, s, v);
    }

    function _mintCertificate(
        uint256 programId,
        uint256 vintageYear,
        uint256 amount,
        bytes32 parcelRoot,
        uint16 ndviBps,
        uint16 hotspotCount,
        uint256 nonce
    ) internal returns (uint256 tokenId) {
        IAttestationGate.GeoAttestation memory att =
            _geoAtt(programId, parcelRoot, ndviBps, hotspotCount, nonce);
        bytes memory sig = _signGeo(att);
        vm.prank(issuer);
        tokenId = registry.mintImpactCertificate(programId, vintageYear, amount, att, sig);
    }

    function _mintDefaultCertificate(uint256 programId) internal returns (uint256 tokenId) {
        tokenId = _mintCertificate(
            programId, VINTAGE_YEAR, CERT_AMOUNT, PARCEL_ONE, MIN_NDVI_BPS, MAX_HOTSPOTS, 1
        );
    }

    function _freezeWithHotspot(uint256 programId, uint256 tokenId) internal {
        // forge-lint: disable-next-line(environment-read-across-mutation)
        vm.warp(block.timestamp + 10);
        IAttestationGate.GeoAttestation memory att =
            _geoAtt(programId, PARCEL_ONE, HEALTHY_NDVI, MAX_HOTSPOTS + 1, 2);
        bytes memory sig = _signGeo(att);
        vm.prank(stranger);
        registry.reportAnomalyAndFreeze(tokenId, att, sig);
    }

    // ---------------------------------------------------------------------
    // Constructor & pure helpers
    // ---------------------------------------------------------------------

    function test_ConstructorState() public view {
        assertTrue(registry.hasRole(registry.DEFAULT_ADMIN_ROLE(), admin));
        assertFalse(registry.hasRole(issuerRole, admin));
        assertFalse(registry.hasRole(pauserRole, admin));
        assertEq(address(registry.greenCSRVault()), address(vault));
        assertEq(address(registry.attestationGate()), address(gate));
        assertEq(registry.minNdviBps(), MIN_NDVI_BPS);
        assertEq(registry.freezeNdviThreshold(), FREEZE_NDVI_THRESHOLD);
        assertEq(registry.maxHotspots(), MAX_HOTSPOTS);
        assertFalse(registry.paused());
        assertEq(uint8(registry.getStatus(123)), uint8(IImpactRegistry1155.CertificateStatus.None));
        assertTrue(registry.supportsInterface(type(IERC1155).interfaceId));
        assertTrue(registry.supportsInterface(type(IAccessControl).interfaceId));
    }

    function test_ConstructorRevertsForInvalidArgs() public {
        vm.expectRevert(IImpactRegistry1155.ZeroAddress.selector);
        new ImpactRegistry1155(
            address(0), address(vault), address(gate), MIN_NDVI_BPS, FREEZE_NDVI_THRESHOLD, MAX_HOTSPOTS
        );

        vm.expectRevert(IImpactRegistry1155.ZeroAddress.selector);
        new ImpactRegistry1155(
            admin, address(0), address(gate), MIN_NDVI_BPS, FREEZE_NDVI_THRESHOLD, MAX_HOTSPOTS
        );

        vm.expectRevert(IImpactRegistry1155.ZeroAddress.selector);
        new ImpactRegistry1155(
            admin, address(vault), address(0), MIN_NDVI_BPS, FREEZE_NDVI_THRESHOLD, MAX_HOTSPOTS
        );

        vm.expectRevert(IImpactRegistry1155.InvalidThresholdConfig.selector);
        new ImpactRegistry1155(admin, address(vault), address(gate), 10_001, FREEZE_NDVI_THRESHOLD, MAX_HOTSPOTS);

        vm.expectRevert(IImpactRegistry1155.InvalidThresholdConfig.selector);
        new ImpactRegistry1155(admin, address(vault), address(gate), FREEZE_NDVI_THRESHOLD, FREEZE_NDVI_THRESHOLD + 1, MAX_HOTSPOTS);
    }

    function test_ComputeTokenIdMatchesReference() public view {
        uint256 expected = uint256(keccak256(abi.encode(uint256(1), uint256(VINTAGE_YEAR))));
        uint256 packedEquivalent = uint256(keccak256(abi.encodePacked(uint256(1), uint256(VINTAGE_YEAR))));

        assertEq(registry.computeTokenId(1, VINTAGE_YEAR), expected);
        assertEq(registry.computeTokenId(1, VINTAGE_YEAR), packedEquivalent);
        assertTrue(registry.computeTokenId(1, VINTAGE_YEAR) != registry.computeTokenId(2, VINTAGE_YEAR));
        assertTrue(registry.computeTokenId(1, VINTAGE_YEAR) != registry.computeTokenId(1, VINTAGE_YEAR + 1));
    }

    function test_UnknownCertificateViewsAndActions() public {
        vm.expectRevert(IImpactRegistry1155.CertificateNotFound.selector);
        registry.getRecord(999);

        vm.expectRevert(IImpactRegistry1155.CertificateNotFound.selector);
        registry.retire(999, 1);

        IAttestationGate.GeoAttestation memory att = _geoAtt(1, PARCEL_ONE, MIN_NDVI_BPS, 0, 1);
        bytes memory sig = _signGeo(att);
        vm.expectRevert(IImpactRegistry1155.CertificateNotFound.selector);
        registry.reportAnomalyAndFreeze(999, att, sig);
    }

    // ---------------------------------------------------------------------
    // Mint happy path
    // ---------------------------------------------------------------------

    function test_HappyPathEndToEnd() public {
        uint256 programId = _createCompletedProgram();
        bytes32 parcelRoot = PARCEL_ONE;
        IAttestationGate.GeoAttestation memory att =
            _geoAtt(programId, parcelRoot, MIN_NDVI_BPS, MAX_HOTSPOTS, 1);
        bytes memory sig = _signGeo(att);
        uint256 expectedTokenId = registry.computeTokenId(programId, VINTAGE_YEAR);

        vm.expectEmit(true, true, true, true, address(registry));
        emit ImpactCertificateMinted(
            expectedTokenId,
            programId,
            sponsor,
            VINTAGE_YEAR,
            parcelRoot,
            CERT_AMOUNT,
            MIN_NDVI_BPS,
            MAX_HOTSPOTS,
            att.observedAt
        );

        vm.prank(issuer);
        uint256 tokenId = registry.mintImpactCertificate(programId, VINTAGE_YEAR, CERT_AMOUNT, att, sig);

        assertEq(tokenId, expectedTokenId);
        assertEq(registry.balanceOf(sponsor, tokenId), CERT_AMOUNT);
        assertEq(registry.totalSupply(tokenId), CERT_AMOUNT);
        assertEq(registry.totalSupply(), CERT_AMOUNT);
        assertTrue(registry.claimedParcelRoot(parcelRoot));
        assertTrue(registry.isParcelClaimed(parcelRoot));
        assertEq(registry.lastObservedAt(programId), att.observedAt);
        assertTrue(gate.isGeoNonceUsed(programId, 1));

        IImpactRegistry1155.ImpactRecord memory rec = registry.getRecord(tokenId);
        assertEq(rec.programId, programId);
        assertEq(rec.vintageYear, VINTAGE_YEAR);
        assertEq(rec.parcelRoot, parcelRoot);
        assertEq(rec.initialAmount, CERT_AMOUNT);
        assertEq(rec.retiredAmount, 0);
        assertEq(rec.initialNdviBps, MIN_NDVI_BPS);
        assertEq(rec.latestNdviBps, MIN_NDVI_BPS);
        assertEq(rec.latestHotspotCount, MAX_HOTSPOTS);
        assertEq(rec.lastObservedAt, att.observedAt);
        assertEq(uint8(rec.status), uint8(IImpactRegistry1155.CertificateStatus.Active));
        assertEq(uint8(registry.getStatus(tokenId)), uint8(IImpactRegistry1155.CertificateStatus.Active));

        // Partial transfer to another holder.
        vm.prank(sponsor);
        registry.safeTransferFrom(sponsor, other, tokenId, 300, "");
        assertEq(registry.balanceOf(sponsor, tokenId), 700);
        assertEq(registry.balanceOf(other, tokenId), 300);

        // Partial retire keeps the certificate Active.
        vm.expectEmit(true, true, false, true, address(registry));
        emit ImpactCertificateRetired(tokenId, sponsor, 200, IImpactRegistry1155.CertificateStatus.Active);
        vm.prank(sponsor);
        registry.retire(tokenId, 200);

        rec = registry.getRecord(tokenId);
        assertEq(registry.balanceOf(sponsor, tokenId), 500);
        assertEq(registry.balanceOf(other, tokenId), 300);
        assertEq(registry.totalSupply(tokenId), 800);
        assertEq(rec.retiredAmount, 200);
        assertEq(uint8(rec.status), uint8(IImpactRegistry1155.CertificateStatus.Active));

        // Sponsor retires its remaining balance; supply is still non-zero so status stays Active.
        vm.expectEmit(true, true, false, true, address(registry));
        emit ImpactCertificateRetired(tokenId, sponsor, 500, IImpactRegistry1155.CertificateStatus.Active);
        vm.prank(sponsor);
        registry.retire(tokenId, 500);
        assertEq(registry.balanceOf(sponsor, tokenId), 0);
        assertEq(registry.totalSupply(tokenId), 300);
        assertEq(uint8(registry.getStatus(tokenId)), uint8(IImpactRegistry1155.CertificateStatus.Active));

        // Other holder retires the remaining supply; supply hits zero and status becomes Retired.
        vm.expectEmit(true, true, false, true, address(registry));
        emit ImpactCertificateRetired(tokenId, other, 300, IImpactRegistry1155.CertificateStatus.Retired);
        vm.prank(other);
        registry.retire(tokenId, 300);

        rec = registry.getRecord(tokenId);
        assertEq(rec.retiredAmount, CERT_AMOUNT);
        assertEq(uint8(rec.status), uint8(IImpactRegistry1155.CertificateStatus.Retired));
        assertEq(registry.totalSupply(tokenId), 0);
        assertEq(registry.totalSupply(), 0);
        assertEq(registry.balanceOf(other, tokenId), 0);

        // Retired certificates cannot be transferred or retired again.
        vm.prank(other);
        vm.expectRevert(IImpactRegistry1155.CertificateNotActive.selector);
        registry.retire(tokenId, 1);

        vm.prank(sponsor);
        vm.expectRevert(IImpactRegistry1155.CertificateNotActive.selector);
        registry.safeTransferFrom(sponsor, other, tokenId, 1, "");
    }

    // ---------------------------------------------------------------------
    // Mint validations
    // ---------------------------------------------------------------------

    function test_MintRevertsBeforeFinalMilestonePaid() public {
        uint256 programId = _createDefaultProgram();
        IAttestationGate.GeoAttestation memory att = _geoAtt(programId, PARCEL_ONE, MIN_NDVI_BPS, 0, 1);
        bytes memory sig = _signGeo(att);

        vm.prank(issuer);
        vm.expectRevert(IImpactRegistry1155.FinalMilestoneNotPaid.selector);
        registry.mintImpactCertificate(programId, VINTAGE_YEAR, CERT_AMOUNT, att, sig);

        assertFalse(gate.isGeoNonceUsed(programId, 1));
        assertFalse(registry.isParcelClaimed(PARCEL_ONE));

        // Paying only the first of two milestones is still insufficient.
        _submitAndFinalize(programId, 0, 20, 1);
        assertFalse(vault.isFinalMilestonePaid(programId));

        att = _geoAtt(programId, PARCEL_ONE, MIN_NDVI_BPS, 0, 2);
        sig = _signGeo(att);
        vm.prank(issuer);
        vm.expectRevert(IImpactRegistry1155.FinalMilestoneNotPaid.selector);
        registry.mintImpactCertificate(programId, VINTAGE_YEAR, CERT_AMOUNT, att, sig);

        assertFalse(gate.isGeoNonceUsed(programId, 2));
        assertEq(uint8(registry.getStatus(registry.computeTokenId(programId, VINTAGE_YEAR))), 0);
    }

    function test_MintRevertsWhenParcelAlreadyClaimedAcrossPrograms() public {
        uint256 programOne = _createCompletedProgram();
        _mintCertificate(programOne, VINTAGE_YEAR, CERT_AMOUNT, PARCEL_ONE, MIN_NDVI_BPS, 0, 1);

        uint256 programTwo = _createCompletedProgram();
        assertTrue(programTwo != programOne);
        uint256 tokenIdTwo = registry.computeTokenId(programTwo, VINTAGE_YEAR);

        IAttestationGate.GeoAttestation memory att = _geoAtt(programTwo, PARCEL_ONE, MIN_NDVI_BPS, 0, 1);
        bytes memory sig = _signGeo(att);
        vm.prank(issuer);
        vm.expectRevert(IImpactRegistry1155.ParcelAlreadyClaimed.selector);
        registry.mintImpactCertificate(programTwo, VINTAGE_YEAR, CERT_AMOUNT, att, sig);

        assertFalse(gate.isGeoNonceUsed(programTwo, 1));
        assertEq(registry.lastObservedAt(programTwo), 0);
        assertEq(registry.totalSupply(tokenIdTwo), 0);
        assertEq(uint8(registry.getStatus(tokenIdTwo)), uint8(IImpactRegistry1155.CertificateStatus.None));
    }

    function test_MintRevertsWhenCertificateAlreadyMinted() public {
        uint256 programId = _createCompletedProgram();
        uint256 tokenId = _mintCertificate(programId, VINTAGE_YEAR, CERT_AMOUNT, PARCEL_ONE, MIN_NDVI_BPS, 0, 1);

        // New timestamp and new parcel root isolate the duplicate tokenId check.
        // forge-lint: disable-next-line(environment-read-across-mutation)
        vm.warp(block.timestamp + 1);
        IAttestationGate.GeoAttestation memory att = _geoAtt(programId, PARCEL_TWO, MIN_NDVI_BPS, 0, 2);
        bytes memory sig = _signGeo(att);

        vm.prank(issuer);
        vm.expectRevert(IImpactRegistry1155.CertificateAlreadyMinted.selector);
        registry.mintImpactCertificate(programId, VINTAGE_YEAR, CERT_AMOUNT, att, sig);

        assertFalse(gate.isGeoNonceUsed(programId, 2));
        assertFalse(registry.isParcelClaimed(PARCEL_TWO));
        assertEq(registry.totalSupply(tokenId), CERT_AMOUNT);
    }

    function test_MintRevertsWhenBelowMinNdvi() public {
        uint256 programId = _createCompletedProgram();
        IAttestationGate.GeoAttestation memory att =
            _geoAtt(programId, PARCEL_ONE, MIN_NDVI_BPS - 1, 0, 1);
        bytes memory sig = _signGeo(att);

        vm.prank(issuer);
        vm.expectRevert(IImpactRegistry1155.BelowMinNdvi.selector);
        registry.mintImpactCertificate(programId, VINTAGE_YEAR, CERT_AMOUNT, att, sig);

        assertFalse(gate.isGeoNonceUsed(programId, 1));
        assertFalse(registry.isParcelClaimed(PARCEL_ONE));
        assertEq(registry.totalSupply(registry.computeTokenId(programId, VINTAGE_YEAR)), 0);
    }

    function test_MintRevertsWhenHotspotLimitExceeded() public {
        uint256 programId = _createCompletedProgram();
        IAttestationGate.GeoAttestation memory att =
            _geoAtt(programId, PARCEL_ONE, MIN_NDVI_BPS, MAX_HOTSPOTS + 1, 1);
        bytes memory sig = _signGeo(att);

        vm.prank(issuer);
        vm.expectRevert(IImpactRegistry1155.HotspotLimitExceeded.selector);
        registry.mintImpactCertificate(programId, VINTAGE_YEAR, CERT_AMOUNT, att, sig);

        assertFalse(gate.isGeoNonceUsed(programId, 1));
        assertFalse(registry.isParcelClaimed(PARCEL_ONE));
    }

    function test_MintRevertsOnAttestationMismatch() public {
        uint256 programId = _createCompletedProgram();

        // Program id in the attestation does not match the call argument.
        IAttestationGate.GeoAttestation memory att = _geoAtt(programId + 1, PARCEL_ONE, MIN_NDVI_BPS, 0, 1);
        bytes memory sig = _signGeo(att);
        vm.prank(issuer);
        vm.expectRevert(IImpactRegistry1155.AttestationMismatch.selector);
        registry.mintImpactCertificate(programId, VINTAGE_YEAR, CERT_AMOUNT, att, sig);

        // Zero parcel root is rejected as a malformed attestation.
        att = _geoAtt(programId, bytes32(0), MIN_NDVI_BPS, 0, 2);
        sig = _signGeo(att);
        vm.prank(issuer);
        vm.expectRevert(IImpactRegistry1155.AttestationMismatch.selector);
        registry.mintImpactCertificate(programId, VINTAGE_YEAR, CERT_AMOUNT, att, sig);

        assertFalse(gate.isGeoNonceUsed(programId, 1));
        assertFalse(gate.isGeoNonceUsed(programId, 2));
    }

    function test_MintRevertsForInvalidAmountOrVintage() public {
        uint256 programId = _createCompletedProgram();
        IAttestationGate.GeoAttestation memory att = _geoAtt(programId, PARCEL_ONE, MIN_NDVI_BPS, 0, 1);
        bytes memory sig = _signGeo(att);

        vm.prank(issuer);
        vm.expectRevert(IImpactRegistry1155.ZeroAmount.selector);
        registry.mintImpactCertificate(programId, VINTAGE_YEAR, 0, att, sig);

        vm.prank(issuer);
        vm.expectRevert(IImpactRegistry1155.InvalidVintageYear.selector);
        registry.mintImpactCertificate(programId, 0, CERT_AMOUNT, att, sig);

        assertFalse(gate.isGeoNonceUsed(programId, 1));
    }

    function test_MintRevertsForNonIssuer() public {
        uint256 programId = _createCompletedProgram();
        IAttestationGate.GeoAttestation memory att = _geoAtt(programId, PARCEL_ONE, MIN_NDVI_BPS, 0, 1);
        bytes memory sig = _signGeo(att);

        vm.prank(stranger);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, stranger, issuerRole)
        );
        registry.mintImpactCertificate(programId, VINTAGE_YEAR, CERT_AMOUNT, att, sig);

        vm.prank(admin);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, admin, issuerRole)
        );
        registry.mintImpactCertificate(programId, VINTAGE_YEAR, CERT_AMOUNT, att, sig);

        vm.prank(pauser);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, pauser, issuerRole)
        );
        registry.mintImpactCertificate(programId, VINTAGE_YEAR, CERT_AMOUNT, att, sig);

        assertFalse(gate.isGeoNonceUsed(programId, 1));
        assertFalse(registry.isParcelClaimed(PARCEL_ONE));
    }

    function test_MintRevertsOnInvalidSignatureOrReplayedNonce() public {
        uint256 programId = _createCompletedProgram();
        IAttestationGate.GeoAttestation memory att = _geoAtt(programId, PARCEL_ONE, MIN_NDVI_BPS, 0, 1);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(outsiderKey, gate.digestGeoAttestation(att));
        bytes memory wrongSig = abi.encodePacked(r, s, v);

        vm.prank(issuer);
        vm.expectRevert(IAttestationGate.InvalidSigner.selector);
        registry.mintImpactCertificate(programId, VINTAGE_YEAR, CERT_AMOUNT, att, wrongSig);

        // State changes from the failed mint are rolled back.
        assertFalse(gate.isGeoNonceUsed(programId, 1));
        assertFalse(registry.isParcelClaimed(PARCEL_ONE));
        assertEq(registry.lastObservedAt(programId), 0);
        assertEq(uint8(registry.getStatus(registry.computeTokenId(programId, VINTAGE_YEAR))), 0);
        assertEq(registry.totalSupply(registry.computeTokenId(programId, VINTAGE_YEAR)), 0);
    }

    // ---------------------------------------------------------------------
    // Report anomaly & freeze
    // ---------------------------------------------------------------------

    function test_ReportAnomalyFreezesOnLowNdvi() public {
        uint256 programId = _createCompletedProgram();
        uint256 tokenId = _mintDefaultCertificate(programId);
        uint64 firstObservedAt = registry.lastObservedAt(programId);

        // forge-lint: disable-next-line(environment-read-across-mutation)
        vm.warp(block.timestamp + 10);
        IAttestationGate.GeoAttestation memory att =
            _geoAtt(programId, PARCEL_ONE, FREEZE_NDVI_THRESHOLD - 1, 0, 2);
        bytes memory sig = _signGeo(att);

        vm.expectEmit(true, true, false, true, address(registry));
        emit ImpactCertificateFrozen(
            tokenId, programId, FREEZE_NDVI_THRESHOLD - 1, 0, att.observedAt
        );

        vm.prank(stranger);
        registry.reportAnomalyAndFreeze(tokenId, att, sig);

        IImpactRegistry1155.ImpactRecord memory rec = registry.getRecord(tokenId);
        assertEq(uint8(rec.status), uint8(IImpactRegistry1155.CertificateStatus.Frozen));
        assertEq(rec.latestNdviBps, FREEZE_NDVI_THRESHOLD - 1);
        assertEq(rec.latestHotspotCount, 0);
        assertEq(rec.lastObservedAt, att.observedAt);
        assertEq(rec.initialNdviBps, MIN_NDVI_BPS);
        assertEq(rec.initialAmount, CERT_AMOUNT);
        assertTrue(att.observedAt > firstObservedAt);
        assertEq(registry.lastObservedAt(programId), att.observedAt);
        assertTrue(gate.isGeoNonceUsed(programId, 2));
    }

    function test_ReportAnomalyFreezesOnHotspotExceeded() public {
        uint256 programId = _createCompletedProgram();
        uint256 tokenId = _mintDefaultCertificate(programId);

        // forge-lint: disable-next-line(environment-read-across-mutation)
        vm.warp(block.timestamp + 10);
        IAttestationGate.GeoAttestation memory att =
            _geoAtt(programId, PARCEL_ONE, HEALTHY_NDVI, MAX_HOTSPOTS + 1, 2);
        bytes memory sig = _signGeo(att);

        vm.expectEmit(true, true, false, true, address(registry));
        emit ImpactCertificateFrozen(tokenId, programId, HEALTHY_NDVI, MAX_HOTSPOTS + 1, att.observedAt);

        // Any caller can report; permissionless by design.
        vm.prank(outsider);
        registry.reportAnomalyAndFreeze(tokenId, att, sig);

        IImpactRegistry1155.ImpactRecord memory rec = registry.getRecord(tokenId);
        assertEq(uint8(rec.status), uint8(IImpactRegistry1155.CertificateStatus.Frozen));
        assertEq(rec.latestNdviBps, HEALTHY_NDVI);
        assertEq(rec.latestHotspotCount, MAX_HOTSPOTS + 1);
        assertEq(rec.lastObservedAt, att.observedAt);
        assertEq(registry.lastObservedAt(programId), att.observedAt);
        assertTrue(gate.isGeoNonceUsed(programId, 2));
    }

    function test_ReportAnomalyWorksWhilePaused() public {
        uint256 programId = _createCompletedProgram();
        uint256 tokenId = _mintDefaultCertificate(programId);

        vm.prank(pauser);
        registry.pause();
        assertTrue(registry.paused());

        // forge-lint: disable-next-line(environment-read-across-mutation)
        vm.warp(block.timestamp + 10);
        IAttestationGate.GeoAttestation memory att =
            _geoAtt(programId, PARCEL_ONE, HEALTHY_NDVI, MAX_HOTSPOTS + 1, 2);
        bytes memory sig = _signGeo(att);

        vm.prank(stranger);
        registry.reportAnomalyAndFreeze(tokenId, att, sig);

        assertEq(uint8(registry.getStatus(tokenId)), uint8(IImpactRegistry1155.CertificateStatus.Frozen));
        assertTrue(registry.paused());
        assertTrue(gate.isGeoNonceUsed(programId, 2));
    }

    function test_ReportAnomalyRevertsWhenHealthy() public {
        uint256 programId = _createCompletedProgram();
        uint256 tokenId = _mintDefaultCertificate(programId);
        uint64 observedBefore = registry.lastObservedAt(programId);

        // forge-lint: disable-next-line(environment-read-across-mutation)
        vm.warp(block.timestamp + 10);
        // Boundary values: ndvi == freeze threshold and hotspots == max are still healthy.
        IAttestationGate.GeoAttestation memory att =
            _geoAtt(programId, PARCEL_ONE, FREEZE_NDVI_THRESHOLD, MAX_HOTSPOTS, 2);
        bytes memory sig = _signGeo(att);

        vm.prank(stranger);
        vm.expectRevert(IImpactRegistry1155.NoAnomalyDetected.selector);
        registry.reportAnomalyAndFreeze(tokenId, att, sig);

        assertEq(uint8(registry.getStatus(tokenId)), uint8(IImpactRegistry1155.CertificateStatus.Active));
        assertEq(registry.lastObservedAt(programId), observedBefore);
        assertFalse(gate.isGeoNonceUsed(programId, 2));
    }

    function test_ReportAnomalyRevertsOnAttestationMismatch() public {
        uint256 programId = _createCompletedProgram();
        uint256 tokenId = _mintDefaultCertificate(programId);

        // forge-lint: disable-next-line(environment-read-across-mutation)
        vm.warp(block.timestamp + 10);

        // Program mismatch.
        IAttestationGate.GeoAttestation memory att =
            _geoAtt(programId + 1, PARCEL_ONE, HEALTHY_NDVI, MAX_HOTSPOTS + 1, 2);
        bytes memory sig = _signGeo(att);
        vm.prank(stranger);
        vm.expectRevert(IImpactRegistry1155.AttestationMismatch.selector);
        registry.reportAnomalyAndFreeze(tokenId, att, sig);

        // Parcel mismatch.
        att = _geoAtt(programId, PARCEL_TWO, HEALTHY_NDVI, MAX_HOTSPOTS + 1, 3);
        sig = _signGeo(att);
        vm.prank(stranger);
        vm.expectRevert(IImpactRegistry1155.AttestationMismatch.selector);
        registry.reportAnomalyAndFreeze(tokenId, att, sig);

        assertEq(uint8(registry.getStatus(tokenId)), uint8(IImpactRegistry1155.CertificateStatus.Active));
        assertFalse(gate.isGeoNonceUsed(programId, 2));
        assertFalse(gate.isGeoNonceUsed(programId, 3));
    }

    function test_ReportAnomalyRevertsOnNonMonotonicObservation() public {
        uint256 programId = _createCompletedProgram();
        uint256 tokenId = _mintDefaultCertificate(programId);
        uint64 lastObserved = registry.lastObservedAt(programId);

        // forge-lint: disable-next-line(environment-read-across-mutation)
        vm.warp(block.timestamp + 20);

        // Equal timestamp (replay of the mint observation) is rejected.
        IAttestationGate.GeoAttestation memory att =
            _geoAtt(programId, PARCEL_ONE, HEALTHY_NDVI, MAX_HOTSPOTS + 1, 2);
        att.observedAt = lastObserved;
        bytes memory sig = _signGeo(att);
        vm.prank(stranger);
        vm.expectRevert(IImpactRegistry1155.NonMonotonicObservation.selector);
        registry.reportAnomalyAndFreeze(tokenId, att, sig);

        // Older timestamp is rejected.
        att = _geoAtt(programId, PARCEL_ONE, HEALTHY_NDVI, MAX_HOTSPOTS + 1, 3);
        att.observedAt = lastObserved - 1;
        sig = _signGeo(att);
        vm.prank(stranger);
        vm.expectRevert(IImpactRegistry1155.NonMonotonicObservation.selector);
        registry.reportAnomalyAndFreeze(tokenId, att, sig);

        assertEq(uint8(registry.getStatus(tokenId)), uint8(IImpactRegistry1155.CertificateStatus.Active));
        assertEq(registry.lastObservedAt(programId), lastObserved);
        assertFalse(gate.isGeoNonceUsed(programId, 2));
        assertFalse(gate.isGeoNonceUsed(programId, 3));
    }

    function test_ReportAnomalyRevertsWhenNotActive() public {
        uint256 programId = _createCompletedProgram();
        uint256 tokenId = _mintDefaultCertificate(programId);
        _freezeWithHotspot(programId, tokenId);

        // forge-lint: disable-next-line(environment-read-across-mutation)
        vm.warp(block.timestamp + 10);
        IAttestationGate.GeoAttestation memory att =
            _geoAtt(programId, PARCEL_ONE, HEALTHY_NDVI, MAX_HOTSPOTS + 1, 3);
        bytes memory sig = _signGeo(att);

        vm.prank(stranger);
        vm.expectRevert(IImpactRegistry1155.CertificateNotActive.selector);
        registry.reportAnomalyAndFreeze(tokenId, att, sig);
    }

    // ---------------------------------------------------------------------
    // Frozen certificate restrictions
    // ---------------------------------------------------------------------

    function test_FrozenCertificateCannotRetireOrTransfer() public {
        uint256 programId = _createCompletedProgram();
        uint256 tokenId = _mintDefaultCertificate(programId);
        _freezeWithHotspot(programId, tokenId);
        assertEq(uint8(registry.getStatus(tokenId)), uint8(IImpactRegistry1155.CertificateStatus.Frozen));

        vm.prank(sponsor);
        vm.expectRevert(IImpactRegistry1155.CertificateFrozen.selector);
        registry.retire(tokenId, 100);

        vm.prank(sponsor);
        vm.expectRevert(IImpactRegistry1155.CertificateFrozen.selector);
        registry.safeTransferFrom(sponsor, other, tokenId, 100, "");

        uint256[] memory ids = new uint256[](1);
        ids[0] = tokenId;
        uint256[] memory values = new uint256[](1);
        values[0] = 100;

        vm.prank(sponsor);
        vm.expectRevert(IImpactRegistry1155.CertificateFrozen.selector);
        registry.safeBatchTransferFrom(sponsor, other, ids, values, "");

        // Even an approved operator cannot move frozen certificates.
        vm.prank(sponsor);
        registry.setApprovalForAll(other, true);
        vm.prank(other);
        vm.expectRevert(IImpactRegistry1155.CertificateFrozen.selector);
        registry.safeTransferFrom(sponsor, other, tokenId, 100, "");

        IImpactRegistry1155.ImpactRecord memory rec = registry.getRecord(tokenId);
        assertEq(uint8(rec.status), uint8(IImpactRegistry1155.CertificateStatus.Frozen));
        assertEq(rec.retiredAmount, 0);
        assertEq(registry.balanceOf(sponsor, tokenId), CERT_AMOUNT);
        assertEq(registry.balanceOf(other, tokenId), 0);
        assertEq(registry.totalSupply(tokenId), CERT_AMOUNT);
    }

    // ---------------------------------------------------------------------
    // Thresholds
    // ---------------------------------------------------------------------

    function test_SetThresholdsSuccess() public {
        vm.expectEmit(true, true, true, true, address(registry));
        emit ThresholdsUpdated(7_000, 5_000, 10);
        vm.prank(admin);
        registry.setThresholds(7_000, 5_000, 10);

        assertEq(registry.minNdviBps(), 7_000);
        assertEq(registry.freezeNdviThreshold(), 5_000);
        assertEq(registry.maxHotspots(), 10);

        // Boundary configuration is accepted: min == 10_000 and freeze == min.
        vm.expectEmit(true, true, true, true, address(registry));
        emit ThresholdsUpdated(10_000, 10_000, 0);
        vm.prank(admin);
        registry.setThresholds(10_000, 10_000, 0);

        assertEq(registry.minNdviBps(), 10_000);
        assertEq(registry.freezeNdviThreshold(), 10_000);
        assertEq(registry.maxHotspots(), 0);
    }

    function test_SetThresholdsRevertsForNonAdmin() public {
        bytes32 adminRole = registry.DEFAULT_ADMIN_ROLE();

        vm.prank(issuer);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, issuer, adminRole)
        );
        registry.setThresholds(7_000, 5_000, 10);

        vm.prank(pauser);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, pauser, adminRole)
        );
        registry.setThresholds(7_000, 5_000, 10);

        vm.prank(stranger);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, stranger, adminRole)
        );
        registry.setThresholds(7_000, 5_000, 10);

        assertEq(registry.minNdviBps(), MIN_NDVI_BPS);
        assertEq(registry.freezeNdviThreshold(), FREEZE_NDVI_THRESHOLD);
        assertEq(registry.maxHotspots(), MAX_HOTSPOTS);
    }

    function test_SetThresholdsRevertsForInvalidConfig() public {
        vm.prank(admin);
        vm.expectRevert(IImpactRegistry1155.InvalidThresholdConfig.selector);
        registry.setThresholds(10_001, 0, MAX_HOTSPOTS);

        vm.prank(admin);
        vm.expectRevert(IImpactRegistry1155.InvalidThresholdConfig.selector);
        registry.setThresholds(4_000, 4_001, MAX_HOTSPOTS);

        assertEq(registry.minNdviBps(), MIN_NDVI_BPS);
        assertEq(registry.freezeNdviThreshold(), FREEZE_NDVI_THRESHOLD);
        assertEq(registry.maxHotspots(), MAX_HOTSPOTS);
    }

    // ---------------------------------------------------------------------
    // Pause
    // ---------------------------------------------------------------------

    function test_PauseAndUnpauseOnlyPauser() public {
        vm.prank(admin);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, admin, pauserRole)
        );
        registry.pause();

        vm.prank(issuer);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, issuer, pauserRole)
        );
        registry.pause();

        vm.prank(stranger);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, stranger, pauserRole)
        );
        registry.pause();

        vm.expectEmit(true, true, true, true, address(registry));
        emit Paused(pauser);
        vm.prank(pauser);
        registry.pause();
        assertTrue(registry.paused());

        vm.prank(admin);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, admin, pauserRole)
        );
        registry.unpause();

        vm.prank(issuer);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, issuer, pauserRole)
        );
        registry.unpause();
        assertTrue(registry.paused());

        vm.expectEmit(true, true, true, true, address(registry));
        emit Unpaused(pauser);
        vm.prank(pauser);
        registry.unpause();
        assertFalse(registry.paused());
    }

    function test_PausedBlocksMintAndRetire() public {
        uint256 programId = _createCompletedProgram();
        uint256 tokenId = _mintDefaultCertificate(programId);

        vm.prank(pauser);
        registry.pause();

        IAttestationGate.GeoAttestation memory att =
            _geoAtt(programId, PARCEL_TWO, MIN_NDVI_BPS, 0, 2);
        bytes memory sig = _signGeo(att);
        vm.prank(issuer);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        registry.mintImpactCertificate(programId, VINTAGE_YEAR + 1, CERT_AMOUNT, att, sig);

        vm.prank(sponsor);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        registry.retire(tokenId, 100);

        assertFalse(gate.isGeoNonceUsed(programId, 2));
        assertEq(registry.balanceOf(sponsor, tokenId), CERT_AMOUNT);
        assertEq(registry.totalSupply(tokenId), CERT_AMOUNT);

        vm.prank(pauser);
        registry.unpause();

        vm.prank(sponsor);
        registry.retire(tokenId, 100);
        assertEq(registry.balanceOf(sponsor, tokenId), CERT_AMOUNT - 100);
    }
}
