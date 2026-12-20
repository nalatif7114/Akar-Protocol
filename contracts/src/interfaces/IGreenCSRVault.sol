// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import { IAttestationGate } from "./IAttestationGate.sol";

/// @title IGreenCSRVault
/// @notice Milestone escrow vault for conditional CSR programs with optimistic verification,
///         challenge bonds, and reviewer dispute resolution.
interface IGreenCSRVault {
    /// @notice Lifecycle status of a milestone.
    enum MilestoneStatus {
        Pending,
        ChallengeWindow,
        Disputed,
        Approved,
        Paid,
        Rejected,
        ClawedBack
    }

    /// @notice Program configuration and ownership. `programId` is 1-based.
    struct Program {
        address sponsor;
        address beneficiary;
        address treasury;
        uint256 normalChallengeWindow;
        uint256 extendedChallengeWindow;
        uint256 challengeBond;
        uint256 milestoneCount;
    }

    /// @notice Per-milestone escrow state. `milestoneId` is the 0-based index in the program's array.
    struct Milestone {
        uint256 amount;
        uint64 deadline;
        MilestoneStatus status;
        bytes32 reportHash;
        uint16 riskScore;
        uint256 challengeEndTime;
        bool requiresReviewerApproval;
        bool reviewerApproved;
        address challenger;
        uint256 bondLocked;
    }

    /// @notice Thrown when a required address is the zero address.
    error ZeroAddress();

    /// @notice Thrown when a milestone amount is zero.
    error ZeroAmount();

    /// @notice Thrown when challenge window or bond configuration is invalid.
    error InvalidProgramConfig();

    /// @notice Thrown when milestone amount/deadline arrays are empty or have mismatched lengths.
    error InvalidMilestoneArray();

    /// @notice Thrown when a milestone deadline is not in the future.
    error InvalidDeadline();

    /// @notice Thrown when the referenced program does not exist.
    error ProgramNotFound();

    /// @notice Thrown when the referenced milestone does not exist.
    error MilestoneNotFound();

    /// @notice Thrown when the caller is not the program beneficiary.
    error NotBeneficiary();

    /// @notice Thrown when the beneficiary does not hold a valid BeneficiarySBT.
    error BeneficiaryNotVerified();

    /// @notice Thrown when the milestone is not in the required status for the action.
    error InvalidMilestoneStatus();

    /// @notice Thrown when the LPJ attestation program/milestone ids do not match the call arguments.
    error AttestationMismatch();

    /// @notice Thrown when submitting a milestone after its deadline.
    error MilestoneExpired();

    /// @notice Thrown when clawing back a Pending milestone before its deadline.
    error MilestoneNotExpired();

    /// @notice Thrown when finalizing while the challenge window is still open.
    error ChallengeWindowActive();

    /// @notice Thrown when challenging after the challenge window has ended.
    error ChallengeWindowClosed();

    /// @notice Thrown when finalizing a medium-risk milestone without reviewer approval.
    error ReviewerApprovalRequired();

    /// @notice Thrown when resolving a dispute that is not open (never disputed or already resolved).
    error DisputeAlreadyResolved();

    /// @notice Emitted when a new program is created and funded.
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

    /// @notice Emitted when a beneficiary submits a milestone with a valid LPJ attestation.
    event MilestoneSubmitted(
        uint256 indexed programId,
        uint256 indexed milestoneId,
        address indexed beneficiary,
        bytes32 reportHash,
        uint16 riskScore,
        MilestoneStatus status,
        uint256 challengeEndTime,
        bool requiresReviewerApproval
    );

    /// @notice Emitted when a reviewer approves a medium-risk milestone during its challenge window.
    event MediumRiskApproved(uint256 indexed programId, uint256 indexed milestoneId, address indexed reviewer);

    /// @notice Emitted when a challenge is opened and the challenge bond is locked.
    event MilestoneChallenged(
        uint256 indexed programId, uint256 indexed milestoneId, address indexed challenger, uint256 bondLocked
    );

    /// @notice Emitted when a reviewer resolves a dispute.
    event DisputeResolved(
        uint256 indexed programId,
        uint256 indexed milestoneId,
        bool upholdChallenge,
        bool rejectMilestone,
        MilestoneStatus newStatus
    );

    /// @notice Emitted when a milestone becomes approved (auto after window, dispute rejection, or finalize).
    event MilestoneApproved(uint256 indexed programId, uint256 indexed milestoneId);

    /// @notice Emitted when a milestone payout is transferred to the beneficiary.
    event MilestonePaid(
        uint256 indexed programId, uint256 indexed milestoneId, address indexed beneficiary, uint256 amount
    );

    /// @notice Emitted when an expired or rejected milestone is refunded to the sponsor.
    event MilestoneClawedBack(
        uint256 indexed programId, uint256 indexed milestoneId, address indexed sponsor, uint256 amount
    );

    /// @notice Creates and funds a new program with the given milestones. Returns the new 1-based program id.
    function createProgram(
        address beneficiary,
        address treasury,
        uint256 normalChallengeWindow,
        uint256 extendedChallengeWindow,
        uint256 challengeBond,
        uint256[] calldata milestoneAmounts,
        uint64[] calldata milestoneDeadlines
    ) external returns (uint256 programId);

    /// @notice Submits a milestone with an LPJ attestation and enters the risk-tiered flow.
    function submitMilestone(
        uint256 programId,
        uint256 milestoneId,
        IAttestationGate.LpjAttestation calldata att,
        bytes calldata sig
    ) external;

    /// @notice Reviewer approval for a medium-risk milestone inside its challenge window.
    function approveMediumRisk(uint256 programId, uint256 milestoneId) external;

    /// @notice Permissionless challenge of a milestone while its challenge window is active.
    function challengeMilestone(uint256 programId, uint256 milestoneId) external;

    /// @notice Reviewer resolution of a disputed milestone.
    function resolveDispute(uint256 programId, uint256 milestoneId, bool upholdChallenge, bool rejectMilestone) external;

    /// @notice Finalizes an approved (or expired-window) milestone and pays the beneficiary.
    function finalizeAndPay(uint256 programId, uint256 milestoneId) external;

    /// @notice Refunds an expired Pending or Rejected milestone to the sponsor.
    function clawbackExpired(uint256 programId, uint256 milestoneId) external;

    /// @notice Pauses state-changing user flows. Restricted to `PAUSER_ROLE`.
    function pause() external;

    /// @notice Unpauses the vault. Restricted to `PAUSER_ROLE`.
    function unpause() external;

    /// @notice Returns the program configuration.
    function getProgram(uint256 programId) external view returns (Program memory);

    /// @notice Returns the full milestone state.
    function getMilestone(uint256 programId, uint256 milestoneId) external view returns (Milestone memory);

    /// @notice Returns the milestone status.
    function getMilestoneStatus(uint256 programId, uint256 milestoneId) external view returns (MilestoneStatus);

    /// @notice Returns true when the last milestone of the program has been paid.
    function isFinalMilestonePaid(uint256 programId) external view returns (bool);

    // ---------------------------------------------------------------------
    // Accounting getters (escrow and bonds are tracked separately)
    // ---------------------------------------------------------------------

    /// @notice Total settlement tokens deposited across all programs.
    function totalDeposited() external view returns (uint256);

    /// @notice Total settlement tokens paid out to beneficiaries.
    function totalPaid() external view returns (uint256);

    /// @notice Total settlement tokens still held for unpaid milestones.
    function totalEscrowed() external view returns (uint256);

    /// @notice Total settlement tokens refunded to sponsors.
    function totalClawedBack() external view returns (uint256);

    /// @notice Total challenge bonds currently locked in active disputes.
    function totalActiveBonds() external view returns (uint256);

    /// @notice Total challenge bonds slashed to treasuries.
    function totalSlashedBonds() external view returns (uint256);
}
