// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {LanxLedger} from "../src/LanxLedger.sol";

interface Vm {
    function prank(address) external;
    function expectRevert(bytes4) external;
    function expectEmit(bool, bool, bool, bool, address) external;
    function assume(bool) external;
}

contract LanxLedgerTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address constant SIGNER = address(0xA11CE);
    LanxLedger ledger;

    event Anchored(uint256 indexed batchId, bytes32 root, uint64 fromAction, uint64 toAction);

    function setUp() public {
        ledger = new LanxLedger(SIGNER);
    }

    function testFuzz_signer_anchors(uint256 id, bytes32 root, uint64 a, uint64 b) public {
        vm.expectEmit(true, false, false, true, address(ledger));
        emit Anchored(id, root, a, b);
        vm.prank(SIGNER);
        ledger.anchor(id, root, a, b);
    }

    function testFuzz_nobody_else_can(address who) public {
        vm.assume(who != SIGNER);
        vm.prank(who);
        vm.expectRevert(LanxLedger.NotSigner.selector);
        ledger.anchor(1, bytes32(uint256(1)), 1, 1);
    }

    function test_signer_is_fixed() public view {
        require(ledger.signer() == SIGNER, "signer");
    }
}
