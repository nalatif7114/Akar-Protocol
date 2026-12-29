// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import { ERC20 } from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";

/// @title MockIDRX
/// @notice Settlement token for the Akar Protocol MVP. Test/demo only: 6 decimals and an owner-gated mint.
/// @dev Production IDRX decimals must be verified before integration; do not deploy this mock on mainnet.
contract MockIDRX is ERC20, Ownable {
    /// @param initialOwner Account allowed to mint (demo faucet / test setup).
    constructor(address initialOwner) ERC20("Mock IDRX", "IDRX") Ownable(initialOwner) { }

    /// @inheritdoc ERC20
    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /// @notice Mints tokens. Restricted to the owner for testing and demo purposes.
    /// @param to Recipient of the minted tokens.
    /// @param amount Amount to mint, in 6-decimal units.
    function mint(address to, uint256 amount) external onlyOwner {
        _mint(to, amount);
    }
}
