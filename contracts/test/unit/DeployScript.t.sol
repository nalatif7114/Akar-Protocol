// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import { Test } from "forge-std/Test.sol";
import { MockIDRX } from "../../src/mocks/MockIDRX.sol";
import { BeneficiarySBT } from "../../src/BeneficiarySBT.sol";
import { AttestationGate } from "../../src/AttestationGate.sol";
import { GreenCSRVault } from "../../src/GreenCSRVault.sol";
import { ImpactRegistry1155 } from "../../src/ImpactRegistry1155.sol";
import { Deploy } from "../../script/Deploy.s.sol";

contract DeployScriptTest is Test {
    Deploy internal deployScript;
    Deploy.Deployment internal deployment;

    address internal verifier = makeAddr("deploy.verifier");
    address internal nlpAuditor = makeAddr("deploy.nlpAuditor");
    address internal geoOracle = makeAddr("deploy.geoOracle");
    address internal reviewer = makeAddr("deploy.reviewer");
    address internal pauser = makeAddr("deploy.pauser");
    address internal issuer = makeAddr("deploy.issuer");

    uint256 internal constant MAX_ORACLE_AGE = 7 days;
    uint16 internal constant MIN_NDVI_BPS = 5_000;
    uint16 internal constant FREEZE_NDVI_BPS = 3_500;
    uint16 internal constant MAX_HOTSPOTS = 2;
    string internal constant IMPACT_BASE_URI = "https://example.invalid/impact/{id}.json";

    function setUp() public {
        deployScript = new Deploy();
        Deploy.DeployParams memory params = Deploy.DeployParams({
            admin: address(deployScript),
            verifier: verifier,
            nlpAuditor: nlpAuditor,
            geoOracle: geoOracle,
            reviewer: reviewer,
            pauser: pauser,
            issuer: issuer,
            maxOracleAge: MAX_ORACLE_AGE,
            minNdviBps: MIN_NDVI_BPS,
            freezeNdviThreshold: FREEZE_NDVI_BPS,
            maxHotspots: MAX_HOTSPOTS,
            impactBaseUri: IMPACT_BASE_URI
        });
        deployment = deployScript.deploy(params);
    }

    function test_DeploymentAddressesAreNonZero() public view {
        assertTrue(deployment.token != address(0), "token");
        assertTrue(deployment.sbt != address(0), "sbt");
        assertTrue(deployment.gate != address(0), "gate");
        assertTrue(deployment.vault != address(0), "vault");
        assertTrue(deployment.registry != address(0), "registry");

        assertGt(deployment.token.code.length, 0, "token code");
        assertGt(deployment.sbt.code.length, 0, "sbt code");
        assertGt(deployment.gate.code.length, 0, "gate code");
        assertGt(deployment.vault.code.length, 0, "vault code");
        assertGt(deployment.registry.code.length, 0, "registry code");
    }

    function test_WiringAndConfiguration() public view {
        MockIDRX token = MockIDRX(deployment.token);
        AttestationGate gate = AttestationGate(deployment.gate);
        GreenCSRVault vault = GreenCSRVault(deployment.vault);
        ImpactRegistry1155 registry = ImpactRegistry1155(deployment.registry);

        assertEq(token.owner(), address(deployScript), "token owner");
        assertEq(token.decimals(), 6, "token decimals");
        assertEq(address(vault.settlementToken()), deployment.token, "vault token");
        assertEq(address(vault.beneficiarySBT()), deployment.sbt, "vault sbt");
        assertEq(address(vault.attestationGate()), deployment.gate, "vault gate");
        assertEq(address(registry.greenCSRVault()), deployment.vault, "registry vault");
        assertEq(address(registry.attestationGate()), deployment.gate, "registry gate");

        assertEq(gate.maxOracleAge(), MAX_ORACLE_AGE, "max oracle age");
        assertEq(registry.minNdviBps(), MIN_NDVI_BPS, "min ndvi");
        assertEq(registry.freezeNdviThreshold(), FREEZE_NDVI_BPS, "freeze ndvi");
        assertEq(registry.maxHotspots(), MAX_HOTSPOTS, "max hotspots");
    }

    function test_AllRolesGrantedExplicitly() public view {
        BeneficiarySBT sbt = BeneficiarySBT(deployment.sbt);
        AttestationGate gate = AttestationGate(deployment.gate);
        GreenCSRVault vault = GreenCSRVault(deployment.vault);
        ImpactRegistry1155 registry = ImpactRegistry1155(deployment.registry);

        assertTrue(sbt.hasRole(sbt.VERIFIER_ROLE(), verifier), "sbt verifier");
        assertTrue(sbt.hasRole(sbt.DEFAULT_ADMIN_ROLE(), address(deployScript)), "sbt admin");

        assertTrue(gate.hasRole(gate.NLP_AUDITOR_ROLE(), nlpAuditor), "nlp auditor");
        assertTrue(gate.hasRole(gate.GEO_ORACLE_ROLE(), geoOracle), "geo oracle");
        assertTrue(gate.hasRole(gate.CONSUMER_ROLE(), deployment.vault), "gate consumer vault");
        assertTrue(gate.hasRole(gate.CONSUMER_ROLE(), deployment.registry), "gate consumer registry");
        assertTrue(gate.hasRole(gate.DEFAULT_ADMIN_ROLE(), address(deployScript)), "gate admin");

        assertTrue(vault.hasRole(vault.REVIEWER_ROLE(), reviewer), "vault reviewer");
        assertTrue(vault.hasRole(vault.PAUSER_ROLE(), pauser), "vault pauser");
        assertTrue(vault.hasRole(vault.DEFAULT_ADMIN_ROLE(), address(deployScript)), "vault admin");

        assertTrue(registry.hasRole(registry.ISSUER_ROLE(), issuer), "registry issuer");
        assertTrue(registry.hasRole(registry.PAUSER_ROLE(), pauser), "registry pauser");
        assertTrue(registry.hasRole(registry.DEFAULT_ADMIN_ROLE(), address(deployScript)), "registry admin");

        assertFalse(gate.hasRole(gate.CONSUMER_ROLE(), verifier), "unexpected consumer");
        assertFalse(vault.hasRole(vault.REVIEWER_ROLE(), issuer), "unexpected reviewer");
    }

    function test_DomainSeparatorIsValid() public view {
        AttestationGate gate = AttestationGate(deployment.gate);
        bytes32 separator = gate.domainSeparator();
        assertTrue(separator != bytes32(0), "domain separator non-zero");

        bytes32 expected = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes("AkarProtocolGate")),
                keccak256(bytes("1")),
                block.chainid,
                deployment.gate
            )
        );
        assertEq(separator, expected, "domain separator matches EIP-712");
    }
}
