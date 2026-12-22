// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import { Vm } from "forge-std/Vm.sol";
import { StdUtils } from "forge-std/StdUtils.sol";
import { MockIDRX } from "../../src/mocks/MockIDRX.sol";
import { BeneficiarySBT } from "../../src/BeneficiarySBT.sol";
import { AttestationGate } from "../../src/AttestationGate.sol";
import { IAttestationGate } from "../../src/interfaces/IAttestationGate.sol";
import { GreenCSRVault } from "../../src/GreenCSRVault.sol";
import { IGreenCSRVault } from "../../src/interfaces/IGreenCSRVault.sol";
import { ImpactRegistry1155 } from "../../src/ImpactRegistry1155.sol";
import { IImpactRegistry1155 } from "../../src/interfaces/IImpactRegistry1155.sol";

/// @title AkarProtocolHandler
/// @notice Stateful invariant handler that drives the full BakauVault protocol through fixed actors.
contract AkarProtocolHandler is StdUtils {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    uint256 public constant INITIAL_ACTOR_FUNDS = 100_000_000e6;
    uint256 public constant MAX_PROGRAMS = 12;
    uint256 public constant MAX_MILESTONES = 3;
    uint256 public constant MIN_AMOUNT = 1_000_000;
    uint256 public constant MAX_AMOUNT = 100_000_000_000;
    uint256 public constant CHALLENGE_BOND = 1_000_000;
    uint256 public constant NORMAL_WINDOW = 120;
    uint256 public constant EXTENDED_WINDOW = 300;
    uint256 public constant MIN_WARP = 1;
    uint256 public constant MAX_WARP = 3 days;

    MockIDRX public immutable token;
    BeneficiarySBT public immutable sbt;
    AttestationGate public immutable gate;
    GreenCSRVault public immutable vault;
    ImpactRegistry1155 public immutable registry;

    uint256 private immutable nlpAuditorKey;
    uint256 private immutable geoOracleKey;

    address[] public sponsors;
    address[] public beneficiaries;
    address[] public challengers;
    address public treasury;
    address public reviewer;
    address public pauser;
    address public issuer;
    address public recipient;

    // Accounting ghosts.
    uint256 public ghost_totalMinted;
    uint256 public ghost_totalDeposited;
    uint256 public ghost_totalPaid;
    uint256 public ghost_totalClawedBack;
    uint256 public ghost_bondsIn;
    uint256 public ghost_bondsRefunded;
    uint256 public ghost_bondsSlashed;
    mapping(uint256 programId => mapping(uint256 milestoneId => uint256 count)) public ghost_paidCount;

    // Vault terminal state ghosts.
    mapping(uint256 programId => mapping(uint256 milestoneId => uint8 status)) public ghost_terminalVaultStatus;

    // Nonce and latest attestation samples for replay probes.
    mapping(uint256 programId => uint256 nonce) public nextLpjNonce;
    mapping(uint256 programId => uint256 nonce) public nextGeoNonce;
    mapping(uint256 programId => IAttestationGate.LpjAttestation att) public lastUsedLpjAtt;
    mapping(uint256 programId => bytes sig) public lastUsedLpjSig;
    mapping(uint256 programId => IAttestationGate.GeoAttestation att) public lastUsedGeoAtt;
    mapping(uint256 programId => bytes sig) public lastUsedGeoSig;
    mapping(uint256 programId => bool hasSample) public hasLpjSample;
    mapping(uint256 programId => bool hasSample) public hasGeoSample;

    // Registry and geo ghosts.
    uint256 public programCount;
    uint256 public nextParcelId;
    uint256[] public mintedTokenIds;
    bytes32[] public ghost_mintedParcelRoots;
    mapping(uint256 programId => uint64 observedAt) public ghost_prevObservedAt;
    mapping(uint256 tokenId => uint256 amount) public ghost_retiredAmount;
    mapping(uint256 tokenId => uint8 status) public ghost_terminalCertStatus;
    uint256 public ghost_illegalActionSucceeded;

    constructor(
        MockIDRX token_,
        BeneficiarySBT sbt_,
        AttestationGate gate_,
        GreenCSRVault vault_,
        ImpactRegistry1155 registry_,
        uint256 nlpAuditorKey_,
        uint256 geoOracleKey_
    ) {
        token = token_;
        sbt = sbt_;
        gate = gate_;
        vault = vault_;
        registry = registry_;
        nlpAuditorKey = nlpAuditorKey_;
        geoOracleKey = geoOracleKey_;

        sponsors.push(_actor("sponsor-0"));
        sponsors.push(_actor("sponsor-1"));
        beneficiaries.push(_actor("beneficiary-0"));
        beneficiaries.push(_actor("beneficiary-1"));
        challengers.push(_actor("challenger-0"));
        challengers.push(_actor("challenger-1"));
        challengers.push(_actor("challenger-2"));
        treasury = _actor("treasury");
        reviewer = _actor("reviewer");
        pauser = _actor("pauser");
        issuer = _actor("issuer");
        recipient = _actor("recipient");

        ghost_totalMinted = INITIAL_ACTOR_FUNDS * (sponsors.length + challengers.length);
    }

    function mintedTokenCount() external view returns (uint256) {
        return mintedTokenIds.length;
    }

    // ---------------------------------------------------------------------
    // Actions
    // ---------------------------------------------------------------------

    function warpTime(uint256 delta) external {
        uint256 jump = bound(delta, MIN_WARP, MAX_WARP);
        vm.warp(_now() + jump);
    }

    function togglePause() external {
        bool vaultPaused = vault.paused();
        bool registryPaused = registry.paused();

        vm.startPrank(pauser);
        if (vaultPaused) {
            vault.unpause();
        } else {
            vault.pause();
        }
        if (registryPaused) {
            registry.unpause();
        } else {
            registry.pause();
        }
        vm.stopPrank();
    }

    function toggleBeneficiarySbt(uint256 benIdx) external {
        uint256 idx = bound(benIdx, 0, beneficiaries.length - 1);
        address ben = beneficiaries[idx];
        if (sbt.isVerified(ben)) {
            sbt.revoke(ben);
        } else {
            sbt.mint(ben);
        }
    }

    function createProgram(uint256 sponsorIdx, uint256 benIdx, uint256 milestoneCountSeed, uint256 amountSeed)
        external
    {
        if (programCount >= MAX_PROGRAMS || vault.paused()) return;

        uint256 sIdx = bound(sponsorIdx, 0, sponsors.length - 1);
        uint256 bIdx = bound(benIdx, 0, beneficiaries.length - 1);
        address sponsor = sponsors[sIdx];
        address ben = beneficiaries[bIdx];
        if (!sbt.isVerified(ben)) return;

        uint256 milestoneCount = bound(milestoneCountSeed, 1, MAX_MILESTONES);
        uint256[] memory amounts = new uint256[](milestoneCount);
        uint64[] memory deadlines = new uint64[](milestoneCount);
        uint256 totalBudget = 0;
        uint256 nowTs = _now();

        for (uint256 i = 0; i < milestoneCount; ++i) {
            uint256 amount = bound(
                uint256(keccak256(abi.encode(amountSeed, i))),
                MIN_AMOUNT,
                MAX_AMOUNT
            );
            amounts[i] = amount;
            totalBudget += amount;
            deadlines[i] = uint64(nowTs + 1 days + i * 1 days);
        }

        if (token.balanceOf(sponsor) < totalBudget) return;
        if (token.allowance(sponsor, address(vault)) < totalBudget) return;

        vm.prank(sponsor);
        uint256 programId = vault.createProgram(
            ben, treasury, NORMAL_WINDOW, EXTENDED_WINDOW, CHALLENGE_BOND, amounts, deadlines
        );
        programCount = programId;
        ghost_totalDeposited += totalBudget;
    }

    function submitMilestone(uint256 progSeed, uint256 msSeed, uint256 riskSeed) external {
        if (programCount == 0 || vault.paused()) return;

        uint256 programId = bound(progSeed, 1, programCount);
        IGreenCSRVault.Program memory program = vault.getProgram(programId);
        uint256 milestoneId = bound(msSeed, 0, program.milestoneCount - 1);
        IGreenCSRVault.Milestone memory ms = vault.getMilestone(programId, milestoneId);

        if (ms.status != IGreenCSRVault.MilestoneStatus.Pending) return;
        uint256 nowTs = _now();
        if (nowTs > ms.deadline) return;
        if (!sbt.isVerified(program.beneficiary)) return;

        uint256 nonce = nextLpjNonce[programId];
        IAttestationGate.LpjAttestation memory att = IAttestationGate.LpjAttestation({
            programId: programId,
            milestoneId: milestoneId,
            reportHash: keccak256(abi.encode("report", programId, milestoneId, nonce)),
            riskScore: uint16(bound(riskSeed, 0, 100)),
            nonce: nonce,
            deadline: nowTs + 1 hours
        });
        bytes memory sig = _signLpj(att);

        vm.prank(program.beneficiary);
        vault.submitMilestone(programId, milestoneId, att, sig);

        lastUsedLpjAtt[programId] = att;
        lastUsedLpjSig[programId] = sig;
        hasLpjSample[programId] = true;
        nextLpjNonce[programId] = nonce + 1;
    }

    function approveMediumRisk(uint256 progSeed, uint256 msSeed) external {
        if (programCount == 0 || vault.paused()) return;

        uint256 programId = bound(progSeed, 1, programCount);
        IGreenCSRVault.Program memory program = vault.getProgram(programId);
        uint256 milestoneId = bound(msSeed, 0, program.milestoneCount - 1);
        IGreenCSRVault.Milestone memory ms = vault.getMilestone(programId, milestoneId);

        if (
            ms.status != IGreenCSRVault.MilestoneStatus.ChallengeWindow || !ms.requiresReviewerApproval
                || ms.reviewerApproved
        ) return;

        vm.prank(reviewer);
        vault.approveMediumRisk(programId, milestoneId);
    }

    function challengeMilestone(uint256 progSeed, uint256 msSeed, uint256 chIdx) external {
        if (programCount == 0 || vault.paused()) return;

        uint256 programId = bound(progSeed, 1, programCount);
        IGreenCSRVault.Program memory program = vault.getProgram(programId);
        uint256 milestoneId = bound(msSeed, 0, program.milestoneCount - 1);
        IGreenCSRVault.Milestone memory ms = vault.getMilestone(programId, milestoneId);

        if (ms.status != IGreenCSRVault.MilestoneStatus.ChallengeWindow) return;
        if (_now() > ms.challengeEndTime) return;

        uint256 idx = bound(chIdx, 0, challengers.length - 1);
        address challenger = challengers[idx];
        uint256 bond = program.challengeBond;
        if (bond == 0 || token.balanceOf(challenger) < bond) return;
        if (token.allowance(challenger, address(vault)) < bond) return;

        vm.prank(challenger);
        vault.challengeMilestone(programId, milestoneId);
        ghost_bondsIn += bond;
    }

    function resolveDispute(uint256 progSeed, uint256 msSeed, bool upholdChallenge, bool rejectMilestone)
        external
    {
        if (programCount == 0) return;

        uint256 programId = bound(progSeed, 1, programCount);
        IGreenCSRVault.Program memory program = vault.getProgram(programId);
        uint256 milestoneId = bound(msSeed, 0, program.milestoneCount - 1);
        IGreenCSRVault.Milestone memory ms = vault.getMilestone(programId, milestoneId);

        if (ms.status != IGreenCSRVault.MilestoneStatus.Disputed) return;

        address challenger = ms.challenger;
        uint256 bond = ms.bondLocked;
        if (bond > 0 && challenger == address(0)) return;

        vm.prank(reviewer);
        vault.resolveDispute(programId, milestoneId, upholdChallenge, rejectMilestone);

        if (bond > 0) {
            if (upholdChallenge) {
                ghost_bondsRefunded += bond;
            } else {
                ghost_bondsSlashed += bond;
            }
        }
    }

    function finalizeAndPay(uint256 progSeed, uint256 msSeed) external {
        if (programCount == 0 || vault.paused()) return;

        uint256 programId = bound(progSeed, 1, programCount);
        IGreenCSRVault.Program memory program = vault.getProgram(programId);
        uint256 milestoneId = bound(msSeed, 0, program.milestoneCount - 1);
        IGreenCSRVault.Milestone memory ms = vault.getMilestone(programId, milestoneId);

        bool canFinalize = ms.status == IGreenCSRVault.MilestoneStatus.Approved;
        if (ms.status == IGreenCSRVault.MilestoneStatus.ChallengeWindow) {
            if (_now() <= ms.challengeEndTime) return;
            if (ms.requiresReviewerApproval && !ms.reviewerApproved) return;
            canFinalize = true;
        }
        if (!canFinalize) return;

        uint256 amount = ms.amount;
        vault.finalizeAndPay(programId, milestoneId);
        ghost_totalPaid += amount;
        ghost_paidCount[programId][milestoneId] += 1;
        ghost_terminalVaultStatus[programId][milestoneId] =
            uint8(IGreenCSRVault.MilestoneStatus.Paid);
    }

    function clawbackExpired(uint256 progSeed, uint256 msSeed) external {
        if (programCount == 0) return;

        uint256 programId = bound(progSeed, 1, programCount);
        IGreenCSRVault.Program memory program = vault.getProgram(programId);
        uint256 milestoneId = bound(msSeed, 0, program.milestoneCount - 1);
        IGreenCSRVault.Milestone memory ms = vault.getMilestone(programId, milestoneId);

        bool eligible = (ms.status == IGreenCSRVault.MilestoneStatus.Pending && _now() > ms.deadline)
            || ms.status == IGreenCSRVault.MilestoneStatus.Rejected;
        if (!eligible) return;

        uint256 amount = ms.amount;
        vault.clawbackExpired(programId, milestoneId);
        ghost_totalClawedBack += amount;
        ghost_terminalVaultStatus[programId][milestoneId] =
            uint8(IGreenCSRVault.MilestoneStatus.ClawedBack);
    }

    function mintImpactCertificate(
        uint256 progSeed,
        uint256 amountSeed,
        uint256 ndviSeed,
        uint256 hotspotSeed
    ) external {
        if (programCount == 0 || registry.paused()) return;

        uint256 programId = bound(progSeed, 1, programCount);
        if (!vault.isFinalMilestonePaid(programId)) return;

        uint256 nowTs = _now();
        uint256 vintageYear = 2026 + mintedTokenIds.length;

        {
            uint256 tokenId = registry.computeTokenId(programId, vintageYear);
            if (registry.getStatus(tokenId) != IImpactRegistry1155.CertificateStatus.None) return;
        }

        uint64 observedAt;
        {
            uint256 minObs = uint256(registry.lastObservedAt(programId)) + 1;
            if (minObs > nowTs) return;

            uint256 low = minObs;
            uint256 maxAge = gate.maxOracleAge();
            if (nowTs > maxAge) {
                uint256 staleFloor = nowTs - maxAge;
                if (staleFloor > low) low = staleFloor;
            }
            if (low > nowTs) return;

            uint256 obsSeed = uint256(keccak256(abi.encode(progSeed, amountSeed, ndviSeed, hotspotSeed)));
            observedAt = uint64(bound(obsSeed, low, nowTs));
        }

        uint256 parcelId = nextParcelId;
        bytes32 parcelRoot = keccak256(abi.encode("parcel", programId, parcelId));
        if (registry.isParcelClaimed(parcelRoot)) return;

        {
            uint256 amount = bound(amountSeed, 1, 1_000_000);
            uint16 ndviBps = uint16(bound(ndviSeed, registry.minNdviBps(), 10_000));
            uint16 hotspotCount = uint16(bound(hotspotSeed, 0, registry.maxHotspots()));
            uint256 nonce = nextGeoNonce[programId];

            IAttestationGate.GeoAttestation memory att = IAttestationGate.GeoAttestation({
                programId: programId,
                parcelRoot: parcelRoot,
                ndviBps: ndviBps,
                hotspotCount: hotspotCount,
                observedAt: observedAt,
                nonce: nonce,
                deadline: nowTs + 1 hours
            });
            bytes memory sig = _signGeo(att);

            vm.prank(issuer);
            uint256 mintedTokenId = registry.mintImpactCertificate(programId, vintageYear, amount, att, sig);

            mintedTokenIds.push(mintedTokenId);
            ghost_mintedParcelRoots.push(parcelRoot);
            ghost_prevObservedAt[programId] = observedAt;
            nextGeoNonce[programId] = nonce + 1;
            nextParcelId = parcelId + 1;
            lastUsedGeoAtt[programId] = att;
            lastUsedGeoSig[programId] = sig;
            hasGeoSample[programId] = true;
        }
    }

    function reportAnomalyAndFreeze(uint256 tokenSeed, bool lowNdvi, uint256 valSeed) external {
        uint256 count = mintedTokenIds.length;
        if (count == 0) return;

        uint256 tokenId = mintedTokenIds[bound(tokenSeed, 0, count - 1)];
        if (registry.getStatus(tokenId) != IImpactRegistry1155.CertificateStatus.Active) return;

        IImpactRegistry1155.ImpactRecord memory rec = registry.getRecord(tokenId);
        uint256 nowTs = _now();
        uint256 minObs = uint256(registry.lastObservedAt(rec.programId)) + 1;
        if (minObs > nowTs) return;

        uint16 ndviBps;
        uint16 hotspotCount;
        uint16 freezeThreshold = registry.freezeNdviThreshold();
        uint16 maxHotspots = registry.maxHotspots();

        if (lowNdvi) {
            if (freezeThreshold == 0) return;
            ndviBps = uint16(bound(valSeed, 0, uint256(freezeThreshold) - 1));
            hotspotCount = uint16(bound(valSeed >> 8, 0, maxHotspots));
        } else {
            if (maxHotspots == type(uint16).max) return;
            hotspotCount = uint16(bound(valSeed, uint256(maxHotspots) + 1, type(uint16).max));
            ndviBps = uint16(bound(valSeed >> 8, freezeThreshold, 10_000));
        }

        uint256 nonce = nextGeoNonce[rec.programId];
        IAttestationGate.GeoAttestation memory att = IAttestationGate.GeoAttestation({
            programId: rec.programId,
            parcelRoot: rec.parcelRoot,
            ndviBps: ndviBps,
            hotspotCount: hotspotCount,
            observedAt: uint64(nowTs),
            nonce: nonce,
            deadline: nowTs + 1 hours
        });
        bytes memory sig = _signGeo(att);

        registry.reportAnomalyAndFreeze(tokenId, att, sig);

        ghost_prevObservedAt[rec.programId] = uint64(nowTs);
        nextGeoNonce[rec.programId] = nonce + 1;
        lastUsedGeoAtt[rec.programId] = att;
        lastUsedGeoSig[rec.programId] = sig;
        hasGeoSample[rec.programId] = true;
        ghost_terminalCertStatus[tokenId] = uint8(IImpactRegistry1155.CertificateStatus.Frozen);
    }

    function retireCertificate(uint256 tokenSeed, bool fromSponsor, uint256 amountSeed) external {
        uint256 count = mintedTokenIds.length;
        if (count == 0 || registry.paused()) return;

        uint256 tokenId = mintedTokenIds[bound(tokenSeed, 0, count - 1)];
        if (registry.getStatus(tokenId) != IImpactRegistry1155.CertificateStatus.Active) return;

        IImpactRegistry1155.ImpactRecord memory rec = registry.getRecord(tokenId);
        address holder = fromSponsor ? vault.getProgram(rec.programId).sponsor : recipient;
        uint256 bal = registry.balanceOf(holder, tokenId);
        if (bal == 0) return;

        uint256 amount = bound(amountSeed, 1, bal);
        vm.prank(holder);
        registry.retire(tokenId, amount);

        ghost_retiredAmount[tokenId] += amount;
        if (registry.totalSupply(tokenId) == 0) {
            ghost_terminalCertStatus[tokenId] = uint8(IImpactRegistry1155.CertificateStatus.Retired);
        }
    }

    function transferCertificate(uint256 tokenSeed, uint256 amountSeed) external {
        uint256 count = mintedTokenIds.length;
        if (count == 0 || registry.paused()) return;

        uint256 tokenId = mintedTokenIds[bound(tokenSeed, 0, count - 1)];
        if (registry.getStatus(tokenId) != IImpactRegistry1155.CertificateStatus.Active) return;

        IImpactRegistry1155.ImpactRecord memory rec = registry.getRecord(tokenId);
        address sponsor = vault.getProgram(rec.programId).sponsor;
        uint256 bal = registry.balanceOf(sponsor, tokenId);
        if (bal == 0) return;

        uint256 amount = bound(amountSeed, 1, bal);
        vm.prank(sponsor);
        registry.safeTransferFrom(sponsor, recipient, tokenId, amount, "");
    }

    // ---------------------------------------------------------------------
    // Negative probes
    // ---------------------------------------------------------------------

    function probeReplayLpj(uint256 progSeed) external {
        if (programCount == 0 || vault.paused()) return;

        uint256 programId = bound(progSeed, 1, programCount);
        if (!hasLpjSample[programId]) return;

        IGreenCSRVault.Program memory program = vault.getProgram(programId);
        IAttestationGate.LpjAttestation memory att = lastUsedLpjAtt[programId];
        if (att.milestoneId >= program.milestoneCount) return;

        IGreenCSRVault.Milestone memory ms = vault.getMilestone(programId, att.milestoneId);
        if (ms.status != IGreenCSRVault.MilestoneStatus.Pending) return;
        if (_now() > ms.deadline) return;
        if (!sbt.isVerified(program.beneficiary)) return;

        bytes memory sig = lastUsedLpjSig[programId];
        vm.prank(program.beneficiary);
        // Expected to revert (the gate already consumed this nonce).
        try vault.submitMilestone(programId, att.milestoneId, att, sig) {
            ghost_illegalActionSucceeded += 1;
        } catch { }
    }

    function probeStaleOrReplayGeo(uint256 tokenSeed) external {
        uint256 count = mintedTokenIds.length;
        if (count == 0) return;

        uint256 tokenId = mintedTokenIds[bound(tokenSeed, 0, count - 1)];
        if (registry.getStatus(tokenId) != IImpactRegistry1155.CertificateStatus.Active) return;

        IImpactRegistry1155.ImpactRecord memory rec = registry.getRecord(tokenId);
        uint256 nowTs = _now();
        uint64 lastObs = registry.lastObservedAt(rec.programId);
        uint256 nonce = nextGeoNonce[rec.programId];

        IAttestationGate.GeoAttestation memory staleAtt = IAttestationGate.GeoAttestation({
            programId: rec.programId,
            parcelRoot: rec.parcelRoot,
            ndviBps: 0,
            hotspotCount: 0,
            observedAt: lastObs,
            nonce: nonce,
            deadline: nowTs + 1 hours
        });
        bytes memory staleSig = _signGeo(staleAtt);

        // Expected to revert with NonMonotonicObservation.
        try registry.reportAnomalyAndFreeze(tokenId, staleAtt, staleSig) {
            ghost_illegalActionSucceeded += 1;
            nextGeoNonce[rec.programId] = nonce + 1;
        } catch { }

        if (hasGeoSample[rec.programId]) {
            IAttestationGate.GeoAttestation memory sampleAtt = lastUsedGeoAtt[rec.programId];
            bytes memory sampleSig = lastUsedGeoSig[rec.programId];
            // Expected to revert (stale timestamp and/or replayed nonce).
            try registry.reportAnomalyAndFreeze(tokenId, sampleAtt, sampleSig) {
                ghost_illegalActionSucceeded += 1;
            } catch { }
        }
    }

    function probeFrozenActions(uint256 tokenSeed) external {
        uint256 count = mintedTokenIds.length;
        if (count == 0 || registry.paused()) return;

        uint256 tokenId = mintedTokenIds[bound(tokenSeed, 0, count - 1)];
        if (registry.getStatus(tokenId) != IImpactRegistry1155.CertificateStatus.Frozen) return;

        IImpactRegistry1155.ImpactRecord memory rec = registry.getRecord(tokenId);
        address sponsor = vault.getProgram(rec.programId).sponsor;
        address holder = sponsor;
        uint256 bal = registry.balanceOf(sponsor, tokenId);
        if (bal == 0) {
            holder = recipient;
            bal = registry.balanceOf(recipient, tokenId);
        }
        if (bal == 0) return;
        address to = holder == sponsor ? recipient : sponsor;

        // Both calls are expected to revert with CertificateFrozen.
        vm.prank(holder);
        try registry.retire(tokenId, 1) {
            ghost_illegalActionSucceeded += 1;
        } catch { }

        vm.prank(holder);
        try registry.safeTransferFrom(holder, to, tokenId, 1, "") {
            ghost_illegalActionSucceeded += 1;
        } catch { }
    }

    // ---------------------------------------------------------------------
    // Internal helpers
    // ---------------------------------------------------------------------

    function _now() private view returns (uint256) {
        return vm.getBlockTimestamp();
    }

    function _actor(string memory label) private pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked("akar-protocol-actor:", label)))));
    }

    function _signLpj(IAttestationGate.LpjAttestation memory att) private view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(nlpAuditorKey, gate.digestLpjAttestation(att));
        return abi.encodePacked(r, s, v);
    }

    function _signGeo(IAttestationGate.GeoAttestation memory att) private view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(geoOracleKey, gate.digestGeoAttestation(att));
        return abi.encodePacked(r, s, v);
    }
}
