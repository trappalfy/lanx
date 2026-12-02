#!/usr/bin/env bash
# Deploys LanxLedger to Elysium. Spends HYPE: run it only with the owner's permission for this deploy.
#
#   LEDGER_SIGNER=0x... ELYSIUM_RPC_URL=... ./deploy.sh                # simulation, sends nothing
#   LEDGER_SIGNER=0x... ELYSIUM_RPC_URL=... ./deploy.sh --broadcast    # asks for the keystore password
#
# The deployer key lives in a Foundry keystore, made once with: cast wallet import lanx-deployer --interactive
set -euo pipefail
cd "$(dirname "$0")"
: "${LEDGER_SIGNER:?}" "${ELYSIUM_RPC_URL:?}"
want="${ELYSIUM_CHAIN_ID:-99901}"
got="$(cast chain-id --rpc-url "$ELYSIUM_RPC_URL")"
[ "$got" = "$want" ] || { echo "chain id is $got, expected $want"; exit 1; }
[[ "$LEDGER_SIGNER" =~ ^0x[0-9a-fA-F]{40}$ ]] || { echo "LEDGER_SIGNER is not an address"; exit 1; }

code="$(forge inspect LanxLedger bytecode)"
args="$(cast abi-encode 'constructor(address)' "$LEDGER_SIGNER")"
gas="$(cast estimate --rpc-url "$ELYSIUM_RPC_URL" --create "$code${args:2}")"
price="$(cast gas-price --rpc-url "$ELYSIUM_RPC_URL")"
echo "gas $gas at $price wei: $(cast from-wei "$((gas * price))") HYPE"

if [ "${1:-}" = "--broadcast" ]; then
  forge create src/LanxLedger.sol:LanxLedger --rpc-url "$ELYSIUM_RPC_URL" --account "${DEPLOYER_ACCOUNT:-lanx-deployer}" --broadcast --constructor-args "$LEDGER_SIGNER"
else
  echo "Simulation only. Add --broadcast to deploy."
fi
