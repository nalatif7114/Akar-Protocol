// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import { Test } from "forge-std/Test.sol";
import { StdInvariant } from "forge-std/StdInvariant.sol";
import { MockIDRX } from "../../src/mocks/MockIDRX.sol";
import { BeneficiarySBT } from "../../src/BeneficiarySBT.sol";
import { AttestationGate } from "../../src/AttestationGate.sol";
import { GreenCSRVault } from "../../src/GreenCSRVault.sol";
import { IGreenCSRVault } from "../../src/interfaces/IGreenCSRVault.sol";
import { ImpactRegistry1155 } from "../../src/ImpactRegistry1155.sol";
import { IImpactRegistry1155 } from "../../src/interfaces/IImpactRegistry1155.sol";
import { AkarProtocolHandler } from "./AkarProtocolHandler.sol";

contract VaultInvariantTest is StdInvariant, Test {
    MockIDRX internal token;
    BeneficiarySBT internal sbt;
    AttestationGate internal gate;
    GreenCSRVault internal vault;
    ImpactRegistry1155 internal registry;
    AkarProtocolHandler internal handler;

    address internal admin;
    address internal nlpAuditor;
    uint256 internal nlpAuditorKey;
    address internal geoOracle;
    uint256 internal geoOracleKey;

    uint16 internal constant MIN_NDVI_BPS = 6_000;
    uint16 internal constant FREEZE_NDVI_THRESHOLD = 4_000;
    uint16 internal constant MAX_HOTSPOTS = 5;

    uint256 internal constant SPONSOR_COUNT = 2;
    uint256 internal constant BENEFICIARY_COUNT = 2;
    uint256 internal constant CHALLENGER_COUNT = 3;

    function setUp() public {
        vm.warp(1_000_000);

        admin = makeAddr("admin");
        (nlpAuditor, nlpAuditorKey) = makeAddrAndKey("nlpAuditor");
        (geoOracle, geoOracleKey) = makeAddrAndKey("geoOracle");

        token = new MockIDRX(address(this));
        sbt = new BeneficiarySBT(admin);
        gate = new AttestationGate(admin, 1 hours);
        vault = new GreenCSRVault(admin, address(token), address(sbt), address(gate));
        registry = new ImpactRegistry1155(
            admin,
            address(vault),
            address(gate),
            MIN_NDVI_BPS,
            FREEZE_NDVI_THRESHOLD,
            MAX_HOTSPOTS
        );
        handler = new AkarProtocolHandler(
            token,
            sbt,
            gate,
            vault,
            registry,
            nlpAuditorKey,
            geoOracleKey
        );

        vm.startPrank(admin);
        sbt.grantRole(sbt.VERIFIER_ROLE(), address(handler));
        gate.grantRole(gate.NLP_AUDITOR_ROLE(), nlpAuditor);
        gate.grantRole(gate.GEO_ORACLE_ROLE(), geoOracle);
        gate.grantRole(gate.CONSUMER_ROLE(), address(vault));
        gate.grantRole(gate.CONSUMER_ROLE(), address(registry));
        vault.grantRole(vault.REVIEWER_ROLE(), handler.reviewer());
        vault.grantRole(vault.PAUSER_ROLE(), handler.pauser());
        registry.grantRole(registry.ISSUER_ROLE(), handler.issuer());
        registry.grantRole(registry.PAUSER_ROLE(), handler.pauser());
        vm.stopPrank();

        vm.startPrank(address(handler));
        sbt.mint(handler.beneficiaries(0));
        sbt.mint(handler.beneficiaries(1));
        vm.stopPrank();

        uint256 initialFunds = handler.INITIAL_ACTOR_FUNDS();
        for (uint256 i = 0; i < SPONSOR_COUNT; ++i) {
            address sponsor = handler.sponsors(i);
            token.mint(sponsor, initialFunds);
            vm.prank(sponsor);
            token.approve(address(vault), type(uint256).max);
        }
        for (uint256 i = 0; i < CHALLENGER_COUNT; ++i) {
            address challenger = handler.challengers(i);
            token.mint(challenger, initialFunds);
            vm.prank(challenger);
            token.approve(address(vault), type(uint256).max);
        }

        targetContract(address(handler));
    }

    // ---------------------------------------------------------------------
    // Conservation & isolation invariants
    // ---------------------------------------------------------------------

    function invariant_fundConservation() public view {
        assertEq(
            vault.totalDeposited(),
            vault.totalPaid() + vault.totalEscrowed() + vault.totalClawedBack(),
            "fund conservation"
        );
        assertEq(vault.totalDeposited(), handler.ghost_totalDeposited(), "ghost deposited");
        assertEq(vault.totalPaid(), handler.ghost_totalPaid(), "ghost paid");
        assertEq(vault.totalClawedBack(), handler.ghost_totalClawedBack(), "ghost clawed back");
        assertEq(
            token.balanceOf(address(vault)),
            vault.totalEscrowed() + vault.totalActiveBonds(),
            "vault balance == escrow + active bonds"
        );
        assertEq(token.totalSupply(), handler.ghost_totalMinted(), "total supply == ghost minted");
        assertEq(
            _sumActorBalances() + token.balanceOf(address(vault)),
            handler.ghost_totalMinted(),
            "token conservation"
        );
    }

    function invariant_bondIsolation() public view {
        uint256 bondsIn = handler.ghost_bondsIn();
        uint256 bondsRefunded = handler.ghost_bondsRefunded();
        uint256 bondsSlashed = handler.ghost_bondsSlashed();

        assertLe(bondsRefunded + bondsSlashed, bondsIn, "bond outflows <= inflows");
        assertEq(
            vault.totalActiveBonds(),
            bondsIn - bondsRefunded - bondsSlashed,
            "active bonds match ghost"
        );
        assertEq(vault.totalSlashedBonds(), bondsSlashed, "slashed bonds match ghost");
        assertEq(token.balanceOf(handler.treasury()), bondsSlashed, "treasury == slashed bonds");
        assertEq(token.balanceOf(handler.treasury()), vault.totalSlashedBonds(), "treasury == vault slashed");

        assertEq(_sumBeneficiaryBalances(), vault.totalPaid(), "beneficiaries == totalPaid");
        assertEq(_sumBeneficiaryBalances(), handler.ghost_totalPaid(), "beneficiaries == ghost paid");

        uint256 sponsorInitial = SPONSOR_COUNT * handler.INITIAL_ACTOR_FUNDS();
        assertEq(
            _sumSponsorBalances(),
            sponsorInitial - handler.ghost_totalDeposited() + handler.ghost_totalClawedBack(),
            "sponsors delta"
        );

        uint256 challengerInitial = CHALLENGER_COUNT * handler.INITIAL_ACTOR_FUNDS();
        assertEq(
            _sumChallengerBalances(),
            challengerInitial - bondsIn + bondsRefunded,
            "challengers delta"
        );
    }

    // ---------------------------------------------------------------------
    // Vault lifecycle invariants
    // ---------------------------------------------------------------------

    function invariant_noDoublePayoutAndTerminalVaultStates() public view {
        uint256 programCount = handler.programCount();
        for (uint256 programId = 1; programId <= programCount; ++programId) {
            IGreenCSRVault.Program memory program = vault.getProgram(programId);
            for (uint256 milestoneId = 0; milestoneId < program.milestoneCount; ++milestoneId) {
                uint256 paidCount = handler.ghost_paidCount(programId, milestoneId);
                assertLe(paidCount, 1, "no double payout");

                IGreenCSRVault.MilestoneStatus status = vault.getMilestoneStatus(programId, milestoneId);
                uint8 terminal = handler.ghost_terminalVaultStatus(programId, milestoneId);

                if (terminal != 0) {
                    assertEq(uint8(status), terminal, "terminal vault status immutable");
                }

                if (status == IGreenCSRVault.MilestoneStatus.Paid) {
                    assertEq(paidCount, 1, "paid count recorded");
                    assertEq(terminal, uint8(IGreenCSRVault.MilestoneStatus.Paid), "paid terminal recorded");
                } else if (status == IGreenCSRVault.MilestoneStatus.ClawedBack) {
                    assertEq(paidCount, 0, "no paid count on clawback");
                    assertEq(
                        terminal,
                        uint8(IGreenCSRVault.MilestoneStatus.ClawedBack),
                        "clawback terminal recorded"
                    );
                } else {
                    assertEq(paidCount, 0, "only paid has count");
                }
            }
        }

        assertEq(vault.totalPaid(), handler.ghost_totalPaid(), "ghost total paid");
        assertEq(vault.totalClawedBack(), handler.ghost_totalClawedBack(), "ghost total clawed back");
    }

    // ---------------------------------------------------------------------
    // Geo & certificate invariants
    // ---------------------------------------------------------------------

    function invariant_monotonicGeoAndUniqueParcels() public view {
        uint256 programCount = handler.programCount();
        for (uint256 programId = 1; programId <= programCount; ++programId) {
            assertGe(
                uint256(registry.lastObservedAt(programId)),
                uint256(handler.ghost_prevObservedAt(programId)),
                "monotonic geo observation"
            );
        }

        uint256 tokenCount = handler.mintedTokenCount();
        for (uint256 i = 0; i < tokenCount; ++i) {
            uint256 tokenId = handler.mintedTokenIds(i);
            IImpactRegistry1155.CertificateStatus status = registry.getStatus(tokenId);
            assertTrue(status != IImpactRegistry1155.CertificateStatus.None, "minted record exists");

            IImpactRegistry1155.ImpactRecord memory rec = registry.getRecord(tokenId);
            assertEq(rec.parcelRoot, handler.ghost_mintedParcelRoots(i), "parcel root ghost");
            assertTrue(registry.isParcelClaimed(rec.parcelRoot), "parcel claimed");
            assertTrue(registry.claimedParcelRoot(rec.parcelRoot), "parcel claimed mapping");

            for (uint256 j = 0; j < i; ++j) {
                assertTrue(
                    handler.ghost_mintedParcelRoots(j) != rec.parcelRoot,
                    "unique parcel root"
                );
            }
        }

        assertEq(handler.ghost_illegalActionSucceeded(), 0, "no illegal action succeeded");
    }

    function invariant_certificateLifecycleAndSupplyConservation() public view {
        uint256 tokenCount = handler.mintedTokenCount();
        for (uint256 i = 0; i < tokenCount; ++i) {
            uint256 tokenId = handler.mintedTokenIds(i);
            IImpactRegistry1155.CertificateStatus status = registry.getStatus(tokenId);
            assertTrue(status != IImpactRegistry1155.CertificateStatus.None, "certificate exists");

            IImpactRegistry1155.ImpactRecord memory rec = registry.getRecord(tokenId);
            uint256 supply = registry.totalSupply(tokenId);

            assertEq(supply + rec.retiredAmount, rec.initialAmount, "supply + retired == initial");
            assertEq(
                supply == 0,
                status == IImpactRegistry1155.CertificateStatus.Retired,
                "retired iff supply is zero"
            );
            assertEq(rec.retiredAmount, handler.ghost_retiredAmount(tokenId), "ghost retired amount");
            assertEq(
                tokenId,
                registry.computeTokenId(rec.programId, rec.vintageYear),
                "token id derives from program and vintage"
            );

            uint8 terminal = handler.ghost_terminalCertStatus(tokenId);
            if (terminal != 0) {
                assertEq(uint8(status), terminal, "terminal certificate status immutable");
            }
            if (status == IImpactRegistry1155.CertificateStatus.Frozen) {
                assertEq(terminal, uint8(IImpactRegistry1155.CertificateStatus.Frozen), "frozen terminal recorded");
            } else if (status == IImpactRegistry1155.CertificateStatus.Retired) {
                assertEq(terminal, uint8(IImpactRegistry1155.CertificateStatus.Retired), "retired terminal recorded");
            }
        }
    }

    // ---------------------------------------------------------------------
    // Balance helpers
    // ---------------------------------------------------------------------

    function _sumSponsorBalances() internal view returns (uint256 sum) {
        for (uint256 i = 0; i < SPONSOR_COUNT; ++i) {
            sum += token.balanceOf(handler.sponsors(i));
        }
    }

    function _sumBeneficiaryBalances() internal view returns (uint256 sum) {
        for (uint256 i = 0; i < BENEFICIARY_COUNT; ++i) {
            sum += token.balanceOf(handler.beneficiaries(i));
        }
    }

    function _sumChallengerBalances() internal view returns (uint256 sum) {
        for (uint256 i = 0; i < CHALLENGER_COUNT; ++i) {
            sum += token.balanceOf(handler.challengers(i));
        }
    }

    function _sumActorBalances() internal view returns (uint256 sum) {
        sum = _sumSponsorBalances() + _sumBeneficiaryBalances() + _sumChallengerBalances();
        sum += token.balanceOf(handler.treasury());
        sum += token.balanceOf(handler.reviewer());
        sum += token.balanceOf(handler.pauser());
        sum += token.balanceOf(handler.issuer());
        sum += token.balanceOf(handler.recipient());
    }
}
