// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// Hashes of the Lanx engine's action batches, as events. Holds no funds, has no owner and no upgrade.
contract LanxLedger {
    address public immutable signer;

    event Anchored(uint256 indexed batchId, bytes32 root, uint64 fromAction, uint64 toAction);

    error NotSigner();

    constructor(address signer_) {
        signer = signer_;
    }

    function anchor(uint256 batchId, bytes32 root, uint64 fromAction, uint64 toAction) external {
        if (msg.sender != signer) revert NotSigner();
        emit Anchored(batchId, root, fromAction, toAction);
    }
}
