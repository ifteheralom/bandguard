# Band-Guard: prototype and evaluation artifact

This repository accompanies the paper *Band-Guard: Bounded Agents in
Pay-As-You-Go Spectrum Sharing*. It contains the zero-knowledge circuit of the
relation R, the off-chain operations of the treasury, the wallet and the Band
Manager, the cryptographic steps of the escrow as Solidity contracts, and the
scripts that produce every number in the Evaluation section.

It is a research prototype. See [Scope and limitations](#scope-and-limitations)
before reusing any part of it.

## What you can reproduce

| Paper (Evaluation) | Command | Output |
|---|---|---|
| Circuit size: 26,511 constraints, 18 public inputs, 15.4 MiB proving key | `npm run setup` | printed |
| The circuit rejects ten invalid witnesses; a proof fails for a statement changed in any of its 18 public inputs | `npm test` | printed |
| Table II, off-chain rows: proof generation, note derivation, hash chain, token check | `npm run bench` | `results/bench.json` |
| Table II, on-chain rows: proof verification, tree insertion, token check, refund | `npm run besu` | `results/besu.json` |
| Latency from submission to inclusion | `npm run besu` | `results/besu.json` |

The files behind the numbers in the paper are in `results/paper/`.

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

`setup` compiles the circuit, generates powers of tau (2^15), and derives the
proving and verification keys into `build/`. Almost all of the time is the
powers of tau. To skip it, pass any prepared BN254 powers-of-tau file of
power 15 or more: `PTAU=/path/to/file.ptau npm run setup`.

### 2. Correctness tests (about 1 minute)

    npm test

All 17 tests should print `ok`: the metering chain, one accepted proof per mode
(pay, fund, return), ten rejected witnesses, and statement binding. A rejected
witness must fail at the constraint it violates; the test checks the source
line that the witness generator reports.

### 3. Off-chain benchmarks (about 5 minutes for 100 runs)

    npm run bench -- --runs 100

Any number of runs works (default 100). Three warm-up runs are discarded and
keys are loaded once. Reported in the paper (Intel Core i7-12700, 20 threads,
mean of 100 runs):

| Step | Time |
|---|---|
| Proof generation (witness 175 ms + proving 531 ms) | 726 ms |
| Note derivation | 0.78 ms |
| Hash chain, L = 288 | 0.23 ms |
| Token check | 1.0 µs |

Timings depend on the machine; proving uses all cores.

### 4. On-chain cost and latency (about 3 minutes)

Download [Besu 25.7.0](https://github.com/hyperledger/besu/releases/tag/25.7.0)
and unpack it, then start a local permissioned network of four validators
(QBFT consensus, 2-second blocks, no gas price):

    BESU=/path/to/besu-25.7.0/bin/besu besu/network.sh up
    npm run besu
    BESU=/path/to/besu-25.7.0/bin/besu besu/network.sh down

Without `BESU=`, the script runs the nodes in Docker with the image
`hyperledger/besu:25.7.0`; this path has not been tested. `npm run besu`
exports the Groth16 verifier from the proving key, compiles and deploys the
contracts, submits each step as a transaction, and checks every on-chain
result against the off-chain library (same Merkle root, same refund note,
changed statement rejected). Reported in the paper:

| Step | Transaction gas |
|---|---|
| Proof verification | 335,476 |
| Tree insertion | 840,941 |
| Token check, 1 unit / 288 units | 50,407 / 222,377 |
| Refund, typical amount / largest amount | 90,927 / 190,648 |

Gas is deterministic and should match exactly. Latency was 1.9 s on average
and at most 2.2 s; it depends on when a transaction arrives within the block
period.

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

## Instantiation

- **Proof system:** Groth16 over BN254; circom 2.2.3, circomlib 2.0.5, snarkjs 0.8.1.
- **Statement:** `mode, rt, nf1, nf2, cm'1 (x, y), cm'2 (x, y), aux[10]`, 18 field
  elements. The slots of `aux` per mode are listed at the top of
  `circuits/relation.circom`.
- **Inside the circuit:** Poseidon for the PRF, the mandate hash and both Merkle
  trees; Pedersen commitments on Baby Jubjub, `cm = rho*G0 + v*G1 + h*G2 + a*G3`.
- **Outside the circuit:** SHA-256 truncated to 248 bits for the lease
  identifier, the metering chain and the cancel anchor, so that each anchor is
  one public input.
- **Note randomness** is below 2^250, so a commitment has one opening and hence
  one nullifier.
- **Statement binding:** fields that no witness constraint reads (payee,
  operating limits, anchors, deadline, recipient) are bound by the constraint
  that the Groth16 setup of snarkjs adds for every public input; `npm test`
  checks this on the verification key.
- **Ledger:** Solidity 0.8.28 (optimizer, via IR, Cancun) on Hyperledger Besu 25.7.0.

## Scope and limitations

- **Not for deployment.** The setup is run by a single party for benchmarking,
  so whoever ran it could forge proofs. Keys, addresses, notes and the deal
  are fixed test values.
- **Steps, not the full escrow.** `EscrowSteps.sol` implements the four
  cryptographic steps, one function each. It holds no funds and has no
  nullifier set, lease table or lot records. The per-function figures in the
  paper for Settle and Close are sums of these steps.
- **JavaScript library.** The off-chain operations other than proving are
  upper bounds on what a native implementation would take.
- **Security level.** BN254 offers about 100 bits of security; circomlibjs
  prints a warning to that effect on every run, which is expected.
- **One machine.** The four validators run on one host, so the latency excludes
  network delay between validators.

## License

MIT, see `LICENSE`.
