// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import { Test } from "forge-std/Test.sol";
import { IAccessControl } from "@openzeppelin/contracts/access/IAccessControl.sol";
import { ECDSA } from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import { AttestationGate } from "../../src/AttestationGate.sol";
import { IAttestationGate } from "../../src/interfaces/IAttestationGate.sol";

contract AttestationGateTest is Test {
    AttestationGate internal gate;

    address internal admin = makeAddr("admin");
    address internal consumer = makeAddr("consumer");
    address internal nlpAuditor;
    uint256 internal nlpAuditorKey;
    address internal geoOracle;
    uint256 internal geoOracleKey;
    address internal stranger;
    uint256 internal strangerKey;

    bytes32 internal adminRole;
    bytes32 internal nlpRole;
    bytes32 internal geoRole;
    bytes32 internal consumerRole;

    uint256 internal constant MAX_ORACLE_AGE = 1 hours;
    uint256 internal constant PROGRAM_ID = 1;
    uint256 internal constant MILESTONE_ID = 42;
    uint256 internal constant NOW = 1_000_000;
    uint256 internal constant SECP256K1_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;

    event LpjAttestationConsumed(
        uint256 indexed programId,
        uint256 indexed milestoneId,
        bytes32 reportHash,
        uint16 riskScore,
        uint256 nonce,
        address indexed signer
    );

    event GeoAttestationConsumed(
        uint256 indexed programId,
        bytes32 parcelRoot,
        uint16 ndviBps,
        uint16 hotspotCount,
        uint64 observedAt,
        uint256 nonce,
        address indexed signer
    );

    event MaxOracleAgeUpdated(uint256 oldMaxOracleAge, uint256 newMaxOracleAge);

    function setUp() public {
        vm.warp(NOW);

        (nlpAuditor, nlpAuditorKey) = makeAddrAndKey("nlpAuditor");
        (geoOracle, geoOracleKey) = makeAddrAndKey("geoOracle");
        (stranger, strangerKey) = makeAddrAndKey("stranger");

        gate = new AttestationGate(admin, MAX_ORACLE_AGE);

        adminRole = gate.DEFAULT_ADMIN_ROLE();
        nlpRole = gate.NLP_AUDITOR_ROLE();
        geoRole = gate.GEO_ORACLE_ROLE();
        consumerRole = gate.CONSUMER_ROLE();

        vm.startPrank(admin);
        gate.grantRole(nlpRole, nlpAuditor);
        gate.grantRole(geoRole, geoOracle);
        gate.grantRole(consumerRole, consumer);
        vm.stopPrank();
    }

    // ---------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------

    function _lpj() internal view returns (IAttestationGate.LpjAttestation memory) {
        return IAttestationGate.LpjAttestation({
            programId: PROGRAM_ID,
            milestoneId: MILESTONE_ID,
            reportHash: keccak256("report-hash-1"),
            riskScore: 25,
            nonce: 1,
            deadline: block.timestamp + 1 days
        });
    }

    function _geo() internal view returns (IAttestationGate.GeoAttestation memory) {
        return IAttestationGate.GeoAttestation({
            programId: PROGRAM_ID,
            parcelRoot: keccak256("parcel-root-1"),
            ndviBps: 7_500,
            hotspotCount: 2,
            observedAt: uint64(block.timestamp - 10 minutes),
            nonce: 1,
            deadline: block.timestamp + 1 days
        });
    }

    function _signLpj(IAttestationGate.LpjAttestation memory att, uint256 key)
        internal
        view
        returns (bytes memory signature)
    {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, gate.digestLpjAttestation(att));
        signature = abi.encodePacked(r, s, v);
    }

    function _signGeo(IAttestationGate.GeoAttestation memory att, uint256 key)
        internal
        view
        returns (bytes memory signature)
    {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, gate.digestGeoAttestation(att));
        signature = abi.encodePacked(r, s, v);
    }

    function _consumeLpj(IAttestationGate.LpjAttestation memory att, bytes memory signature)
        internal
        returns (address)
    {
        vm.prank(consumer);
        return gate.consumeLpjAttestation(att, signature);
    }

    function _consumeGeo(IAttestationGate.GeoAttestation memory att, bytes memory signature)
        internal
        returns (address)
    {
        vm.prank(consumer);
        return gate.consumeGeoAttestation(att, signature);
    }

    // ---------------------------------------------------------------------
    // Constructor & EIP-712 domain
    // ---------------------------------------------------------------------

    function test_ConstructorRevertsForZeroAdmin() public {
        vm.expectRevert(IAttestationGate.ZeroAddress.selector);
        new AttestationGate(address(0), MAX_ORACLE_AGE);
    }

    function test_ConstructorRevertsForZeroOracleAge() public {
        vm.expectRevert(IAttestationGate.InvalidOracleAge.selector);
        new AttestationGate(admin, 0);
    }

    function test_ConstructorState() public view {
        assertEq(gate.maxOracleAge(), MAX_ORACLE_AGE);
        assertTrue(gate.hasRole(adminRole, admin));
        assertFalse(gate.hasRole(nlpRole, admin));
        assertFalse(gate.hasRole(geoRole, admin));
        assertFalse(gate.hasRole(consumerRole, admin));
    }

    function test_DomainSeparatorMatchesManualEncoding() public view {
        bytes32 expectedDomainSeparator = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("AkarProtocolGate"),
                keccak256("1"),
                block.chainid,
                address(gate)
            )
        );

        assertEq(gate.domainSeparator(), expectedDomainSeparator);
    }

    function test_HashAndDigestMatchManualEip712Encoding() public view {
        bytes32 domainSeparator = gate.domainSeparator();

        IAttestationGate.LpjAttestation memory lpj = _lpj();
        bytes32 lpjTypehash = keccak256(
            "LpjAttestation(uint256 programId,uint256 milestoneId,bytes32 reportHash,uint16 riskScore,uint256 nonce,uint256 deadline)"
        );
        assertEq(gate.LPJ_ATTESTATION_TYPEHASH(), lpjTypehash);

        bytes32 lpjStructHash = keccak256(
            abi.encode(
                lpjTypehash, lpj.programId, lpj.milestoneId, lpj.reportHash, lpj.riskScore, lpj.nonce, lpj.deadline
            )
        );
        assertEq(gate.hashLpjAttestation(lpj), lpjStructHash);
        assertEq(
            gate.digestLpjAttestation(lpj), keccak256(abi.encodePacked("\x19\x01", domainSeparator, lpjStructHash))
        );

        IAttestationGate.GeoAttestation memory geo = _geo();
        bytes32 geoTypehash = keccak256(
            "GeoAttestation(uint256 programId,bytes32 parcelRoot,uint16 ndviBps,uint16 hotspotCount,uint64 observedAt,uint256 nonce,uint256 deadline)"
        );
        assertEq(gate.GEO_ATTESTATION_TYPEHASH(), geoTypehash);

        bytes32 geoStructHash = keccak256(
            abi.encode(
                geoTypehash,
                geo.programId,
                geo.parcelRoot,
                geo.ndviBps,
                geo.hotspotCount,
                geo.observedAt,
                geo.nonce,
                geo.deadline
            )
        );
        assertEq(gate.hashGeoAttestation(geo), geoStructHash);
        assertEq(
            gate.digestGeoAttestation(geo), keccak256(abi.encodePacked("\x19\x01", domainSeparator, geoStructHash))
        );
    }

    // ---------------------------------------------------------------------
    // Consume: happy paths
    // ---------------------------------------------------------------------

    function test_ConsumeLpjSuccess() public {
        IAttestationGate.LpjAttestation memory att = _lpj();
        bytes memory signature = _signLpj(att, nlpAuditorKey);

        vm.expectEmit(true, true, true, true, address(gate));
        emit LpjAttestationConsumed(
            att.programId, att.milestoneId, att.reportHash, att.riskScore, att.nonce, nlpAuditor
        );

        address signer = _consumeLpj(att, signature);

        assertEq(signer, nlpAuditor);
        assertTrue(gate.isLpjNonceUsed(PROGRAM_ID, att.nonce));
        assertFalse(gate.isGeoNonceUsed(PROGRAM_ID, att.nonce));
    }

    function test_ConsumeGeoSuccess() public {
        IAttestationGate.GeoAttestation memory att = _geo();
        bytes memory signature = _signGeo(att, geoOracleKey);

        vm.expectEmit(true, true, true, true, address(gate));
        emit GeoAttestationConsumed(
            att.programId, att.parcelRoot, att.ndviBps, att.hotspotCount, att.observedAt, att.nonce, geoOracle
        );

        address signer = _consumeGeo(att, signature);

        assertEq(signer, geoOracle);
        assertTrue(gate.isGeoNonceUsed(PROGRAM_ID, att.nonce));
        assertFalse(gate.isLpjNonceUsed(PROGRAM_ID, att.nonce));
    }

    // ---------------------------------------------------------------------
    // Consume: signer / role checks
    // ---------------------------------------------------------------------

    function test_LpjSignedByGeoOracleReverts() public {
        IAttestationGate.LpjAttestation memory att = _lpj();
        bytes memory signature = _signLpj(att, geoOracleKey);

        vm.expectRevert(IAttestationGate.InvalidSigner.selector);
        _consumeLpj(att, signature);

        assertFalse(gate.isLpjNonceUsed(PROGRAM_ID, att.nonce));
    }

    function test_LpjSignedByStrangerReverts() public {
        IAttestationGate.LpjAttestation memory att = _lpj();
        bytes memory signature = _signLpj(att, strangerKey);

        vm.expectRevert(IAttestationGate.InvalidSigner.selector);
        _consumeLpj(att, signature);

        assertFalse(gate.isLpjNonceUsed(PROGRAM_ID, att.nonce));
    }

    function test_GeoSignedByNlpAuditorReverts() public {
        IAttestationGate.GeoAttestation memory att = _geo();
        bytes memory signature = _signGeo(att, nlpAuditorKey);

        vm.expectRevert(IAttestationGate.InvalidSigner.selector);
        _consumeGeo(att, signature);

        assertFalse(gate.isGeoNonceUsed(PROGRAM_ID, att.nonce));
    }

    function test_GeoSignedByStrangerReverts() public {
        IAttestationGate.GeoAttestation memory att = _geo();
        bytes memory signature = _signGeo(att, strangerKey);

        vm.expectRevert(IAttestationGate.InvalidSigner.selector);
        _consumeGeo(att, signature);

        assertFalse(gate.isGeoNonceUsed(PROGRAM_ID, att.nonce));
    }

    // ---------------------------------------------------------------------
    // Consume: tampered payloads
    // ---------------------------------------------------------------------

    function test_TamperedLpjPayloadReverts() public {
        IAttestationGate.LpjAttestation memory att = _lpj();
        bytes memory signature = _signLpj(att, nlpAuditorKey);

        att.riskScore = 26;

        vm.expectRevert(IAttestationGate.InvalidSigner.selector);
        _consumeLpj(att, signature);

        assertFalse(gate.isLpjNonceUsed(PROGRAM_ID, att.nonce));
    }

    function test_TamperedLpjMilestoneReverts() public {
        IAttestationGate.LpjAttestation memory att = _lpj();
        bytes memory signature = _signLpj(att, nlpAuditorKey);

        att.milestoneId = MILESTONE_ID + 1;

        vm.expectRevert(IAttestationGate.InvalidSigner.selector);
        _consumeLpj(att, signature);
    }

    function test_TamperedGeoPayloadReverts() public {
        IAttestationGate.GeoAttestation memory att = _geo();
        bytes memory signature = _signGeo(att, geoOracleKey);

        att.ndviBps = 7_501;

        vm.expectRevert(IAttestationGate.InvalidSigner.selector);
        _consumeGeo(att, signature);

        assertFalse(gate.isGeoNonceUsed(PROGRAM_ID, att.nonce));
    }

    // ---------------------------------------------------------------------
    // Replay protection & nonce namespaces
    // ---------------------------------------------------------------------

    function test_LpjReplayReverts() public {
        IAttestationGate.LpjAttestation memory att = _lpj();
        bytes memory signature = _signLpj(att, nlpAuditorKey);

        _consumeLpj(att, signature);

        vm.expectRevert(IAttestationGate.NonceAlreadyUsed.selector);
        _consumeLpj(att, signature);
    }

    function test_LpjReplayAcrossMilestonesReverts() public {
        IAttestationGate.LpjAttestation memory att = _lpj();
        _consumeLpj(att, _signLpj(att, nlpAuditorKey));

        IAttestationGate.LpjAttestation memory replay = _lpj();
        replay.milestoneId = MILESTONE_ID + 1;
        bytes memory replaySignature = _signLpj(replay, nlpAuditorKey);

        vm.expectRevert(IAttestationGate.NonceAlreadyUsed.selector);
        _consumeLpj(replay, replaySignature);

        assertFalse(gate.isLpjNonceUsed(PROGRAM_ID, 2));
    }

    function test_LpjSameNonceDifferentProgramAllowed() public {
        IAttestationGate.LpjAttestation memory first = _lpj();
        _consumeLpj(first, _signLpj(first, nlpAuditorKey));

        IAttestationGate.LpjAttestation memory second = _lpj();
        second.programId = PROGRAM_ID + 1;

        address signer = _consumeLpj(second, _signLpj(second, nlpAuditorKey));

        assertEq(signer, nlpAuditor);
        assertTrue(gate.isLpjNonceUsed(PROGRAM_ID, first.nonce));
        assertTrue(gate.isLpjNonceUsed(PROGRAM_ID + 1, second.nonce));
    }

    function test_GeoReplayReverts() public {
        IAttestationGate.GeoAttestation memory att = _geo();
        bytes memory signature = _signGeo(att, geoOracleKey);

        _consumeGeo(att, signature);

        vm.expectRevert(IAttestationGate.NonceAlreadyUsed.selector);
        _consumeGeo(att, signature);
    }

    function test_GeoReplayAcrossMilestonesReverts() public {
        IAttestationGate.GeoAttestation memory att = _geo();
        _consumeGeo(att, _signGeo(att, geoOracleKey));

        IAttestationGate.GeoAttestation memory replay = _geo();
        replay.parcelRoot = keccak256("parcel-root-2");
        replay.observedAt = uint64(block.timestamp);
        bytes memory replaySignature = _signGeo(replay, geoOracleKey);

        vm.expectRevert(IAttestationGate.NonceAlreadyUsed.selector);
        _consumeGeo(replay, replaySignature);
    }

    function test_GeoSameNonceDifferentProgramAllowed() public {
        IAttestationGate.GeoAttestation memory first = _geo();
        _consumeGeo(first, _signGeo(first, geoOracleKey));

        IAttestationGate.GeoAttestation memory second = _geo();
        second.programId = PROGRAM_ID + 1;

        address signer = _consumeGeo(second, _signGeo(second, geoOracleKey));

        assertEq(signer, geoOracle);
        assertTrue(gate.isGeoNonceUsed(PROGRAM_ID, first.nonce));
        assertTrue(gate.isGeoNonceUsed(PROGRAM_ID + 1, second.nonce));
    }

    function test_LpjAndGeoNoncesAreIndependent() public {
        IAttestationGate.LpjAttestation memory lpj = _lpj();
        IAttestationGate.GeoAttestation memory geo = _geo();

        _consumeLpj(lpj, _signLpj(lpj, nlpAuditorKey));
        address geoSigner = _consumeGeo(geo, _signGeo(geo, geoOracleKey));

        assertEq(geoSigner, geoOracle);
        assertTrue(gate.isLpjNonceUsed(lpj.programId, lpj.nonce));
        assertTrue(gate.isGeoNonceUsed(geo.programId, geo.nonce));
    }

    // ---------------------------------------------------------------------
    // Consume: access control
    // ---------------------------------------------------------------------

    function test_ConsumeLpjRevertsForNonConsumer() public {
        IAttestationGate.LpjAttestation memory att = _lpj();
        bytes memory signature = _signLpj(att, nlpAuditorKey);

        vm.prank(stranger);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, stranger, consumerRole)
        );
        gate.consumeLpjAttestation(att, signature);
    }

    function test_ConsumeGeoRevertsForNonConsumer() public {
        IAttestationGate.GeoAttestation memory att = _geo();
        bytes memory signature = _signGeo(att, geoOracleKey);

        vm.prank(stranger);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, stranger, consumerRole)
        );
        gate.consumeGeoAttestation(att, signature);
    }

    function test_ConsumeRevertsForAdminWithoutConsumerRole() public {
        IAttestationGate.LpjAttestation memory lpj = _lpj();
        bytes memory lpjSignature = _signLpj(lpj, nlpAuditorKey);

        vm.prank(admin);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, admin, consumerRole)
        );
        gate.consumeLpjAttestation(lpj, lpjSignature);

        IAttestationGate.GeoAttestation memory geo = _geo();
        bytes memory geoSignature = _signGeo(geo, geoOracleKey);

        vm.prank(admin);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, admin, consumerRole)
        );
        gate.consumeGeoAttestation(geo, geoSignature);
    }

    function test_ConsumeRevertsForNlpAuditorWithoutConsumerRole() public {
        IAttestationGate.LpjAttestation memory att = _lpj();
        bytes memory signature = _signLpj(att, nlpAuditorKey);

        vm.prank(nlpAuditor);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, nlpAuditor, consumerRole)
        );
        gate.consumeLpjAttestation(att, signature);
    }

    // ---------------------------------------------------------------------
    // Validation: deadline & bounds
    // ---------------------------------------------------------------------

    function test_LpjExpiredReverts() public {
        IAttestationGate.LpjAttestation memory att = _lpj();
        att.deadline = block.timestamp - 1;
        bytes memory signature = _signLpj(att, nlpAuditorKey);

        vm.expectRevert(IAttestationGate.AttestationExpired.selector);
        _consumeLpj(att, signature);

        assertFalse(gate.isLpjNonceUsed(PROGRAM_ID, att.nonce));
    }

    function test_LpjDeadlineAtExactTimestampAllowed() public {
        IAttestationGate.LpjAttestation memory att = _lpj();
        att.deadline = block.timestamp;

        address signer = _consumeLpj(att, _signLpj(att, nlpAuditorKey));

        assertEq(signer, nlpAuditor);
        assertTrue(gate.isLpjNonceUsed(PROGRAM_ID, att.nonce));
    }

    function test_GeoExpiredReverts() public {
        IAttestationGate.GeoAttestation memory att = _geo();
        att.deadline = block.timestamp - 1;
        bytes memory signature = _signGeo(att, geoOracleKey);

        vm.expectRevert(IAttestationGate.AttestationExpired.selector);
        _consumeGeo(att, signature);

        assertFalse(gate.isGeoNonceUsed(PROGRAM_ID, att.nonce));
    }

    function test_GeoDeadlineAtExactTimestampAllowed() public {
        IAttestationGate.GeoAttestation memory att = _geo();
        att.deadline = block.timestamp;

        address signer = _consumeGeo(att, _signGeo(att, geoOracleKey));

        assertEq(signer, geoOracle);
    }

    function test_LpjRiskScoreAbove100Reverts() public {
        IAttestationGate.LpjAttestation memory att = _lpj();
        att.riskScore = 101;
        bytes memory signature = _signLpj(att, nlpAuditorKey);

        vm.expectRevert(IAttestationGate.InvalidRiskScore.selector);
        _consumeLpj(att, signature);

        assertFalse(gate.isLpjNonceUsed(PROGRAM_ID, att.nonce));
    }

    function test_LpjRiskScoreAt100Allowed() public {
        IAttestationGate.LpjAttestation memory att = _lpj();
        att.riskScore = 100;

        address signer = _consumeLpj(att, _signLpj(att, nlpAuditorKey));

        assertEq(signer, nlpAuditor);
    }

    function test_GeoNdviAbove10000Reverts() public {
        IAttestationGate.GeoAttestation memory att = _geo();
        att.ndviBps = 10_001;
        bytes memory signature = _signGeo(att, geoOracleKey);

        vm.expectRevert(IAttestationGate.InvalidNdviBps.selector);
        _consumeGeo(att, signature);

        assertFalse(gate.isGeoNonceUsed(PROGRAM_ID, att.nonce));
    }

    function test_GeoNdviAt10000Allowed() public {
        IAttestationGate.GeoAttestation memory att = _geo();
        att.ndviBps = 10_000;

        address signer = _consumeGeo(att, _signGeo(att, geoOracleKey));

        assertEq(signer, geoOracle);
    }

    // ---------------------------------------------------------------------
    // Validation: geo observation freshness
    // ---------------------------------------------------------------------

    function test_GeoFutureObservationReverts() public {
        IAttestationGate.GeoAttestation memory att = _geo();
        att.observedAt = uint64(block.timestamp + 1);
        bytes memory signature = _signGeo(att, geoOracleKey);

        vm.expectRevert(IAttestationGate.FutureObservation.selector);
        _consumeGeo(att, signature);

        assertFalse(gate.isGeoNonceUsed(PROGRAM_ID, att.nonce));
    }

    function test_GeoObservedAtNowAllowed() public {
        IAttestationGate.GeoAttestation memory att = _geo();
        att.observedAt = uint64(block.timestamp);

        address signer = _consumeGeo(att, _signGeo(att, geoOracleKey));

        assertEq(signer, geoOracle);
    }

    function test_GeoObservedAtMaxAgeAllowed() public {
        IAttestationGate.GeoAttestation memory att = _geo();
        att.observedAt = uint64(block.timestamp - MAX_ORACLE_AGE);

        address signer = _consumeGeo(att, _signGeo(att, geoOracleKey));

        assertEq(signer, geoOracle);
    }

    function test_GeoStaleObservationReverts() public {
        IAttestationGate.GeoAttestation memory att = _geo();
        att.observedAt = uint64(block.timestamp - MAX_ORACLE_AGE - 1);
        bytes memory signature = _signGeo(att, geoOracleKey);

        vm.expectRevert(IAttestationGate.StaleOracleData.selector);
        _consumeGeo(att, signature);

        assertFalse(gate.isGeoNonceUsed(PROGRAM_ID, att.nonce));
    }

    // ---------------------------------------------------------------------
    // setMaxOracleAge
    // ---------------------------------------------------------------------

    function test_SetMaxOracleAgeSuccess() public {
        uint256 newMaxOracleAge = 2 days;

        vm.expectEmit(true, true, true, true, address(gate));
        emit MaxOracleAgeUpdated(MAX_ORACLE_AGE, newMaxOracleAge);

        vm.prank(admin);
        gate.setMaxOracleAge(newMaxOracleAge);

        assertEq(gate.maxOracleAge(), newMaxOracleAge);
    }

    function test_SetMaxOracleAgeRevertsForNonAdmin() public {
        vm.prank(consumer);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, consumer, adminRole)
        );
        gate.setMaxOracleAge(2 days);

        vm.prank(nlpAuditor);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, nlpAuditor, adminRole)
        );
        gate.setMaxOracleAge(2 days);

        assertEq(gate.maxOracleAge(), MAX_ORACLE_AGE);
    }

    function test_SetMaxOracleAgeZeroReverts() public {
        vm.prank(admin);
        vm.expectRevert(IAttestationGate.InvalidOracleAge.selector);
        gate.setMaxOracleAge(0);
    }

    function test_UpdatedMaxOracleAgeAppliesToGeo() public {
        // 90 minutes old would be stale under the initial 1 hour max age.
        IAttestationGate.GeoAttestation memory att = _geo();
        att.observedAt = uint64(block.timestamp - 90 minutes);
        bytes memory signature = _signGeo(att, geoOracleKey);

        vm.expectRevert(IAttestationGate.StaleOracleData.selector);
        _consumeGeo(att, signature);

        vm.prank(admin);
        gate.setMaxOracleAge(2 hours);

        address signer = _consumeGeo(att, signature);

        assertEq(signer, geoOracle);
        assertTrue(gate.isGeoNonceUsed(PROGRAM_ID, att.nonce));
    }

    // ---------------------------------------------------------------------
    // Signature malleability
    // ---------------------------------------------------------------------

    function test_HighSSignatureReverts() public {
        IAttestationGate.LpjAttestation memory att = _lpj();

        (uint8 v, bytes32 r, bytes32 s) = vm.sign(nlpAuditorKey, gate.digestLpjAttestation(att));
        bytes32 highS = bytes32(SECP256K1_N - uint256(s));
        uint8 flippedV = v == 27 ? 28 : 27;
        bytes memory malleatedSignature = abi.encodePacked(r, highS, flippedV);

        vm.expectRevert(abi.encodeWithSelector(ECDSA.ECDSAInvalidSignatureS.selector, highS));
        _consumeLpj(att, malleatedSignature);

        assertFalse(gate.isLpjNonceUsed(PROGRAM_ID, att.nonce));
    }

    // ---------------------------------------------------------------------
    // Fuzz
    // ---------------------------------------------------------------------

    function testFuzz_ConsumeLpjValid(uint16 riskScore, uint256 nonce, uint256 programId, uint256 milestoneId) public {
        riskScore = uint16(bound(riskScore, 0, 100));

        IAttestationGate.LpjAttestation memory att = _lpj();
        att.riskScore = riskScore;
        att.nonce = nonce;
        att.programId = programId;
        att.milestoneId = milestoneId;

        address signer = _consumeLpj(att, _signLpj(att, nlpAuditorKey));

        assertEq(signer, nlpAuditor);
        assertTrue(gate.isLpjNonceUsed(programId, nonce));
    }

    function testFuzz_ConsumeGeoValid(
        uint16 ndviBps,
        uint16 hotspotCount,
        uint256 nonce,
        uint256 programId,
        uint256 age
    ) public {
        ndviBps = uint16(bound(ndviBps, 0, 10_000));
        age = bound(age, 0, MAX_ORACLE_AGE);

        IAttestationGate.GeoAttestation memory att = _geo();
        att.ndviBps = ndviBps;
        att.hotspotCount = hotspotCount;
        att.nonce = nonce;
        att.programId = programId;
        att.observedAt = uint64(block.timestamp - age);

        address signer = _consumeGeo(att, _signGeo(att, geoOracleKey));

        assertEq(signer, geoOracle);
        assertTrue(gate.isGeoNonceUsed(programId, nonce));
    }
}
