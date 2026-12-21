#!/usr/bin/env bash
# A permissioned Hyperledger Besu network for the on-chain measurements:
# four validators, QBFT consensus, 2-second blocks, no gas price.
#
#   besu/network.sh up      generate keys and genesis (first time), start the 4 nodes
#   besu/network.sh down    stop the nodes and delete the chain data
#
# Runs the nodes in Docker (image hyperledger/besu). To use a local Besu
# installation instead, set BESU=/path/to/bin/besu.
# JSON-RPC of node 1: http://127.0.0.1:8545
set -euo pipefail
cd "$(dirname "$0")"
IMAGE=hyperledger/besu:25.7.0
NAME=bandguard-besu

besu() { # one-off Besu command in this directory
  if [ -n "${BESU:-}" ]; then "$BESU" "$@"; else docker run --rm --user root -v "$PWD:/work" -w /work "$IMAGE" "$@"; fi
}

down() {
  if [ -n "${BESU:-}" ]; then
    [ -f pids ] && xargs -r kill < pids 2>/dev/null || true
    rm -rf pids data logs
  else
    for i in 1 2 3 4; do docker rm -f "$NAME-$i" >/dev/null 2>&1 || true; done
  fi
}

up() {
  down
  if [ ! -f network/genesis.json ]; then
    besu operator generate-blockchain-config --config-file=qbftConfig.json --to=network --private-key-file-name=key
    [ -n "${BESU:-}" ] || docker run --rm --user root -v "$PWD:/work" --entrypoint chmod "$IMAGE" -R a+rX /work/network
  fi
  mapfile -t keys < <(ls -d network/keys/*/)
  bootnode="enode://$(sed 's/^0x//' "${keys[0]}key.pub")@127.0.0.1:30301"
  mkdir -p logs
  for i in 1 2 3 4; do
    args=(--data-path="data/node$i" --genesis-file=network/genesis.json --node-private-key-file="${keys[$((i - 1))]}key"
      --p2p-host=127.0.0.1 --p2p-port="3030$i" --rpc-http-enabled --rpc-http-host=127.0.0.1 --rpc-http-port="$((8544 + i))"
      --rpc-http-api=ETH,NET,WEB3,QBFT --host-allowlist="*" --min-gas-price=0)
    [ "$i" -gt 1 ] && args+=(--bootnodes="$bootnode")
    if [ -n "${BESU:-}" ]; then
      nohup "$BESU" "${args[@]}" > "logs/node$i.log" 2>&1 &
      echo $! >> pids
    else
      # host networking, so the nodes use the same ports as a local installation; chain data stays in the container
      docker run -d --name "$NAME-$i" --network host --user root -v "$PWD/network:/work/network:ro" -w /work "$IMAGE" \
        "${args[@]/--data-path=data/--data-path=\/tmp/data}" >/dev/null
    fi
  done
  echo -n "waiting for blocks"
  for _ in $(seq 1 60); do
    n=$(curl -s --noproxy '*' -X POST -H 'content-type: application/json' \
      -d '{"jsonrpc":"2.0","method":"eth_blockNumber","params":[],"id":1}' http://127.0.0.1:8545 | sed -n 's/.*"result":"\(0x[0-9a-f]*\)".*/\1/p' || true)
    if [ -n "$n" ] && [ "$((n))" -ge 3 ]; then echo; echo "network is up: 4 validators, block $((n)), RPC http://127.0.0.1:8545"; return; fi
    echo -n "."; sleep 2
  done
  echo; echo "the network did not start; see logs/ or 'docker logs $NAME-1'"; exit 1
}

case "${1:-}" in
  up) up ;;
  down) down; echo "network stopped" ;;
  *) echo "usage: $0 up|down"; exit 1 ;;
esac
