// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import { Test } from "forge-std/Test.sol";
import { IAccessControl } from "@openzeppelin/contracts/access/IAccessControl.sol";
import { IERC721 } from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import { IERC721Errors } from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import { BeneficiarySBT } from "../../src/BeneficiarySBT.sol";
import { IBeneficiarySBT, IERC5192 } from "../../src/interfaces/IBeneficiarySBT.sol";

contract BeneficiarySBTTest is Test {
    BeneficiarySBT internal sbt;
    bytes32 internal verifierRole;

    address internal admin = makeAddr("admin");
    address internal verifier = makeAddr("verifier");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    event BeneficiaryVerified(address indexed account, uint256 indexed tokenId);
    event BeneficiaryRevoked(address indexed account, uint256 indexed tokenId);

    function setUp() public {
        sbt = new BeneficiarySBT(admin);
        verifierRole = sbt.VERIFIER_ROLE();

        vm.prank(admin);
        sbt.grantRole(verifierRole, verifier);
    }

    // ---------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------

    function _mint(address account) internal returns (uint256 tokenId) {
        vm.prank(verifier);
        tokenId = sbt.mint(account);
    }

    // ---------------------------------------------------------------------
    // Mint
    // ---------------------------------------------------------------------

    function test_MintSuccess() public {
        vm.expectEmit(true, true, false, false, address(sbt));
        emit BeneficiaryVerified(alice, 1);

        uint256 tokenId = _mint(alice);

        assertEq(tokenId, 1);
        assertEq(sbt.ownerOf(tokenId), alice);
        assertEq(sbt.balanceOf(alice), 1);
        assertEq(sbt.activeTokenId(alice), tokenId);
        assertTrue(sbt.isVerified(alice));
    }

    function test_MintRevertsWhenAlreadyVerified() public {
        _mint(alice);

        vm.prank(verifier);
        vm.expectRevert(abi.encodeWithSelector(IBeneficiarySBT.AlreadyVerified.selector, alice));
        sbt.mint(alice);
    }

    function test_MintRevertsForNonVerifier() public {
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, alice, verifierRole)
        );
        sbt.mint(alice);
    }

    function test_MintRevertsForAdminWithoutVerifierRole() public {
        vm.prank(admin);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, admin, verifierRole)
        );
        sbt.mint(alice);
    }

    function test_MintRevertsForZeroAddress() public {
        vm.prank(verifier);
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721InvalidReceiver.selector, address(0)));
        sbt.mint(address(0));
    }

    function test_MaxOneActiveSbtPerAccount() public {
        uint256 aliceTokenId = _mint(alice);
        uint256 bobTokenId = _mint(bob);

        assertEq(sbt.balanceOf(alice), 1);
        assertEq(sbt.balanceOf(bob), 1);
        assertEq(sbt.activeTokenId(alice), aliceTokenId);
        assertEq(sbt.activeTokenId(bob), bobTokenId);
    }

    // ---------------------------------------------------------------------
    // Soulbound: transfers
    // ---------------------------------------------------------------------

    function test_TransferFromReverts() public {
        uint256 tokenId = _mint(alice);

        vm.prank(alice);
        vm.expectRevert(IBeneficiarySBT.SoulboundNonTransferable.selector);
        sbt.transferFrom(alice, bob, tokenId);

        assertEq(sbt.ownerOf(tokenId), alice);
    }

    function test_SafeTransferFromReverts() public {
        uint256 tokenId = _mint(alice);

        vm.prank(alice);
        vm.expectRevert(IBeneficiarySBT.SoulboundNonTransferable.selector);
        sbt.safeTransferFrom(alice, bob, tokenId);
    }

    function test_SafeTransferFromWithDataReverts() public {
        uint256 tokenId = _mint(alice);

        vm.prank(alice);
        vm.expectRevert(IBeneficiarySBT.SoulboundNonTransferable.selector);
        sbt.safeTransferFrom(alice, bob, tokenId, "");
    }

    function test_TransferToZeroAddressReverts() public {
        uint256 tokenId = _mint(alice);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721InvalidReceiver.selector, address(0)));
        sbt.transferFrom(alice, address(0), tokenId);

        assertTrue(sbt.isVerified(alice));
    }

    // ---------------------------------------------------------------------
    // Soulbound: approvals
    // ---------------------------------------------------------------------

    function test_ApproveReverts() public {
        uint256 tokenId = _mint(alice);

        vm.prank(alice);
        vm.expectRevert(IBeneficiarySBT.SoulboundNonTransferable.selector);
        sbt.approve(bob, tokenId);

        assertEq(sbt.getApproved(tokenId), address(0));
    }

    function test_SetApprovalForAllReverts() public {
        _mint(alice);

        vm.prank(alice);
        vm.expectRevert(IBeneficiarySBT.SoulboundNonTransferable.selector);
        sbt.setApprovalForAll(bob, true);

        assertFalse(sbt.isApprovedForAll(alice, bob));
    }

    // ---------------------------------------------------------------------
    // Revoke & re-mint
    // ---------------------------------------------------------------------

    function test_RevokeSuccessThenRemintSameAccount() public {
        uint256 firstTokenId = _mint(alice);

        vm.expectEmit(true, true, false, false, address(sbt));
        emit BeneficiaryRevoked(alice, firstTokenId);

        vm.prank(verifier);
        sbt.revoke(alice);

        assertFalse(sbt.isVerified(alice));
        assertEq(sbt.activeTokenId(alice), 0);
        assertEq(sbt.balanceOf(alice), 0);

        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, firstTokenId));
        sbt.ownerOf(firstTokenId);

        uint256 secondTokenId = _mint(alice);

        assertTrue(secondTokenId != firstTokenId);
        assertEq(sbt.ownerOf(secondTokenId), alice);
        assertEq(sbt.activeTokenId(alice), secondTokenId);
        assertTrue(sbt.isVerified(alice));
    }

    function test_RevokeRevertsForNonVerifier() public {
        _mint(alice);

        vm.prank(bob);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, bob, verifierRole)
        );
        sbt.revoke(alice);

        assertTrue(sbt.isVerified(alice));
    }

    function test_RevokeRevertsWhenNotVerified() public {
        vm.prank(verifier);
        vm.expectRevert(abi.encodeWithSelector(IBeneficiarySBT.NotVerified.selector, alice));
        sbt.revoke(alice);
    }

    function test_RevokeRevertsTwice() public {
        _mint(alice);

        vm.startPrank(verifier);
        sbt.revoke(alice);

        vm.expectRevert(abi.encodeWithSelector(IBeneficiarySBT.NotVerified.selector, alice));
        sbt.revoke(alice);
        vm.stopPrank();
    }

    // ---------------------------------------------------------------------
    // ERC-5192 / ERC-165
    // ---------------------------------------------------------------------

    function test_LockedAlwaysReturnsTrue() public {
        uint256 tokenId = _mint(alice);

        assertTrue(sbt.locked(tokenId));
        assertTrue(sbt.locked(0));
        assertTrue(sbt.locked(type(uint256).max));
    }

    function test_SupportsERC5192Interface() public view {
        assertTrue(sbt.supportsInterface(type(IERC5192).interfaceId));
        assertTrue(sbt.supportsInterface(type(IERC721).interfaceId));
        assertTrue(sbt.supportsInterface(type(IAccessControl).interfaceId));
        assertFalse(sbt.supportsInterface(0xffffffff));
    }

    // ---------------------------------------------------------------------
    // Fuzz
    // ---------------------------------------------------------------------

    function testFuzz_MintGivesOneActiveSbt(address beneficiary) public {
        vm.assume(beneficiary != address(0));
        vm.assume(beneficiary.code.length == 0); // only EOA-like recipients (no ERC721 receiver callback)
        vm.assume(uint160(beneficiary) > 0xffff); // skip precompiles and cheatcode addresses

        uint256 tokenId = _mint(beneficiary);

        assertEq(sbt.ownerOf(tokenId), beneficiary);
        assertEq(sbt.balanceOf(beneficiary), 1);
        assertEq(sbt.activeTokenId(beneficiary), tokenId);
        assertTrue(sbt.isVerified(beneficiary));
        assertTrue(sbt.locked(tokenId));
    }
}
