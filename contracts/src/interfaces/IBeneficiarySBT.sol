// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title IERC5192
/// @notice Minimal ERC-5192 (Minimal Soulbound NFT) interface.
interface IERC5192 {
    /// @notice Emitted when the locking status is changed to locked.
    event Locked(uint256 tokenId);

    /// @notice Emitted when the locking status is changed to unlocked.
    event Unlocked(uint256 tokenId);

    /// @notice Returns the locking status of an Soulbound Token.
    /// @param tokenId The identifier for a token.
    /// @return status True if the token is locked (non-transferable).
    function locked(uint256 tokenId) external view returns (bool status);
}

/// @title IBeneficiarySBT
/// @notice Interface for the non-transferable beneficiary identity token of Akar Protocol.
interface IBeneficiarySBT is IERC5192 {
    /// @notice Thrown when a transfer or approval is attempted on a soulbound token.
    error SoulboundNonTransferable();

    /// @notice Thrown when minting for an account that already holds an active SBT.
    error AlreadyVerified(address account);

    /// @notice Thrown when revoking from an account without an active SBT.
    error NotVerified(address account);

    /// @notice Emitted when a beneficiary is verified and receives an SBT.
    event BeneficiaryVerified(address indexed account, uint256 indexed tokenId);

    /// @notice Emitted when an SBT is revoked from a beneficiary.
    event BeneficiaryRevoked(address indexed account, uint256 indexed tokenId);

    /// @notice Role allowed to mint and revoke beneficiary SBTs.
    function VERIFIER_ROLE() external view returns (bytes32);

    /// @notice Mints the single active SBT of `account`.
    /// @param account Beneficiary (organization / Pokmaswas) to verify.
    /// @return tokenId The newly minted token id.
    function mint(address account) external returns (uint256 tokenId);

    /// @notice Revokes and burns the active SBT of `account`.
    /// @param account Beneficiary whose SBT is revoked.
    function revoke(address account) external;

    /// @notice Returns the active token id of `account`, or 0 when not verified.
    function activeTokenId(address account) external view returns (uint256);

    /// @notice Returns true when `account` holds a valid (active) beneficiary SBT.
    function isVerified(address account) external view returns (bool);
}
