// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import { Test } from "forge-std/Test.sol";
import { IAccessControl } from "@openzeppelin/contracts/access/IAccessControl.sol";
import { Pausable } from "@openzeppelin/contracts/utils/Pausable.sol";
import { MockIDRX } from "../../src/mocks/MockIDRX.sol";
import { BeneficiarySBT } from "../../src/BeneficiarySBT.sol";
import { AttestationGate } from "../../src/AttestationGate.sol";
import { IAttestationGate } from "../../src/interfaces/IAttestationGate.sol";
import { GreenCSRVault } from "../../src/GreenCSRVault.sol";
import { IGreenCSRVault } from "../../src/interfaces/IGreenCSRVault.sol";

contract GreenCSRVaultTest is Test {
    MockIDRX internal token;
    BeneficiarySBT internal sbt;
    AttestationGate internal gate;
    GreenCSRVault internal vault;

    address internal admin = makeAddr("admin");
    address internal reviewer = makeAddr("reviewer");
    address internal pauser = makeAddr("pauser");
    address internal verifier = makeAddr("verifier");
    address internal nlpAuditor;
    uint256 internal nlpAuditorKey;
    address internal outsider;
    uint256 internal outsiderKey;
    address internal sponsor = makeAddr("sponsor");
    address internal beneficiary = makeAddr("beneficiary");
    address internal treasury = makeAddr("treasury");
    address internal challenger = makeAddr("challenger");
    address internal stranger = makeAddr("stranger");

    bytes32 internal reviewerRole;
    bytes32 internal pauserRole;

    uint256 internal constant NOW = 1_000_000;
    uint256 internal constant NORMAL_WINDOW = 120;
    uint256 internal constant EXTENDED_WINDOW = 300;
    uint256 internal constant CHALLENGE_BOND = 50e6;
    uint256 internal constant MILESTONE_0_AMOUNT = 1_000e6;
    uint256 internal constant MILESTONE_1_AMOUNT = 2_000e6;
    uint256 internal constant TOTAL_BUDGET = MILESTONE_0_AMOUNT + MILESTONE_1_AMOUNT;
    uint256 internal constant SPONSOR_FUNDS = 100_000e6;
    uint256 internal constant CHALLENGER_FUNDS = 10_000e6;

    event ProgramCreated(
        uint256 indexed programId,
        address indexed sponsor,
        address indexed beneficiary,
        address treasury,
        uint256 normalChallengeWindow,
        uint256 extendedChallengeWindow,
        uint256 challengeBond,
        uint256 totalBudget,
        uint256 milestoneCount
    );

    event MilestoneSubmitted(
        uint256 indexed programId,
        uint256 indexed milestoneId,
        address indexed beneficiary,
        bytes32 reportHash,
        uint16 riskScore,
        IGreenCSRVault.MilestoneStatus status,
        uint256 challengeEndTime,
        bool requiresReviewerApproval
    );

    event MediumRiskApproved(uint256 indexed programId, uint256 indexed milestoneId, address indexed reviewer);

    event MilestoneChallenged(
        uint256 indexed programId, uint256 indexed milestoneId, address indexed challenger, uint256 bondLocked
    );

    event DisputeResolved(
        uint256 indexed programId,
        uint256 indexed milestoneId,
        bool upholdChallenge,
        bool rejectMilestone,
        IGreenCSRVault.MilestoneStatus newStatus
    );

    event MilestoneApproved(uint256 indexed programId, uint256 indexed milestoneId);

    event MilestonePaid(
        uint256 indexed programId, uint256 indexed milestoneId, address indexed beneficiary, uint256 amount
    );

    event MilestoneClawedBack(
        uint256 indexed programId, uint256 indexed milestoneId, address indexed sponsor, uint256 amount
    );

    event Paused(address account);
    event Unpaused(address account);

    function setUp() public {
        vm.warp(NOW);

        (nlpAuditor, nlpAuditorKey) = makeAddrAndKey("nlpAuditor");
        (outsider, outsiderKey) = makeAddrAndKey("outsider");

        token = new MockIDRX(address(this));
        sbt = new BeneficiarySBT(admin);
        gate = new AttestationGate(admin, 1 hours);
        vault = new GreenCSRVault(admin, address(token), address(sbt), address(gate));

        reviewerRole = vault.REVIEWER_ROLE();
        pauserRole = vault.PAUSER_ROLE();

        vm.startPrank(admin);
        sbt.grantRole(sbt.VERIFIER_ROLE(), verifier);
        gate.grantRole(gate.NLP_AUDITOR_ROLE(), nlpAuditor);
        gate.grantRole(gate.CONSUMER_ROLE(), address(vault));
        vault.grantRole(reviewerRole, reviewer);
        vault.grantRole(pauserRole, pauser);
        vm.stopPrank();

        vm.prank(verifier);
        sbt.mint(beneficiary);

        token.mint(sponsor, SPONSOR_FUNDS);
        token.mint(challenger, CHALLENGER_FUNDS);

        vm.prank(sponsor);
        token.approve(address(vault), type(uint256).max);
        vm.prank(challenger);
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

    function _createSingleMilestoneProgram(uint256 amount, uint64 deadline) internal returns (uint256 programId) {
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = amount;
        uint64[] memory deadlines = new uint64[](1);
        deadlines[0] = deadline;

        vm.prank(sponsor);
        programId = vault.createProgram(
            beneficiary, treasury, NORMAL_WINDOW, EXTENDED_WINDOW, CHALLENGE_BOND, amounts, deadlines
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

    function _sign(IAttestationGate.LpjAttestation memory att) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(nlpAuditorKey, gate.digestLpjAttestation(att));
        return abi.encodePacked(r, s, v);
    }

    function _submit(uint256 programId, uint256 milestoneId, uint16 riskScore, uint256 nonce) internal {
        IAttestationGate.LpjAttestation memory att = _lpj(programId, milestoneId, riskScore, nonce);
        bytes memory sig = _sign(att);
        vm.prank(beneficiary);
        vault.submitMilestone(programId, milestoneId, att, sig);
    }

    function _challenge(uint256 programId, uint256 milestoneId, address who) internal {
        vm.prank(who);
        vault.challengeMilestone(programId, milestoneId);
    }

    function _resolve(uint256 programId, uint256 milestoneId, bool upholdChallenge, bool rejectMilestone) internal {
        vm.prank(reviewer);
        vault.resolveDispute(programId, milestoneId, upholdChallenge, rejectMilestone);
    }

    function _assertAccounting() internal view {
        assertEq(
            vault.totalDeposited(),
            vault.totalPaid() + vault.totalEscrowed() + vault.totalClawedBack(),
            "fund conservation"
        );
        assertEq(
            token.balanceOf(address(vault)),
            vault.totalEscrowed() + vault.totalActiveBonds(),
            "vault balance == escrow + active bonds"
        );
    }

    // ---------------------------------------------------------------------
    // Constructor
    // ---------------------------------------------------------------------

    function test_ConstructorRevertsForZeroAddresses() public {
        vm.expectRevert(IGreenCSRVault.ZeroAddress.selector);
        new GreenCSRVault(address(0), address(token), address(sbt), address(gate));

        vm.expectRevert(IGreenCSRVault.ZeroAddress.selector);
        new GreenCSRVault(admin, address(0), address(sbt), address(gate));

        vm.expectRevert(IGreenCSRVault.ZeroAddress.selector);
        new GreenCSRVault(admin, address(token), address(0), address(gate));

        vm.expectRevert(IGreenCSRVault.ZeroAddress.selector);
        new GreenCSRVault(admin, address(token), address(sbt), address(0));
    }

    function test_ConstructorState() public view {
        assertTrue(vault.hasRole(vault.DEFAULT_ADMIN_ROLE(), admin));
        assertFalse(vault.hasRole(vault.REVIEWER_ROLE(), admin));
        assertFalse(vault.hasRole(vault.PAUSER_ROLE(), admin));
        assertEq(address(vault.settlementToken()), address(token));
        assertEq(address(vault.beneficiarySBT()), address(sbt));
        assertEq(address(vault.attestationGate()), address(gate));
        assertFalse(vault.paused());
        assertEq(vault.totalDeposited(), 0);
        assertEq(vault.totalPaid(), 0);
        assertEq(vault.totalEscrowed(), 0);
        assertEq(vault.totalClawedBack(), 0);
        assertEq(vault.totalActiveBonds(), 0);
        assertEq(vault.totalSlashedBonds(), 0);
    }

    // ---------------------------------------------------------------------
    // createProgram
    // ---------------------------------------------------------------------

    function test_CreateProgramSuccess() public {
        uint256[] memory amounts = _defaultAmounts();
        uint64[] memory deadlines = _defaultDeadlines();

        vm.expectEmit(true, true, true, true, address(vault));
        emit ProgramCreated(
            1, sponsor, beneficiary, treasury, NORMAL_WINDOW, EXTENDED_WINDOW, CHALLENGE_BOND, TOTAL_BUDGET, 2
        );

        vm.prank(sponsor);
        uint256 programId = vault.createProgram(
            beneficiary, treasury, NORMAL_WINDOW, EXTENDED_WINDOW, CHALLENGE_BOND, amounts, deadlines
        );

        assertEq(programId, 1);

        IGreenCSRVault.Program memory program = vault.getProgram(programId);
        assertEq(program.sponsor, sponsor);
        assertEq(program.beneficiary, beneficiary);
        assertEq(program.treasury, treasury);
        assertEq(program.normalChallengeWindow, NORMAL_WINDOW);
        assertEq(program.extendedChallengeWindow, EXTENDED_WINDOW);
        assertEq(program.challengeBond, CHALLENGE_BOND);
        assertEq(program.milestoneCount, 2);

        IGreenCSRVault.Milestone memory m0 = vault.getMilestone(programId, 0);
        assertEq(m0.amount, MILESTONE_0_AMOUNT);
        assertEq(m0.deadline, deadlines[0]);
        assertEq(uint8(m0.status), uint8(IGreenCSRVault.MilestoneStatus.Pending));
        assertEq(m0.reportHash, bytes32(0));
        assertEq(m0.riskScore, 0);
        assertEq(m0.challengeEndTime, 0);
        assertFalse(m0.requiresReviewerApproval);
        assertFalse(m0.reviewerApproved);
        assertEq(m0.challenger, address(0));
        assertEq(m0.bondLocked, 0);

        IGreenCSRVault.Milestone memory m1 = vault.getMilestone(programId, 1);
        assertEq(m1.amount, MILESTONE_1_AMOUNT);
        assertEq(m1.deadline, deadlines[1]);
        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.Pending));
        assertEq(uint8(vault.getMilestoneStatus(programId, 1)), uint8(IGreenCSRVault.MilestoneStatus.Pending));
        assertFalse(vault.isFinalMilestonePaid(programId));

        assertEq(token.balanceOf(sponsor), SPONSOR_FUNDS - TOTAL_BUDGET);
        assertEq(token.balanceOf(address(vault)), TOTAL_BUDGET);
        assertEq(vault.totalDeposited(), TOTAL_BUDGET);
        assertEq(vault.totalEscrowed(), TOTAL_BUDGET);
        assertEq(vault.totalPaid(), 0);
        assertEq(vault.totalClawedBack(), 0);
        assertEq(vault.totalActiveBonds(), 0);
        assertEq(vault.totalSlashedBonds(), 0);
        _assertAccounting();
    }

    function test_CreateProgramRevertsForZeroAddresses() public {
        uint256[] memory amounts = _defaultAmounts();
        uint64[] memory deadlines = _defaultDeadlines();

        vm.prank(sponsor);
        vm.expectRevert(IGreenCSRVault.ZeroAddress.selector);
        vault.createProgram(address(0), treasury, NORMAL_WINDOW, EXTENDED_WINDOW, CHALLENGE_BOND, amounts, deadlines);

        vm.prank(sponsor);
        vm.expectRevert(IGreenCSRVault.ZeroAddress.selector);
        vault.createProgram(beneficiary, address(0), NORMAL_WINDOW, EXTENDED_WINDOW, CHALLENGE_BOND, amounts, deadlines);
    }

    function test_CreateProgramRevertsWhenBeneficiaryNotVerified() public {
        address unverified = makeAddr("unverified");

        vm.prank(sponsor);
        vm.expectRevert(IGreenCSRVault.BeneficiaryNotVerified.selector);
        vault.createProgram(
            unverified, treasury, NORMAL_WINDOW, EXTENDED_WINDOW, CHALLENGE_BOND, _defaultAmounts(), _defaultDeadlines()
        );
    }

    function test_CreateProgramRevertsWhenBeneficiarySbtRevoked() public {
        vm.prank(verifier);
        sbt.revoke(beneficiary);

        vm.prank(sponsor);
        vm.expectRevert(IGreenCSRVault.BeneficiaryNotVerified.selector);
        vault.createProgram(
            beneficiary,
            treasury,
            NORMAL_WINDOW,
            EXTENDED_WINDOW,
            CHALLENGE_BOND,
            _defaultAmounts(),
            _defaultDeadlines()
        );
    }

    function test_CreateProgramRevertsForInvalidConfig() public {
        uint256[] memory amounts = _defaultAmounts();
        uint64[] memory deadlines = _defaultDeadlines();

        vm.startPrank(sponsor);
        vm.expectRevert(IGreenCSRVault.InvalidProgramConfig.selector);
        vault.createProgram(beneficiary, treasury, 0, EXTENDED_WINDOW, CHALLENGE_BOND, amounts, deadlines);

        vm.expectRevert(IGreenCSRVault.InvalidProgramConfig.selector);
        vault.createProgram(beneficiary, treasury, NORMAL_WINDOW, NORMAL_WINDOW - 1, CHALLENGE_BOND, amounts, deadlines);

        vm.expectRevert(IGreenCSRVault.InvalidProgramConfig.selector);
        vault.createProgram(beneficiary, treasury, NORMAL_WINDOW, EXTENDED_WINDOW, 0, amounts, deadlines);
        vm.stopPrank();
    }

    function test_CreateProgramRevertsForInvalidMilestoneArray() public {
        uint256[] memory emptyAmounts = new uint256[](0);
        uint64[] memory emptyDeadlines = new uint64[](0);
        uint256[] memory amounts = _defaultAmounts();
        uint64[] memory oneDeadline = new uint64[](1);
        oneDeadline[0] = uint64(block.timestamp + 1 days);

        vm.startPrank(sponsor);
        vm.expectRevert(IGreenCSRVault.InvalidMilestoneArray.selector);
        vault.createProgram(
            beneficiary, treasury, NORMAL_WINDOW, EXTENDED_WINDOW, CHALLENGE_BOND, emptyAmounts, emptyDeadlines
        );

        vm.expectRevert(IGreenCSRVault.InvalidMilestoneArray.selector);
        vault.createProgram(beneficiary, treasury, NORMAL_WINDOW, EXTENDED_WINDOW, CHALLENGE_BOND, amounts, oneDeadline);
        vm.stopPrank();
    }

    function test_CreateProgramRevertsForZeroAmount() public {
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = MILESTONE_0_AMOUNT;
        amounts[1] = 0;
        uint64[] memory deadlines = _defaultDeadlines();

        vm.prank(sponsor);
        vm.expectRevert(IGreenCSRVault.ZeroAmount.selector);
        vault.createProgram(beneficiary, treasury, NORMAL_WINDOW, EXTENDED_WINDOW, CHALLENGE_BOND, amounts, deadlines);
    }

    function test_CreateProgramRevertsForInvalidDeadline() public {
        uint256[] memory amounts = _defaultAmounts();
        uint64[] memory deadlines = _defaultDeadlines();
        deadlines[0] = uint64(block.timestamp); // must be strictly in the future

        vm.prank(sponsor);
        vm.expectRevert(IGreenCSRVault.InvalidDeadline.selector);
        vault.createProgram(beneficiary, treasury, NORMAL_WINDOW, EXTENDED_WINDOW, CHALLENGE_BOND, amounts, deadlines);
    }

    function test_CreateProgramRevertsWhenPaused() public {
        vm.prank(pauser);
        vault.pause();

        vm.prank(sponsor);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        vault.createProgram(
            beneficiary,
            treasury,
            NORMAL_WINDOW,
            EXTENDED_WINDOW,
            CHALLENGE_BOND,
            _defaultAmounts(),
            _defaultDeadlines()
        );
    }

    // ---------------------------------------------------------------------
    // Low risk (<= 30): happy path
    // ---------------------------------------------------------------------

    function test_LowRiskHappyPath() public {
        uint256 programId = _createDefaultProgram();
        IAttestationGate.LpjAttestation memory att = _lpj(programId, 0, 25, 1);
        bytes memory sig = _sign(att);

        vm.expectEmit(true, true, true, true, address(vault));
        emit MilestoneSubmitted(
            programId,
            0,
            beneficiary,
            att.reportHash,
            25,
            IGreenCSRVault.MilestoneStatus.ChallengeWindow,
            NOW + NORMAL_WINDOW,
            false
        );

        vm.prank(beneficiary);
        vault.submitMilestone(programId, 0, att, sig);

        IGreenCSRVault.Milestone memory m = vault.getMilestone(programId, 0);
        assertEq(uint8(m.status), uint8(IGreenCSRVault.MilestoneStatus.ChallengeWindow));
        assertEq(m.reportHash, att.reportHash);
        assertEq(m.riskScore, 25);
        assertEq(m.challengeEndTime, NOW + NORMAL_WINDOW);
        assertFalse(m.requiresReviewerApproval);
        assertFalse(m.reviewerApproved);
        assertEq(m.challenger, address(0));
        assertEq(m.bondLocked, 0);
        assertTrue(gate.isLpjNonceUsed(programId, 1));
        assertEq(vault.totalEscrowed(), TOTAL_BUDGET);
        _assertAccounting();
    }

    function test_LowRiskBoundary30UsesNormalWindow() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 30, 1);

        IGreenCSRVault.Milestone memory m = vault.getMilestone(programId, 0);
        assertEq(uint8(m.status), uint8(IGreenCSRVault.MilestoneStatus.ChallengeWindow));
        assertEq(m.challengeEndTime, NOW + NORMAL_WINDOW);
        assertFalse(m.requiresReviewerApproval);
    }

    function test_FinalizeRevertsBeforeChallengeWindowEnds() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 20, 1);

        vm.expectRevert(IGreenCSRVault.ChallengeWindowActive.selector);
        vault.finalizeAndPay(programId, 0);

        // Exactly at challengeEndTime is still not finalizable (strictly greater required).
        vm.warp(NOW + NORMAL_WINDOW);
        vm.expectRevert(IGreenCSRVault.ChallengeWindowActive.selector);
        vault.finalizeAndPay(programId, 0);

        vm.warp(NOW + NORMAL_WINDOW + 1);
        vault.finalizeAndPay(programId, 0);
        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.Paid));
        _assertAccounting();
    }

    function test_FinalizeLowRiskPaysBeneficiary() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 25, 1);
        vm.warp(NOW + NORMAL_WINDOW + 1);

        uint256 beneficiaryBefore = token.balanceOf(beneficiary);
        uint256 sponsorBefore = token.balanceOf(sponsor);

        vm.expectEmit(false, false, false, true, address(vault));
        emit MilestoneApproved(programId, 0);
        vm.expectEmit(true, true, true, true, address(vault));
        emit MilestonePaid(programId, 0, beneficiary, MILESTONE_0_AMOUNT);

        vault.finalizeAndPay(programId, 0);

        assertEq(token.balanceOf(beneficiary), beneficiaryBefore + MILESTONE_0_AMOUNT);
        assertEq(token.balanceOf(sponsor), sponsorBefore);
        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.Paid));
        assertEq(vault.totalEscrowed(), TOTAL_BUDGET - MILESTONE_0_AMOUNT);
        assertEq(vault.totalPaid(), MILESTONE_0_AMOUNT);
        assertEq(vault.totalClawedBack(), 0);
        assertFalse(vault.isFinalMilestonePaid(programId));
        _assertAccounting();
    }

    function test_IsFinalMilestonePaid() public {
        uint256 programId = _createDefaultProgram();
        assertFalse(vault.isFinalMilestonePaid(programId));

        _submit(programId, 0, 10, 1);
        vm.warp(NOW + NORMAL_WINDOW + 1);
        vault.finalizeAndPay(programId, 0);
        assertFalse(vault.isFinalMilestonePaid(programId));

        _submit(programId, 1, 10, 2);
        vm.warp(block.timestamp + NORMAL_WINDOW + 1);
        vault.finalizeAndPay(programId, 1);

        assertTrue(vault.isFinalMilestonePaid(programId));
        assertEq(vault.totalPaid(), TOTAL_BUDGET);
        assertEq(vault.totalEscrowed(), 0);
        _assertAccounting();
    }

    // ---------------------------------------------------------------------
    // Medium risk (31..70)
    // ---------------------------------------------------------------------

    function test_MediumRiskRequiresReviewerApprovalAndExtendedWindow() public {
        uint256 programId = _createDefaultProgram();
        IAttestationGate.LpjAttestation memory att = _lpj(programId, 0, 50, 1);
        bytes memory sig = _sign(att);

        vm.expectEmit(true, true, true, true, address(vault));
        emit MilestoneSubmitted(
            programId,
            0,
            beneficiary,
            att.reportHash,
            50,
            IGreenCSRVault.MilestoneStatus.ChallengeWindow,
            NOW + EXTENDED_WINDOW,
            true
        );

        vm.prank(beneficiary);
        vault.submitMilestone(programId, 0, att, sig);

        IGreenCSRVault.Milestone memory m = vault.getMilestone(programId, 0);
        assertEq(uint8(m.status), uint8(IGreenCSRVault.MilestoneStatus.ChallengeWindow));
        assertEq(m.challengeEndTime, NOW + EXTENDED_WINDOW);
        assertTrue(m.requiresReviewerApproval);
        assertFalse(m.reviewerApproved);

        // Window has passed, but reviewer approval is still missing.
        vm.warp(NOW + EXTENDED_WINDOW + 1);
        vm.expectRevert(IGreenCSRVault.ReviewerApprovalRequired.selector);
        vault.finalizeAndPay(programId, 0);

        vm.expectEmit(true, true, true, false, address(vault));
        emit MediumRiskApproved(programId, 0, reviewer);
        vm.prank(reviewer);
        vault.approveMediumRisk(programId, 0);
        assertTrue(vault.getMilestone(programId, 0).reviewerApproved);

        uint256 beneficiaryBefore = token.balanceOf(beneficiary);
        vault.finalizeAndPay(programId, 0);

        assertEq(token.balanceOf(beneficiary), beneficiaryBefore + MILESTONE_0_AMOUNT);
        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.Paid));
        assertEq(vault.totalPaid(), MILESTONE_0_AMOUNT);
        _assertAccounting();
    }

    function test_MediumRiskFinalizeRevertsBeforeWindowEvenIfApproved() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 31, 1); // boundary medium

        IGreenCSRVault.Milestone memory m = vault.getMilestone(programId, 0);
        assertEq(uint8(m.status), uint8(IGreenCSRVault.MilestoneStatus.ChallengeWindow));
        assertTrue(m.requiresReviewerApproval);
        assertEq(m.challengeEndTime, NOW + EXTENDED_WINDOW);

        vm.prank(reviewer);
        vault.approveMediumRisk(programId, 0);

        vm.warp(NOW + EXTENDED_WINDOW);
        vm.expectRevert(IGreenCSRVault.ChallengeWindowActive.selector);
        vault.finalizeAndPay(programId, 0);

        vm.warp(NOW + EXTENDED_WINDOW + 1);
        vault.finalizeAndPay(programId, 0);
        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.Paid));
        _assertAccounting();
    }

    function test_RiskTierBoundaries70And71() public {
        uint256 programId = _createDefaultProgram();

        _submit(programId, 0, 70, 1);
        IGreenCSRVault.Milestone memory m0 = vault.getMilestone(programId, 0);
        assertEq(uint8(m0.status), uint8(IGreenCSRVault.MilestoneStatus.ChallengeWindow));
        assertTrue(m0.requiresReviewerApproval);
        assertEq(m0.challengeEndTime, NOW + EXTENDED_WINDOW);

        _submit(programId, 1, 71, 2);
        IGreenCSRVault.Milestone memory m1 = vault.getMilestone(programId, 1);
        assertEq(uint8(m1.status), uint8(IGreenCSRVault.MilestoneStatus.Disputed));
        assertEq(m1.challengeEndTime, 0);
        assertTrue(m1.requiresReviewerApproval);
        assertEq(m1.bondLocked, 0);
        _assertAccounting();
    }

    function test_ApproveMediumRiskRevertsForNonReviewer() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 50, 1);

        vm.prank(beneficiary);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, beneficiary, reviewerRole)
        );
        vault.approveMediumRisk(programId, 0);

        vm.prank(admin);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, admin, reviewerRole)
        );
        vault.approveMediumRisk(programId, 0);

        vm.prank(stranger);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, stranger, reviewerRole)
        );
        vault.approveMediumRisk(programId, 0);

        assertFalse(vault.getMilestone(programId, 0).reviewerApproved);
    }

    function test_ApproveMediumRiskRevertsForLowRisk() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 20, 1);

        vm.prank(reviewer);
        vm.expectRevert(IGreenCSRVault.InvalidMilestoneStatus.selector);
        vault.approveMediumRisk(programId, 0);
    }

    function test_ApproveMediumRiskRevertsWhenAlreadyApproved() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 50, 1);

        vm.prank(reviewer);
        vault.approveMediumRisk(programId, 0);

        vm.prank(reviewer);
        vm.expectRevert(IGreenCSRVault.InvalidMilestoneStatus.selector);
        vault.approveMediumRisk(programId, 0);
    }

    function test_ApproveMediumRiskRevertsWhenPaused() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 50, 1);

        vm.prank(pauser);
        vault.pause();

        vm.prank(reviewer);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        vault.approveMediumRisk(programId, 0);
    }

    // ---------------------------------------------------------------------
    // High risk (> 70): auto-dispute without bond
    // ---------------------------------------------------------------------

    function test_HighRiskGoesDirectlyToDisputed() public {
        uint256 programId = _createDefaultProgram();
        IAttestationGate.LpjAttestation memory att = _lpj(programId, 0, 80, 1);
        bytes memory sig = _sign(att);

        vm.expectEmit(true, true, true, true, address(vault));
        emit MilestoneSubmitted(
            programId, 0, beneficiary, att.reportHash, 80, IGreenCSRVault.MilestoneStatus.Disputed, 0, true
        );

        vm.prank(beneficiary);
        vault.submitMilestone(programId, 0, att, sig);

        IGreenCSRVault.Milestone memory m = vault.getMilestone(programId, 0);
        assertEq(uint8(m.status), uint8(IGreenCSRVault.MilestoneStatus.Disputed));
        assertEq(m.challengeEndTime, 0);
        assertTrue(m.requiresReviewerApproval);
        assertFalse(m.reviewerApproved);
        assertEq(m.challenger, address(0));
        assertEq(m.bondLocked, 0);
        assertEq(vault.totalActiveBonds(), 0);
        assertEq(vault.totalSlashedBonds(), 0);
        assertEq(vault.totalEscrowed(), TOTAL_BUDGET);
        _assertAccounting();
    }

    function test_HighRiskResolveUpholdToPendingAndResubmit() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 80, 1);

        uint256 vaultBalanceBefore = token.balanceOf(address(vault));

        vm.expectEmit(true, true, false, true, address(vault));
        emit DisputeResolved(programId, 0, true, false, IGreenCSRVault.MilestoneStatus.Pending);
        _resolve(programId, 0, true, false);

        IGreenCSRVault.Milestone memory m = vault.getMilestone(programId, 0);
        assertEq(uint8(m.status), uint8(IGreenCSRVault.MilestoneStatus.Pending));
        assertEq(m.reportHash, bytes32(0));
        assertEq(m.riskScore, 0);
        assertEq(m.challengeEndTime, 0);
        assertFalse(m.requiresReviewerApproval);
        assertFalse(m.reviewerApproved);
        assertEq(m.challenger, address(0));
        assertEq(m.bondLocked, 0);
        assertEq(token.balanceOf(address(vault)), vaultBalanceBefore);
        assertEq(vault.totalActiveBonds(), 0);
        assertEq(vault.totalSlashedBonds(), 0);
        _assertAccounting();

        // Resubmit with a new nonce after returning to Pending.
        _submit(programId, 0, 20, 2);
        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.ChallengeWindow));

        vm.warp(block.timestamp + NORMAL_WINDOW + 1);
        uint256 beneficiaryBefore = token.balanceOf(beneficiary);
        vault.finalizeAndPay(programId, 0);

        assertEq(token.balanceOf(beneficiary), beneficiaryBefore + MILESTONE_0_AMOUNT);
        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.Paid));
        _assertAccounting();
    }

    function test_HighRiskResolveUpholdToRejectedThenClawback() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 80, 1);

        vm.expectEmit(true, true, false, true, address(vault));
        emit DisputeResolved(programId, 0, true, true, IGreenCSRVault.MilestoneStatus.Rejected);
        _resolve(programId, 0, true, true);

        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.Rejected));
        assertEq(vault.totalActiveBonds(), 0);

        uint256 sponsorBefore = token.balanceOf(sponsor);
        vm.prank(stranger);
        vault.clawbackExpired(programId, 0);

        assertEq(token.balanceOf(sponsor), sponsorBefore + MILESTONE_0_AMOUNT);
        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.ClawedBack));
        assertEq(vault.totalClawedBack(), MILESTONE_0_AMOUNT);
        assertEq(vault.totalEscrowed(), TOTAL_BUDGET - MILESTONE_0_AMOUNT);
        _assertAccounting();
    }

    function test_HighRiskResolveRejectChallengeApprovesAndPays() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 80, 1);

        uint256 vaultBalanceBefore = token.balanceOf(address(vault));
        uint256 treasuryBefore = token.balanceOf(treasury);

        vm.expectEmit(true, true, false, true, address(vault));
        emit DisputeResolved(programId, 0, false, false, IGreenCSRVault.MilestoneStatus.Approved);
        vm.expectEmit(false, false, false, true, address(vault));
        emit MilestoneApproved(programId, 0);
        _resolve(programId, 0, false, false);

        IGreenCSRVault.Milestone memory m = vault.getMilestone(programId, 0);
        assertEq(uint8(m.status), uint8(IGreenCSRVault.MilestoneStatus.Approved));
        assertTrue(m.reviewerApproved);

        // Auto-dispute has no bond: no transfer to address(0) and no slashing.
        assertEq(token.balanceOf(address(vault)), vaultBalanceBefore);
        assertEq(token.balanceOf(treasury), treasuryBefore);
        assertEq(vault.totalActiveBonds(), 0);
        assertEq(vault.totalSlashedBonds(), 0);
        assertEq(vault.totalEscrowed(), TOTAL_BUDGET);
        _assertAccounting();

        uint256 beneficiaryBefore = token.balanceOf(beneficiary);
        vault.finalizeAndPay(programId, 0);

        assertEq(token.balanceOf(beneficiary), beneficiaryBefore + MILESTONE_0_AMOUNT);
        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.Paid));
        _assertAccounting();
    }

    function test_ResolveDisputeRevertsForNonReviewer() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 80, 1);

        vm.prank(stranger);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, stranger, reviewerRole)
        );
        vault.resolveDispute(programId, 0, true, false);

        vm.prank(beneficiary);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, beneficiary, reviewerRole)
        );
        vault.resolveDispute(programId, 0, true, false);

        vm.prank(admin);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, admin, reviewerRole)
        );
        vault.resolveDispute(programId, 0, true, false);

        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.Disputed));
    }

    function test_ResolveDisputeRevertsWhenNotDisputed() public {
        uint256 programId = _createDefaultProgram();

        vm.prank(reviewer);
        vm.expectRevert(IGreenCSRVault.DisputeAlreadyResolved.selector);
        vault.resolveDispute(programId, 0, true, false);

        _submit(programId, 0, 80, 1);
        _resolve(programId, 0, true, false);

        vm.prank(reviewer);
        vm.expectRevert(IGreenCSRVault.DisputeAlreadyResolved.selector);
        vault.resolveDispute(programId, 0, true, false);
    }

    function test_ResolveDisputeWorksWhilePaused() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 80, 1);

        vm.prank(pauser);
        vault.pause();

        _resolve(programId, 0, false, false);

        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.Approved));
        _assertAccounting();
    }

    // ---------------------------------------------------------------------
    // Challenge flow
    // ---------------------------------------------------------------------

    function test_ChallengeSuccessLocksBond() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 20, 1);

        uint256 challengerBefore = token.balanceOf(challenger);
        uint256 vaultBefore = token.balanceOf(address(vault));

        vm.expectEmit(true, true, true, true, address(vault));
        emit MilestoneChallenged(programId, 0, challenger, CHALLENGE_BOND);
        _challenge(programId, 0, challenger);

        IGreenCSRVault.Milestone memory m = vault.getMilestone(programId, 0);
        assertEq(uint8(m.status), uint8(IGreenCSRVault.MilestoneStatus.Disputed));
        assertEq(m.challenger, challenger);
        assertEq(m.bondLocked, CHALLENGE_BOND);
        assertEq(token.balanceOf(challenger), challengerBefore - CHALLENGE_BOND);
        assertEq(token.balanceOf(address(vault)), vaultBefore + CHALLENGE_BOND);
        assertEq(vault.totalActiveBonds(), CHALLENGE_BOND);
        assertEq(vault.totalEscrowed(), TOTAL_BUDGET);
        assertEq(vault.totalSlashedBonds(), 0);
        _assertAccounting();
    }

    function test_ChallengeUpholdReturnsBondAndAllowsResubmit() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 20, 1);

        uint256 challengerBefore = token.balanceOf(challenger);
        _challenge(programId, 0, challenger);
        assertEq(token.balanceOf(challenger), challengerBefore - CHALLENGE_BOND);

        vm.expectEmit(true, true, false, true, address(vault));
        emit DisputeResolved(programId, 0, true, false, IGreenCSRVault.MilestoneStatus.Pending);
        _resolve(programId, 0, true, false);

        IGreenCSRVault.Milestone memory m = vault.getMilestone(programId, 0);
        assertEq(uint8(m.status), uint8(IGreenCSRVault.MilestoneStatus.Pending));
        assertEq(m.challenger, address(0));
        assertEq(m.bondLocked, 0);
        assertEq(token.balanceOf(challenger), challengerBefore);
        assertEq(vault.totalActiveBonds(), 0);
        assertEq(vault.totalSlashedBonds(), 0);
        assertEq(vault.totalEscrowed(), TOTAL_BUDGET);
        _assertAccounting();

        // Resubmit with a new nonce and complete the happy path.
        _submit(programId, 0, 20, 2);
        vm.warp(block.timestamp + NORMAL_WINDOW + 1);

        uint256 beneficiaryBefore = token.balanceOf(beneficiary);
        vault.finalizeAndPay(programId, 0);

        assertEq(token.balanceOf(beneficiary), beneficiaryBefore + MILESTONE_0_AMOUNT);
        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.Paid));
        _assertAccounting();
    }

    function test_ChallengeUpholdRejectThenClawback() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 20, 1);

        uint256 challengerBefore = token.balanceOf(challenger);
        _challenge(programId, 0, challenger);

        vm.expectEmit(true, true, false, true, address(vault));
        emit DisputeResolved(programId, 0, true, true, IGreenCSRVault.MilestoneStatus.Rejected);
        _resolve(programId, 0, true, true);

        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.Rejected));
        assertEq(token.balanceOf(challenger), challengerBefore);
        assertEq(vault.totalActiveBonds(), 0);
        assertEq(vault.totalEscrowed(), TOTAL_BUDGET);
        _assertAccounting();

        // Rejected milestones can be clawed back immediately, even before the deadline.
        uint256 sponsorBefore = token.balanceOf(sponsor);
        vm.expectEmit(true, true, true, true, address(vault));
        emit MilestoneClawedBack(programId, 0, sponsor, MILESTONE_0_AMOUNT);
        vm.prank(stranger);
        vault.clawbackExpired(programId, 0);

        assertEq(token.balanceOf(sponsor), sponsorBefore + MILESTONE_0_AMOUNT);
        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.ClawedBack));
        assertEq(vault.totalClawedBack(), MILESTONE_0_AMOUNT);
        assertEq(vault.totalEscrowed(), TOTAL_BUDGET - MILESTONE_0_AMOUNT);
        assertEq(vault.totalPaid(), 0);
        _assertAccounting();
    }

    function test_ChallengeNotUpheldSlashesBondToTreasury() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 20, 1);

        uint256 challengerBefore = token.balanceOf(challenger);
        _challenge(programId, 0, challenger);
        uint256 treasuryBefore = token.balanceOf(treasury);
        uint256 escrowedBefore = vault.totalEscrowed();

        vm.expectEmit(true, true, false, true, address(vault));
        emit DisputeResolved(programId, 0, false, false, IGreenCSRVault.MilestoneStatus.Approved);
        vm.expectEmit(false, false, false, true, address(vault));
        emit MilestoneApproved(programId, 0);
        _resolve(programId, 0, false, false);

        IGreenCSRVault.Milestone memory m = vault.getMilestone(programId, 0);
        assertEq(uint8(m.status), uint8(IGreenCSRVault.MilestoneStatus.Approved));
        assertTrue(m.reviewerApproved);
        assertEq(m.challenger, address(0));
        assertEq(m.bondLocked, 0);
        assertEq(token.balanceOf(treasury), treasuryBefore + CHALLENGE_BOND);
        assertEq(token.balanceOf(challenger), challengerBefore - CHALLENGE_BOND);
        assertEq(vault.totalActiveBonds(), 0);
        assertEq(vault.totalSlashedBonds(), CHALLENGE_BOND);
        assertEq(vault.totalEscrowed(), escrowedBefore);
        _assertAccounting();

        uint256 beneficiaryBefore = token.balanceOf(beneficiary);
        vault.finalizeAndPay(programId, 0);

        assertEq(token.balanceOf(beneficiary), beneficiaryBefore + MILESTONE_0_AMOUNT);
        assertEq(vault.totalPaid(), MILESTONE_0_AMOUNT);
        assertEq(vault.totalEscrowed(), TOTAL_BUDGET - MILESTONE_0_AMOUNT);
        _assertAccounting();
    }

    function test_ChallengeRevertsAfterWindowClosed() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 20, 1);
        vm.warp(NOW + NORMAL_WINDOW + 1);

        vm.prank(challenger);
        vm.expectRevert(IGreenCSRVault.ChallengeWindowClosed.selector);
        vault.challengeMilestone(programId, 0);

        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.ChallengeWindow));
    }

    function test_ChallengeAtExactWindowEndAllowed() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 20, 1);
        vm.warp(NOW + NORMAL_WINDOW);

        _challenge(programId, 0, challenger);

        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.Disputed));
        _assertAccounting();
    }

    function test_ChallengeRevertsOnDoubleChallenge() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 20, 1);
        _challenge(programId, 0, challenger);

        vm.prank(stranger);
        vm.expectRevert(IGreenCSRVault.InvalidMilestoneStatus.selector);
        vault.challengeMilestone(programId, 0);

        vm.prank(challenger);
        vm.expectRevert(IGreenCSRVault.InvalidMilestoneStatus.selector);
        vault.challengeMilestone(programId, 0);
    }

    function test_ChallengeRevertsForPendingMilestone() public {
        uint256 programId = _createDefaultProgram();

        vm.prank(challenger);
        vm.expectRevert(IGreenCSRVault.InvalidMilestoneStatus.selector);
        vault.challengeMilestone(programId, 0);
    }

    function test_ChallengeRevertsWhenPaused() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 20, 1);

        vm.prank(pauser);
        vault.pause();

        vm.prank(challenger);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        vault.challengeMilestone(programId, 0);
    }

    // ---------------------------------------------------------------------
    // Attestation binding & validation
    // ---------------------------------------------------------------------

    function test_SubmitRevertsOnProgramIdMismatch() public {
        uint256 programId = _createDefaultProgram();
        IAttestationGate.LpjAttestation memory att = _lpj(programId + 1, 0, 20, 1);
        bytes memory sig = _sign(att);

        vm.prank(beneficiary);
        vm.expectRevert(IGreenCSRVault.AttestationMismatch.selector);
        vault.submitMilestone(programId, 0, att, sig);

        assertFalse(gate.isLpjNonceUsed(programId + 1, 1));
        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.Pending));
    }

    function test_SubmitRevertsOnMilestoneIdMismatch() public {
        uint256 programId = _createDefaultProgram();
        IAttestationGate.LpjAttestation memory att = _lpj(programId, 1, 20, 1);
        bytes memory sig = _sign(att);

        vm.prank(beneficiary);
        vm.expectRevert(IGreenCSRVault.AttestationMismatch.selector);
        vault.submitMilestone(programId, 0, att, sig);

        assertFalse(gate.isLpjNonceUsed(programId, 1));
        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.Pending));
    }

    function test_SubmitRevertsOnReplayedAttestationNonce() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 20, 1);

        IAttestationGate.LpjAttestation memory att = _lpj(programId, 1, 20, 1); // same nonce, other milestone
        bytes memory sig = _sign(att);

        vm.prank(beneficiary);
        vm.expectRevert(IAttestationGate.NonceAlreadyUsed.selector);
        vault.submitMilestone(programId, 1, att, sig);

        // State changes are rolled back when the gate rejects the attestation.
        assertEq(uint8(vault.getMilestoneStatus(programId, 1)), uint8(IGreenCSRVault.MilestoneStatus.Pending));
        assertEq(vault.getMilestone(programId, 1).reportHash, bytes32(0));
        _assertAccounting();
    }

    function test_SubmitRevertsOnInvalidAttestationSignature() public {
        uint256 programId = _createDefaultProgram();
        IAttestationGate.LpjAttestation memory att = _lpj(programId, 0, 20, 1);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(outsiderKey, gate.digestLpjAttestation(att));
        bytes memory sig = abi.encodePacked(r, s, v);

        vm.prank(beneficiary);
        vm.expectRevert(IAttestationGate.InvalidSigner.selector);
        vault.submitMilestone(programId, 0, att, sig);

        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.Pending));
    }

    function test_SubmitRevertsOnTamperedAttestation() public {
        uint256 programId = _createDefaultProgram();
        IAttestationGate.LpjAttestation memory att = _lpj(programId, 0, 20, 1);
        bytes memory sig = _sign(att);
        att.riskScore = 21;

        vm.prank(beneficiary);
        vm.expectRevert(IAttestationGate.InvalidSigner.selector);
        vault.submitMilestone(programId, 0, att, sig);

        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.Pending));
    }

    // ---------------------------------------------------------------------
    // Submit access & state guards
    // ---------------------------------------------------------------------

    function test_SubmitRevertsForNonBeneficiary() public {
        uint256 programId = _createDefaultProgram();
        IAttestationGate.LpjAttestation memory att = _lpj(programId, 0, 20, 1);
        bytes memory sig = _sign(att);

        vm.prank(stranger);
        vm.expectRevert(IGreenCSRVault.NotBeneficiary.selector);
        vault.submitMilestone(programId, 0, att, sig);

        vm.prank(reviewer);
        vm.expectRevert(IGreenCSRVault.NotBeneficiary.selector);
        vault.submitMilestone(programId, 0, att, sig);

        assertFalse(gate.isLpjNonceUsed(programId, 1));
    }

    function test_SubmitRevertsWhenSbtRevoked() public {
        uint256 programId = _createDefaultProgram();
        IAttestationGate.LpjAttestation memory att = _lpj(programId, 0, 20, 1);
        bytes memory sig = _sign(att);

        vm.prank(verifier);
        sbt.revoke(beneficiary);
        assertFalse(sbt.isVerified(beneficiary));

        vm.prank(beneficiary);
        vm.expectRevert(IGreenCSRVault.BeneficiaryNotVerified.selector);
        vault.submitMilestone(programId, 0, att, sig);

        assertFalse(gate.isLpjNonceUsed(programId, 1));
    }

    function test_SubmitRevertsAfterDeadline() public {
        uint256 programId = _createSingleMilestoneProgram(MILESTONE_0_AMOUNT, uint64(NOW + 1 days));
        vm.warp(NOW + 1 days + 1);

        IAttestationGate.LpjAttestation memory att = _lpj(programId, 0, 20, 1);
        bytes memory sig = _sign(att);

        vm.prank(beneficiary);
        vm.expectRevert(IGreenCSRVault.MilestoneExpired.selector);
        vault.submitMilestone(programId, 0, att, sig);

        assertFalse(gate.isLpjNonceUsed(programId, 1));
    }

    function test_SubmitAtExactDeadlineAllowed() public {
        uint256 programId = _createSingleMilestoneProgram(MILESTONE_0_AMOUNT, uint64(NOW + 1 days));
        vm.warp(NOW + 1 days);

        IAttestationGate.LpjAttestation memory att = _lpj(programId, 0, 20, 1);
        bytes memory sig = _sign(att);

        vm.prank(beneficiary);
        vault.submitMilestone(programId, 0, att, sig);

        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.ChallengeWindow));
    }

    function test_SubmitRevertsWhenNotPending() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 20, 1);

        IAttestationGate.LpjAttestation memory att = _lpj(programId, 0, 20, 2);
        bytes memory sig = _sign(att);

        vm.prank(beneficiary);
        vm.expectRevert(IGreenCSRVault.InvalidMilestoneStatus.selector);
        vault.submitMilestone(programId, 0, att, sig);

        assertFalse(gate.isLpjNonceUsed(programId, 2));
    }

    function test_SubmitRevertsForUnknownProgramAndMilestone() public {
        uint256 programId = _createDefaultProgram();
        IAttestationGate.LpjAttestation memory att = _lpj(programId, 0, 20, 1);
        bytes memory sig = _sign(att);

        vm.prank(beneficiary);
        vm.expectRevert(IGreenCSRVault.ProgramNotFound.selector);
        vault.submitMilestone(999, 0, att, sig);

        vm.prank(beneficiary);
        vm.expectRevert(IGreenCSRVault.MilestoneNotFound.selector);
        vault.submitMilestone(programId, 2, att, sig);
    }

    function test_SubmitRevertsWhenPaused() public {
        uint256 programId = _createDefaultProgram();
        IAttestationGate.LpjAttestation memory att = _lpj(programId, 0, 20, 1);
        bytes memory sig = _sign(att);

        vm.prank(pauser);
        vault.pause();

        vm.prank(beneficiary);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        vault.submitMilestone(programId, 0, att, sig);
    }

    // ---------------------------------------------------------------------
    // Finalize guards & no double payout
    // ---------------------------------------------------------------------

    function test_FinalizeRevertsOnDoublePayout() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 20, 1);
        vm.warp(NOW + NORMAL_WINDOW + 1);
        vault.finalizeAndPay(programId, 0);

        uint256 beneficiaryAfterFirst = token.balanceOf(beneficiary);
        uint256 vaultAfterFirst = token.balanceOf(address(vault));
        uint256 totalPaidAfterFirst = vault.totalPaid();

        vm.expectRevert(IGreenCSRVault.InvalidMilestoneStatus.selector);
        vault.finalizeAndPay(programId, 0);

        assertEq(token.balanceOf(beneficiary), beneficiaryAfterFirst);
        assertEq(token.balanceOf(address(vault)), vaultAfterFirst);
        assertEq(vault.totalPaid(), totalPaidAfterFirst);
        assertEq(vault.totalEscrowed(), TOTAL_BUDGET - MILESTONE_0_AMOUNT);
        _assertAccounting();
    }

    function test_FinalizeRevertsForPendingMilestone() public {
        uint256 programId = _createDefaultProgram();

        vm.expectRevert(IGreenCSRVault.InvalidMilestoneStatus.selector);
        vault.finalizeAndPay(programId, 0);
    }

    function test_FinalizeRevertsForDisputedMilestone() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 80, 1);

        vm.expectRevert(IGreenCSRVault.InvalidMilestoneStatus.selector);
        vault.finalizeAndPay(programId, 0);
    }

    function test_FinalizeRevertsForRejectedMilestone() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 80, 1);
        _resolve(programId, 0, true, true);

        vm.expectRevert(IGreenCSRVault.InvalidMilestoneStatus.selector);
        vault.finalizeAndPay(programId, 0);
    }

    function test_FinalizeRevertsWhenPaused() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 20, 1);
        vm.warp(NOW + NORMAL_WINDOW + 1);

        vm.prank(pauser);
        vault.pause();

        vm.expectRevert(Pausable.EnforcedPause.selector);
        vault.finalizeAndPay(programId, 0);
    }

    function test_ViewsAndActionsRevertForUnknownIds() public {
        vm.expectRevert(IGreenCSRVault.ProgramNotFound.selector);
        vault.getProgram(1);
        vm.expectRevert(IGreenCSRVault.ProgramNotFound.selector);
        vault.isFinalMilestonePaid(1);
        vm.expectRevert(IGreenCSRVault.ProgramNotFound.selector);
        vault.finalizeAndPay(1, 0);
        vm.expectRevert(IGreenCSRVault.ProgramNotFound.selector);
        vault.clawbackExpired(1, 0);

        uint256 programId = _createDefaultProgram();
        vm.expectRevert(IGreenCSRVault.MilestoneNotFound.selector);
        vault.getMilestone(programId, 5);
        vm.expectRevert(IGreenCSRVault.MilestoneNotFound.selector);
        vault.getMilestoneStatus(programId, 5);
        vm.expectRevert(IGreenCSRVault.MilestoneNotFound.selector);
        vault.clawbackExpired(programId, 5);
        vm.prank(challenger);
        vm.expectRevert(IGreenCSRVault.MilestoneNotFound.selector);
        vault.challengeMilestone(programId, 5);
    }

    // ---------------------------------------------------------------------
    // Clawback
    // ---------------------------------------------------------------------

    function test_ClawbackExpiredPendingByThirdParty() public {
        uint256 programId = _createSingleMilestoneProgram(MILESTONE_0_AMOUNT, uint64(NOW + 1 days));

        vm.prank(stranger);
        vm.expectRevert(IGreenCSRVault.MilestoneNotExpired.selector);
        vault.clawbackExpired(programId, 0);

        // Exactly at deadline is still not expired (strictly greater required).
        vm.warp(NOW + 1 days);
        vm.prank(stranger);
        vm.expectRevert(IGreenCSRVault.MilestoneNotExpired.selector);
        vault.clawbackExpired(programId, 0);

        vm.warp(NOW + 1 days + 1);
        uint256 sponsorBefore = token.balanceOf(sponsor);

        vm.expectEmit(true, true, true, true, address(vault));
        emit MilestoneClawedBack(programId, 0, sponsor, MILESTONE_0_AMOUNT);
        vm.prank(stranger);
        vault.clawbackExpired(programId, 0);

        assertEq(token.balanceOf(sponsor), sponsorBefore + MILESTONE_0_AMOUNT);
        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.ClawedBack));
        assertEq(vault.totalEscrowed(), 0);
        assertEq(vault.totalClawedBack(), MILESTONE_0_AMOUNT);
        assertEq(vault.totalPaid(), 0);
        _assertAccounting();

        vm.prank(stranger);
        vm.expectRevert(IGreenCSRVault.InvalidMilestoneStatus.selector);
        vault.clawbackExpired(programId, 0);
    }

    function test_ClawbackRevertsDuringChallengeWindow() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 20, 1);

        // Even after the milestone deadline passes, a ChallengeWindow milestone cannot be clawed back.
        vm.warp(NOW + 8 days);
        vm.prank(stranger);
        vm.expectRevert(IGreenCSRVault.InvalidMilestoneStatus.selector);
        vault.clawbackExpired(programId, 0);

        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.ChallengeWindow));
        _assertAccounting();
    }

    function test_ClawbackRevertsForDisputedMilestone() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 20, 1);
        _challenge(programId, 0, challenger);

        vm.warp(NOW + 8 days);
        vm.prank(stranger);
        vm.expectRevert(IGreenCSRVault.InvalidMilestoneStatus.selector);
        vault.clawbackExpired(programId, 0);

        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.Disputed));
        _assertAccounting();
    }

    function test_ClawbackRevertsForPaidMilestone() public {
        uint256 programId = _createDefaultProgram();
        _submit(programId, 0, 20, 1);
        vm.warp(NOW + NORMAL_WINDOW + 1);
        vault.finalizeAndPay(programId, 0);

        vm.prank(stranger);
        vm.expectRevert(IGreenCSRVault.InvalidMilestoneStatus.selector);
        vault.clawbackExpired(programId, 0);
    }

    function test_ClawbackWorksWhilePaused() public {
        uint256 programId = _createSingleMilestoneProgram(MILESTONE_0_AMOUNT, uint64(NOW + 1 days));
        vm.warp(NOW + 1 days + 1);

        vm.prank(pauser);
        vault.pause();

        vm.prank(stranger);
        vault.clawbackExpired(programId, 0);

        assertEq(uint8(vault.getMilestoneStatus(programId, 0)), uint8(IGreenCSRVault.MilestoneStatus.ClawedBack));
        _assertAccounting();
    }

    // ---------------------------------------------------------------------
    // Pause
    // ---------------------------------------------------------------------

    function test_PauseRevertsForNonPauser() public {
        vm.prank(admin);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, admin, pauserRole)
        );
        vault.pause();

        vm.prank(reviewer);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, reviewer, pauserRole)
        );
        vault.pause();

        vm.prank(stranger);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, stranger, pauserRole)
        );
        vault.pause();

        assertFalse(vault.paused());
    }

    function test_PauseAndUnpauseByPauser() public {
        vm.expectEmit(true, false, false, false, address(vault));
        emit Paused(pauser);
        vm.prank(pauser);
        vault.pause();
        assertTrue(vault.paused());

        vm.expectEmit(true, false, false, false, address(vault));
        emit Unpaused(pauser);
        vm.prank(pauser);
        vault.unpause();
        assertFalse(vault.paused());
    }

    function test_UnpauseRevertsForNonPauser() public {
        vm.prank(pauser);
        vault.pause();

        vm.prank(admin);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, admin, pauserRole)
        );
        vault.unpause();

        assertTrue(vault.paused());
    }

    function test_PauseRevertsWhenAlreadyPaused() public {
        vm.prank(pauser);
        vault.pause();

        vm.prank(pauser);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        vault.pause();
    }

    function test_UnpauseRevertsWhenNotPaused() public {
        vm.prank(pauser);
        vm.expectRevert(Pausable.ExpectedPause.selector);
        vault.unpause();
    }

    // ---------------------------------------------------------------------
    // Accounting across scenarios
    // ---------------------------------------------------------------------

    function test_AccountingAcrossMultipleScenarios() public {
        uint256 programId = _createDefaultProgram(); // 1000 + 2000

        // Milestone 0: challenge -> slash -> pay.
        _submit(programId, 0, 20, 1);
        _challenge(programId, 0, challenger);
        _resolve(programId, 0, false, false);
        vm.warp(NOW + NORMAL_WINDOW + 1);
        vault.finalizeAndPay(programId, 0);
        _assertAccounting();

        // Milestone 1: medium risk -> approve -> pay.
        _submit(programId, 1, 50, 2);
        vm.prank(reviewer);
        vault.approveMediumRisk(programId, 1);
        vm.warp(NOW + NORMAL_WINDOW + EXTENDED_WINDOW + 2);
        vault.finalizeAndPay(programId, 1);
        _assertAccounting();
        assertTrue(vault.isFinalMilestonePaid(programId));

        // Program 2: high risk -> reject -> clawback.
        uint256 program2 = _createSingleMilestoneProgram(MILESTONE_0_AMOUNT, uint64(block.timestamp + 1 days));
        _submit(program2, 0, 80, 1);
        _resolve(program2, 0, true, true);
        vm.prank(stranger);
        vault.clawbackExpired(program2, 0);
        _assertAccounting();

        // Program 3: never submitted -> expire -> clawback.
        uint256 program3 = _createSingleMilestoneProgram(MILESTONE_0_AMOUNT, uint64(block.timestamp + 1 days));
        vm.warp(block.timestamp + 1 days + 1);
        vm.prank(stranger);
        vault.clawbackExpired(program3, 0);
        _assertAccounting();

        assertEq(vault.totalDeposited(), TOTAL_BUDGET + MILESTONE_0_AMOUNT + MILESTONE_0_AMOUNT);
        assertEq(vault.totalPaid(), TOTAL_BUDGET);
        assertEq(vault.totalClawedBack(), MILESTONE_0_AMOUNT * 2);
        assertEq(vault.totalEscrowed(), 0);
        assertEq(vault.totalActiveBonds(), 0);
        assertEq(vault.totalSlashedBonds(), CHALLENGE_BOND);
        assertEq(token.balanceOf(address(vault)), 0);
    }
}
