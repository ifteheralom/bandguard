# Band-Guard: Bounded Agents in Pay-As-You-Go Spectrum Sharing

## Requirements

- Linux or macOS (developed on Ubuntu 22.04), about 1 GB of free disk space
- Node.js 20 or newer (the paper used Node.js 24)
- For the on-chain part: Hyperledger Besu 25.7.0 with Java 21, or Docker
- Optional: a `circom` 2.1.6+ binary on the `PATH`. Without it, the bundled
  WebAssembly build of circom 2.2.3 compiles the circuit.

No other accounts, services or hardware are needed.

## Reproducing the results

### 1. Install and set up (about 15 minutes, once)

    npm install
    npm run setup

### 2. Correctness tests (about 1 minute)

    npm test

All 17 tests should print `ok`: the metering chain, one accepted proof per mode
(pay, fund, return), ten rejected witnesses, and statement binding.

### 3. Off-chain benchmarks (about 5 minutes for 100 runs)

    npm run bench -- --runs 100

Any number of runs works (default 100). Three warm-up runs are discarded and
keys are loaded once.

### 4. On-chain cost and latency (about 3 minutes)

Download [Besu 25.7.0](https://github.com/hyperledger/besu/releases/tag/25.7.0)
and unpack it, then start a local permissioned network of four validators
(QBFT consensus, 2-second blocks, no gas price):

    BESU=/path/to/besu-25.7.0/bin/besu besu/network.sh up
    npm run besu
    BESU=/path/to/besu-25.7.0/bin/besu besu/network.sh down

Without `BESU=`, the script runs the nodes in Docker with the image
`hyperledger/besu:25.7.0`; this path has not been tested. 

`npm run onchain` is a quick check without a network, on an in-process EVM. It
reports execution gas only (no transaction base or calldata, storage already
accessed), so its numbers are lower than those of the paper.

## Repository layout

    circuits/relation.circom    the relation R: one circuit, three modes (pay, return, fund)
    circuits/lib.circom         PRF, note commitment, Merkle path
    circuits/bases.circom       the four commitment bases on Baby Jubjub
    circuits/main.circom        instantiation: D = 20, zone tree 12, 15 channels, 300 s interval
    src/crypto.js               Poseidon, PRF, Pedersen commitment
    src/metering.js             hash chain: MInit, MToken, MVerify, cancel anchor
    src/protocol.js             Authorize, Fund and Return on a fixed test deployment
    src/prover.js               witness generation, proving, verification (snarkjs)
    contracts/EscrowSteps.sol   proof verification, tree insertion, token check, refund
    besu/                       QBFT genesis configuration and network script
    scripts/                    setup, test, bench, besu, onchain
    results/paper/              the measurements reported in the paper
