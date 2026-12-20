// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import { AccessControl } from "@openzeppelin/contracts/access/AccessControl.sol";
import { Pausable } from "@openzeppelin/contracts/utils/Pausable.sol";
import { ReentrancyGuard } from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import { IBeneficiarySBT } from "./interfaces/IBeneficiarySBT.sol";
import { IAttestationGate } from "./interfaces/IAttestationGate.sol";
import { IGreenCSRVault } from "./interfaces/IGreenCSRVault.sol";

/// @title GreenCSRVault
/// @notice Conditional CSR milestone escrow with optimistic verification, risk-tiered challenge windows,
///         challenge bonds, and reviewer dispute resolution.
/// @dev Escrow funds and challenge bonds are tracked with separate internal accounting; token balances are
///      never used to compute distributions. All token movements follow Checks-Effects-Interactions and
///      use SafeERC20 behind ReentrancyGuard.
contract GreenCSRVault is IGreenCSRVault, AccessControl, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    bytes32 public constant REVIEWER_ROLE = keccak256("REVIEWER_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");

    IERC20 public immutable settlementToken;
    IBeneficiarySBT public immutable beneficiarySBT;
    IAttestationGate public immutable attestationGate;

    uint256 private _nextProgramId = 1;

    mapping(uint256 programId => Program) private _programs;
    mapping(uint256 programId => mapping(uint256 milestoneId => Milestone)) private _milestones;

    uint256 public override totalDeposited;
    uint256 public override totalPaid;
    uint256 public override totalEscrowed;
    uint256 public override totalClawedBack;
    uint256 public override totalActiveBonds;
    uint256 public override totalSlashedBonds;

    constructor(address admin, address settlementToken_, address beneficiarySBT_, address attestationGate_) {
        if (
            admin == address(0) || settlementToken_ == address(0) || beneficiarySBT_ == address(0)
                || attestationGate_ == address(0)
        ) {
            revert ZeroAddress();
        }

        _grantRole(DEFAULT_ADMIN_ROLE, admin);

        settlementToken = IERC20(settlementToken_);
        beneficiarySBT = IBeneficiarySBT(beneficiarySBT_);
        attestationGate = IAttestationGate(attestationGate_);
    }

    // ---------------------------------------------------------------------
    // Pause
    // ---------------------------------------------------------------------

    /// @inheritdoc IGreenCSRVault
    function pause() external onlyRole(PAUSER_ROLE) {
        _pause();
    }

    /// @inheritdoc IGreenCSRVault
    function unpause() external onlyRole(PAUSER_ROLE) {
        _unpause();
    }

    // ---------------------------------------------------------------------
    // Program creation
    // ---------------------------------------------------------------------

    /// @inheritdoc IGreenCSRVault
    function createProgram(
        address beneficiary,
        address treasury,
        uint256 normalChallengeWindow,
        uint256 extendedChallengeWindow,
        uint256 challengeBond,
        uint256[] calldata milestoneAmounts,
        uint64[] calldata milestoneDeadlines
    ) external nonReentrant whenNotPaused returns (uint256 programId) {
        if (beneficiary == address(0) || treasury == address(0)) {
            revert ZeroAddress();
        }
        if (!beneficiarySBT.isVerified(beneficiary)) revert BeneficiaryNotVerified();
        if (normalChallengeWindow == 0 || extendedChallengeWindow < normalChallengeWindow || challengeBond == 0) {
            revert InvalidProgramConfig();
        }

        uint256 milestoneCount = milestoneAmounts.length;
        if (milestoneCount == 0 || milestoneCount != milestoneDeadlines.length) revert InvalidMilestoneArray();

        uint256 totalBudget = 0;
        for (uint256 i = 0; i < milestoneCount; ++i) {
            uint256 amount = milestoneAmounts[i];
            // forge-lint: disable-next-line(require-revert-in-loop)
            if (amount == 0) revert ZeroAmount();
            // forge-lint: disable-next-line(block-timestamp, require-revert-in-loop)
            if (milestoneDeadlines[i] <= block.timestamp) revert InvalidDeadline();
            totalBudget += amount;
        }

        programId = _nextProgramId++;
        Program storage program = _programs[programId];
        program.sponsor = msg.sender;
        program.beneficiary = beneficiary;
        program.treasury = treasury;
        program.normalChallengeWindow = normalChallengeWindow;
        program.extendedChallengeWindow = extendedChallengeWindow;
        program.challengeBond = challengeBond;
        program.milestoneCount = milestoneCount;

        for (uint256 i = 0; i < milestoneCount; ++i) {
            Milestone storage milestone = _milestones[programId][i];
            milestone.amount = milestoneAmounts[i];
            milestone.deadline = milestoneDeadlines[i];
            milestone.status = MilestoneStatus.Pending;
        }

        totalDeposited += totalBudget;
        totalEscrowed += totalBudget;

        emit ProgramCreated(
            programId,
            msg.sender,
            beneficiary,
            treasury,
            normalChallengeWindow,
            extendedChallengeWindow,
            challengeBond,
            totalBudget,
            milestoneCount
        );

        settlementToken.safeTransferFrom(msg.sender, address(this), totalBudget);
    }

    // ---------------------------------------------------------------------
    // Milestone submission & review
    // ---------------------------------------------------------------------

    /// @inheritdoc IGreenCSRVault
    function submitMilestone(
        uint256 programId,
        uint256 milestoneId,
        IAttestationGate.LpjAttestation calldata att,
        bytes calldata sig
    ) external nonReentrant whenNotPaused {
        Program storage program = _requireProgram(programId);
        Milestone storage milestone = _requireMilestone(programId, milestoneId);

        if (msg.sender != program.beneficiary) revert NotBeneficiary();
        if (!beneficiarySBT.isVerified(msg.sender)) revert BeneficiaryNotVerified();
        if (milestone.status != MilestoneStatus.Pending) revert InvalidMilestoneStatus();
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp > milestone.deadline) revert MilestoneExpired();
        if (att.programId != programId || att.milestoneId != milestoneId) revert AttestationMismatch();

        milestone.reportHash = att.reportHash;
        milestone.riskScore = att.riskScore;
        milestone.reviewerApproved = false;
        milestone.challenger = address(0);
        milestone.bondLocked = 0;

        if (att.riskScore <= 30) {
            milestone.status = MilestoneStatus.ChallengeWindow;
            milestone.challengeEndTime = block.timestamp + program.normalChallengeWindow;
            milestone.requiresReviewerApproval = false;
        } else if (att.riskScore <= 70) {
            milestone.status = MilestoneStatus.ChallengeWindow;
            milestone.challengeEndTime = block.timestamp + program.extendedChallengeWindow;
            milestone.requiresReviewerApproval = true;
        } else {
            milestone.status = MilestoneStatus.Disputed;
            milestone.challengeEndTime = 0;
            milestone.requiresReviewerApproval = true;
        }

        emit MilestoneSubmitted(
            programId,
            milestoneId,
            msg.sender,
            att.reportHash,
            att.riskScore,
            milestone.status,
            milestone.challengeEndTime,
            milestone.requiresReviewerApproval
        );

        // Interaction last (CEI): gate validates the LPJ signature, role, bounds, deadline and nonce.
        // If it reverts, all effects above are rolled back.
        // forge-lint: disable-next-line(unused-return, reentrancy-no-eth)
        attestationGate.consumeLpjAttestation(att, sig);
    }

    /// @inheritdoc IGreenCSRVault
    function approveMediumRisk(uint256 programId, uint256 milestoneId) external onlyRole(REVIEWER_ROLE) whenNotPaused {
        _requireProgram(programId);
        Milestone storage milestone = _requireMilestone(programId, milestoneId);

        if (
            milestone.status != MilestoneStatus.ChallengeWindow || !milestone.requiresReviewerApproval
                || milestone.reviewerApproved
        ) {
            revert InvalidMilestoneStatus();
        }

        milestone.reviewerApproved = true;

        emit MediumRiskApproved(programId, milestoneId, msg.sender);
    }

    // ---------------------------------------------------------------------
    // Challenge & dispute resolution
    // ---------------------------------------------------------------------

    /// @inheritdoc IGreenCSRVault
    function challengeMilestone(uint256 programId, uint256 milestoneId) external nonReentrant whenNotPaused {
        Program storage program = _requireProgram(programId);
        Milestone storage milestone = _requireMilestone(programId, milestoneId);

        if (milestone.status != MilestoneStatus.ChallengeWindow) revert InvalidMilestoneStatus();
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp > milestone.challengeEndTime) revert ChallengeWindowClosed();

        uint256 bond = program.challengeBond;

        milestone.status = MilestoneStatus.Disputed;
        milestone.challenger = msg.sender;
        milestone.bondLocked = bond;
        totalActiveBonds += bond;

        emit MilestoneChallenged(programId, milestoneId, msg.sender, bond);

        settlementToken.safeTransferFrom(msg.sender, address(this), bond);
    }

    /// @inheritdoc IGreenCSRVault
    function resolveDispute(uint256 programId, uint256 milestoneId, bool upholdChallenge, bool rejectMilestone)
        external
        nonReentrant
        onlyRole(REVIEWER_ROLE)
    {
        Program storage program = _requireProgram(programId);
        Milestone storage milestone = _requireMilestone(programId, milestoneId);

        if (milestone.status != MilestoneStatus.Disputed) revert DisputeAlreadyResolved();

        uint256 bond = milestone.bondLocked;
        address challenger = milestone.challenger;
        milestone.bondLocked = 0;
        milestone.challenger = address(0);

        if (upholdChallenge) {
            if (rejectMilestone) {
                milestone.status = MilestoneStatus.Rejected;
            } else {
                milestone.status = MilestoneStatus.Pending;
                milestone.reportHash = bytes32(0);
                milestone.riskScore = 0;
                milestone.challengeEndTime = 0;
                milestone.requiresReviewerApproval = false;
                milestone.reviewerApproved = false;
            }

            emit DisputeResolved(programId, milestoneId, upholdChallenge, rejectMilestone, milestone.status);

            // Auto-disputes (riskScore > 70) have no challenger and bond == 0: never transfer to address(0).
            if (bond > 0) {
                totalActiveBonds -= bond;
                settlementToken.safeTransfer(challenger, bond);
            }
        } else {
            milestone.status = MilestoneStatus.Approved;
            milestone.reviewerApproved = true;

            emit DisputeResolved(programId, milestoneId, upholdChallenge, rejectMilestone, milestone.status);
            emit MilestoneApproved(programId, milestoneId);

            if (bond > 0) {
                totalActiveBonds -= bond;
                totalSlashedBonds += bond;
                // Slashed bonds go to the program treasury, never into escrow accounting.
                settlementToken.safeTransfer(program.treasury, bond);
            }
        }
    }

    // ---------------------------------------------------------------------
    // Finalization & clawback
    // ---------------------------------------------------------------------

    /// @inheritdoc IGreenCSRVault
    function finalizeAndPay(uint256 programId, uint256 milestoneId) external nonReentrant whenNotPaused {
        Program storage program = _requireProgram(programId);
        Milestone storage milestone = _requireMilestone(programId, milestoneId);

        if (milestone.status == MilestoneStatus.ChallengeWindow) {
            // forge-lint: disable-next-line(block-timestamp)
            if (block.timestamp <= milestone.challengeEndTime) revert ChallengeWindowActive();
            if (milestone.requiresReviewerApproval && !milestone.reviewerApproved) {
                revert ReviewerApprovalRequired();
            }
            emit MilestoneApproved(programId, milestoneId);
        } else if (milestone.status != MilestoneStatus.Approved) {
            revert InvalidMilestoneStatus();
        }

        uint256 amount = milestone.amount;

        milestone.status = MilestoneStatus.Paid;
        totalEscrowed -= amount;
        totalPaid += amount;

        emit MilestonePaid(programId, milestoneId, program.beneficiary, amount);

        settlementToken.safeTransfer(program.beneficiary, amount);
    }

    /// @inheritdoc IGreenCSRVault
    function clawbackExpired(uint256 programId, uint256 milestoneId) external nonReentrant {
        Program storage program = _requireProgram(programId);
        Milestone storage milestone = _requireMilestone(programId, milestoneId);

        if (milestone.status == MilestoneStatus.Pending) {
            // forge-lint: disable-next-line(block-timestamp)
            if (block.timestamp <= milestone.deadline) revert MilestoneNotExpired();
        } else if (milestone.status != MilestoneStatus.Rejected) {
            revert InvalidMilestoneStatus();
        }

        uint256 amount = milestone.amount;

        milestone.status = MilestoneStatus.ClawedBack;
        totalEscrowed -= amount;
        totalClawedBack += amount;

        emit MilestoneClawedBack(programId, milestoneId, program.sponsor, amount);

        settlementToken.safeTransfer(program.sponsor, amount);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    /// @inheritdoc IGreenCSRVault
    function getProgram(uint256 programId) external view returns (Program memory) {
        _requireProgram(programId);
        return _programs[programId];
    }

    /// @inheritdoc IGreenCSRVault
    function getMilestone(uint256 programId, uint256 milestoneId) external view returns (Milestone memory) {
        _requireMilestone(programId, milestoneId);
        return _milestones[programId][milestoneId];
    }

    /// @inheritdoc IGreenCSRVault
    function getMilestoneStatus(uint256 programId, uint256 milestoneId) external view returns (MilestoneStatus) {
        return _requireMilestone(programId, milestoneId).status;
    }

    /// @inheritdoc IGreenCSRVault
    function isFinalMilestonePaid(uint256 programId) external view returns (bool) {
        Program storage program = _requireProgram(programId);
        uint256 finalMilestoneId = program.milestoneCount - 1;
        return _milestones[programId][finalMilestoneId].status == MilestoneStatus.Paid;
    }

    // ---------------------------------------------------------------------
    // Internal helpers
    // ---------------------------------------------------------------------

    function _requireProgram(uint256 programId) private view returns (Program storage program) {
        program = _programs[programId];
        if (program.sponsor == address(0)) revert ProgramNotFound();
    }

    function _requireMilestone(uint256 programId, uint256 milestoneId)
        private
        view
        returns (Milestone storage milestone)
    {
        Program storage program = _requireProgram(programId);
        if (milestoneId >= program.milestoneCount) revert MilestoneNotFound();
        milestone = _milestones[programId][milestoneId];
    }
}
