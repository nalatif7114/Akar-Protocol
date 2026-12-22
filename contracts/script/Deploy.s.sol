// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import { Script } from "forge-std/Script.sol";
import { console2 } from "forge-std/console2.sol";
import { MockIDRX } from "../src/mocks/MockIDRX.sol";
import { BeneficiarySBT } from "../src/BeneficiarySBT.sol";
import { AttestationGate } from "../src/AttestationGate.sol";
import { GreenCSRVault } from "../src/GreenCSRVault.sol";
import { ImpactRegistry1155 } from "../src/ImpactRegistry1155.sol";

/// @title Deploy
/// @notice Deterministic single-run deployment for the full Akar-Protocol stack on Anvil (31337)
///         and Base Sepolia (84532). All configuration comes from environment variables; no private
///         keys are hardcoded.
contract Deploy is Script {
    struct DeployParams {
        address admin;
        address verifier;
        address nlpAuditor;
        address geoOracle;
        address reviewer;
        address pauser;
        address issuer;
        uint256 maxOracleAge;
        uint16 minNdviBps;
        uint16 freezeNdviThreshold;
        uint16 maxHotspots;
        string impactBaseUri;
    }

    struct Deployment {
        address token;
        address sbt;
        address gate;
        address vault;
        address registry;
    }

    error InvalidAddress(string name);
    error InvalidConfigValue(string name, uint256 value);
    error InvalidStringConfig(string name);
    error AdminKeyMismatch(address admin, address signer);

    uint256 public constant DEMO_SEED_AMOUNT = 100_000e6;
    uint256 public constant DEFAULT_MAX_ORACLE_AGE = 7 days;
    uint256 public constant DEMO_MAX_ORACLE_AGE = 1 hours;
    uint256 public constant DEFAULT_MIN_NDVI_BPS = 5_000;
    uint256 public constant DEFAULT_FREEZE_NDVI_BPS = 3_500;
    uint256 public constant DEFAULT_MAX_HOTSPOTS = 2;
    string public constant DEFAULT_IMPACT_BASE_URI = "https://example.invalid/impact/{id}.json";

    /// @notice Entrypoint used by `forge script`. Reads env, broadcasts deployment, grants roles, and logs addresses.
    function run() external returns (Deployment memory deployment) {
        uint256 deployerKey = vm.envOr("DEPLOYER_PRIVATE_KEY", uint256(0));
        address deployer = deployerKey == 0 ? msg.sender : vm.addr(deployerKey);

        DeployParams memory params = loadParams(deployer);
        _validateParams(params);

        bool seedDemo = vm.envOr("SEED_DEMO", false);
        uint256 adminKey = vm.envOr("ADMIN_PRIVATE_KEY", deployerKey);
        if (adminKey != 0 && vm.addr(adminKey) != params.admin) {
            revert AdminKeyMismatch(params.admin, vm.addr(adminKey));
        }

        if (deployerKey == 0) {
            vm.startBroadcast();
        } else {
            vm.startBroadcast(deployerKey);
        }
        deployment = _deployContracts(params);
        vm.stopBroadcast();

        if (adminKey == 0) {
            if (params.admin != msg.sender) revert AdminKeyMismatch(params.admin, msg.sender);
            vm.startBroadcast();
        } else {
            vm.startBroadcast(adminKey);
        }
        _grantRoles(deployment, params);
        if (seedDemo) {
            MockIDRX(deployment.token).mint(params.admin, DEMO_SEED_AMOUNT);
        }
        vm.stopBroadcast();

        _logDeployment(params, deployment, seedDemo);
    }

    /// @notice Loads deploy parameters from environment variables with safe defaults.
    function loadParams(address deployer) public view returns (DeployParams memory params) {
        address admin = vm.envOr("ADMIN_ADDRESS", deployer);
        bool demoMode = vm.envOr("DEMO_MODE", false);
        uint256 defaultOracleAge = demoMode ? DEMO_MAX_ORACLE_AGE : DEFAULT_MAX_ORACLE_AGE;

        params.admin = admin;
        params.verifier = vm.envOr("VERIFIER_ADDRESS", admin);
        params.nlpAuditor = vm.envOr("NLP_AUDITOR_ADDRESS", admin);
        params.geoOracle = vm.envOr("GEO_ORACLE_ADDRESS", admin);
        params.reviewer = vm.envOr("REVIEWER_ADDRESS", admin);
        params.pauser = vm.envOr("PAUSER_ADDRESS", admin);
        params.issuer = vm.envOr("ISSUER_ADDRESS", admin);
        params.maxOracleAge = vm.envOr("MAX_ORACLE_AGE", defaultOracleAge);
        params.minNdviBps = _envUint16("MIN_NDVI_BPS", DEFAULT_MIN_NDVI_BPS);
        params.freezeNdviThreshold = _envUint16("FREEZE_NDVI_BPS", DEFAULT_FREEZE_NDVI_BPS);
        params.maxHotspots = _envUint16("MAX_HOTSPOTS", DEFAULT_MAX_HOTSPOTS);
        params.impactBaseUri = vm.envOr("IMPACT_BASE_URI", DEFAULT_IMPACT_BASE_URI);
    }

    /// @notice Deploys all contracts and grants roles in a single call (caller must be the configured admin
    ///         when not broadcasting). Useful for tests and dry-run integrations.
    function deploy(DeployParams memory params) public returns (Deployment memory deployment) {
        _validateParams(params);
        deployment = _deployContracts(params);
        _grantRoles(deployment, params);
    }

    // ---------------------------------------------------------------------
    // Deployment internals
    // ---------------------------------------------------------------------

    function _deployContracts(DeployParams memory params) internal returns (Deployment memory d) {
        d.token = address(new MockIDRX(params.admin));
        d.sbt = address(new BeneficiarySBT(params.admin));
        d.gate = address(new AttestationGate(params.admin, params.maxOracleAge));
        d.vault = address(new GreenCSRVault(params.admin, d.token, d.sbt, d.gate));
        d.registry = address(
            new ImpactRegistry1155(
                params.admin,
                d.vault,
                d.gate,
                params.minNdviBps,
                params.freezeNdviThreshold,
                params.maxHotspots
            )
        );
    }

    function _grantRoles(Deployment memory d, DeployParams memory params) internal {
        BeneficiarySBT sbt = BeneficiarySBT(d.sbt);
        sbt.grantRole(sbt.VERIFIER_ROLE(), params.verifier);

        AttestationGate gate = AttestationGate(d.gate);
        gate.grantRole(gate.NLP_AUDITOR_ROLE(), params.nlpAuditor);
        gate.grantRole(gate.GEO_ORACLE_ROLE(), params.geoOracle);
        gate.grantRole(gate.CONSUMER_ROLE(), d.vault);
        gate.grantRole(gate.CONSUMER_ROLE(), d.registry);

        GreenCSRVault vault = GreenCSRVault(d.vault);
        vault.grantRole(vault.REVIEWER_ROLE(), params.reviewer);
        vault.grantRole(vault.PAUSER_ROLE(), params.pauser);

        ImpactRegistry1155 registry = ImpactRegistry1155(d.registry);
        registry.grantRole(registry.ISSUER_ROLE(), params.issuer);
        registry.grantRole(registry.PAUSER_ROLE(), params.pauser);
    }

    function _validateParams(DeployParams memory params) internal pure {
        _requireNonZero("ADMIN_ADDRESS", params.admin);
        _requireNonZero("VERIFIER_ADDRESS", params.verifier);
        _requireNonZero("NLP_AUDITOR_ADDRESS", params.nlpAuditor);
        _requireNonZero("GEO_ORACLE_ADDRESS", params.geoOracle);
        _requireNonZero("REVIEWER_ADDRESS", params.reviewer);
        _requireNonZero("PAUSER_ADDRESS", params.pauser);
        _requireNonZero("ISSUER_ADDRESS", params.issuer);
        if (params.maxOracleAge == 0) revert InvalidConfigValue("MAX_ORACLE_AGE", 0);
        if (bytes(params.impactBaseUri).length == 0) revert InvalidStringConfig("IMPACT_BASE_URI");
    }

    function _requireNonZero(string memory name, address value) internal pure {
        if (value == address(0)) revert InvalidAddress(name);
    }

    function _envUint16(string memory name, uint256 defaultValue) internal view returns (uint16) {
        uint256 value = vm.envOr(name, defaultValue);
        if (value > type(uint16).max) revert InvalidConfigValue(name, value);
        return uint16(value);
    }

    // ---------------------------------------------------------------------
    // Logging (KEY=VALUE for copy/paste into backend/dashboard .env)
    // ---------------------------------------------------------------------

    function _logDeployment(DeployParams memory params, Deployment memory d, bool seedDemo) internal view {
        _log("CHAIN_ID", vm.toString(block.chainid));
        _log("ADMIN_ADDRESS", vm.toString(params.admin));
        _log("VERIFIER_ADDRESS", vm.toString(params.verifier));
        _log("NLP_AUDITOR_ADDRESS", vm.toString(params.nlpAuditor));
        _log("GEO_ORACLE_ADDRESS", vm.toString(params.geoOracle));
        _log("REVIEWER_ADDRESS", vm.toString(params.reviewer));
        _log("PAUSER_ADDRESS", vm.toString(params.pauser));
        _log("ISSUER_ADDRESS", vm.toString(params.issuer));
        _log("MAX_ORACLE_AGE", vm.toString(params.maxOracleAge));
        _log("MIN_NDVI_BPS", vm.toString(uint256(params.minNdviBps)));
        _log("FREEZE_NDVI_BPS", vm.toString(uint256(params.freezeNdviThreshold)));
        _log("MAX_HOTSPOTS", vm.toString(uint256(params.maxHotspots)));
        _log("IMPACT_BASE_URI", params.impactBaseUri);
        _log("MOCK_IDRX_ADDRESS", vm.toString(d.token));
        _log("BENEFICIARY_SBT_ADDRESS", vm.toString(d.sbt));
        _log("ATTESTATION_GATE_ADDRESS", vm.toString(d.gate));
        _log("GREEN_CSRV_VAULT_ADDRESS", vm.toString(d.vault));
        _log("IMPACT_REGISTRY_1155_ADDRESS", vm.toString(d.registry));
        _log("SEED_DEMO", seedDemo ? "true" : "false");
    }

    function _log(string memory key, string memory value) internal pure {
        console2.log(string.concat(key, "=", value));
    }
}
