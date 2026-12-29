// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import { ERC721 } from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import { AccessControl } from "@openzeppelin/contracts/access/AccessControl.sol";
import { IBeneficiarySBT, IERC5192 } from "./interfaces/IBeneficiarySBT.sol";

/// @title BeneficiarySBT
/// @notice Non-transferable beneficiary identity (ERC-721 + ERC-5192 style) for Akar Protocol.
/// @dev Maximum one active SBT per account. Transfers and approvals are permanently disabled;
///      tokens can only be minted (from address(0)) or revoked/burned (to address(0)).
contract BeneficiarySBT is ERC721, AccessControl, IBeneficiarySBT {
    bytes32 public constant VERIFIER_ROLE = keccak256("VERIFIER_ROLE");

    uint256 private _nextTokenId = 1;

    /// @notice Active SBT id per beneficiary. 0 means the account is not verified.
    mapping(address account => uint256 tokenId) private _activeTokenId;

    modifier onlyVerified(address account) {
        if (_activeTokenId[account] == 0) revert NotVerified(account);
        _;
    }

    constructor(address admin) ERC721("Akar Verified Beneficiary", "AKAR-SBT") {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    // ---------------------------------------------------------------------
    // Verifier actions
    // ---------------------------------------------------------------------

    /// @inheritdoc IBeneficiarySBT
    function mint(address account) external onlyRole(VERIFIER_ROLE) returns (uint256 tokenId) {
        if (_activeTokenId[account] != 0) revert AlreadyVerified(account);

        tokenId = _nextTokenId++;
        _activeTokenId[account] = tokenId;

        emit BeneficiaryVerified(account, tokenId);

        _safeMint(account, tokenId);
    }

    /// @inheritdoc IBeneficiarySBT
    function revoke(address account) external onlyRole(VERIFIER_ROLE) onlyVerified(account) {
        uint256 tokenId = _activeTokenId[account];
        delete _activeTokenId[account];
        _burn(tokenId);

        emit BeneficiaryRevoked(account, tokenId);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    /// @inheritdoc IBeneficiarySBT
    function activeTokenId(address account) external view returns (uint256) {
        return _activeTokenId[account];
    }

    /// @inheritdoc IBeneficiarySBT
    function isVerified(address account) external view returns (bool) {
        uint256 tokenId = _activeTokenId[account];
        return tokenId != 0 && _ownerOf(tokenId) == account;
    }

    /// @inheritdoc IERC5192
    /// @dev SBTs are always locked, per SPEC.md.
    function locked(uint256) external pure returns (bool) {
        return true;
    }

    // ---------------------------------------------------------------------
    // Soulbound enforcement
    // ---------------------------------------------------------------------

    /// @dev Allows only mint (from == address(0)) and burn (to == address(0)).
    function _update(address to, uint256 tokenId, address auth) internal override returns (address) {
        address from = _ownerOf(tokenId);
        if (from != address(0) && to != address(0)) revert SoulboundNonTransferable();
        return super._update(to, tokenId, auth);
    }

    function approve(address, uint256) public pure override {
        revert SoulboundNonTransferable();
    }

    function setApprovalForAll(address, bool) public pure override {
        revert SoulboundNonTransferable();
    }

    // ---------------------------------------------------------------------
    // ERC-165
    // ---------------------------------------------------------------------

    function supportsInterface(bytes4 interfaceId) public view override(ERC721, AccessControl) returns (bool) {
        return interfaceId == type(IERC5192).interfaceId || super.supportsInterface(interfaceId);
    }
}
