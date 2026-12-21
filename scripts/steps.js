// Shared by onchain.js (local EVM) and besu.js (Besu network): compiles the
// contracts, builds the inputs of the escrow's steps from a real lease
// transaction, runs the steps through a runner and checks every result
// against the off-chain library.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Interface } from "ethers";
import * as snarkjs from "snarkjs";
import { poseidonContract } from "circomlibjs";
import * as C from "../src/crypto.js";
import * as M from "../src/metering.js";
import { MerkleTree } from "../src/tree.js";
import { makeWorld, authorize, L } from "../src/protocol.js";
import { loadKeys, prove } from "../src/prover.js";

const require = createRequire(import.meta.url);
const solc = require("solc");
const file = (f) => new URL(`../${f}`, import.meta.url);

/** Compiles the Groth16 verifier (exported from the proving key) and EscrowSteps. */
export async function compile() {
  const template = readFileSync(require.resolve("snarkjs").replace(/build.*$/, "templates/verifier_groth16_bn128.sol.ejs"), "utf8");
  const verifierSol = await snarkjs.zKey.exportSolidityVerifier(file("build/main.zkey").pathname, { groth16: template, groth16_bn128: template });
  writeFileSync(file("build/Verifier.sol"), verifierSol);
  const out = JSON.parse(
    solc.compile(
      JSON.stringify({
        language: "Solidity",
        sources: { "Verifier.sol": { content: verifierSol }, "EscrowSteps.sol": { content: readFileSync(file("contracts/EscrowSteps.sol"), "utf8") } },
        settings: { optimizer: { enabled: true, runs: 200 }, viaIR: true, evmVersion: "cancun", outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
      })
    )
  );
  const errors = (out.errors ?? []).filter((e) => e.severity === "error");
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join("\n"));
  const steps = out.contracts["EscrowSteps.sol"].EscrowSteps;
  return {
    verifier: "0x" + out.contracts["Verifier.sol"].Groth16Verifier.evm.bytecode.object,
    poseidon: poseidonContract.createCode(2, "bn128"),
    steps: "0x" + steps.evm.bytecode.object,
    iface: new Interface(steps.abi),
    solc: solc.version(),
  };
}

/**
 * Runs the steps. `send(fn, args)` submits a transaction to EscrowSteps and
 * returns { gas, ms } (throws if it reverts); `read(fn)` returns a public value.
 */
export async function runSteps(send, read) {
  await C.init();
  const w = makeWorld();
  const tx = authorize(w);
  const { proof } = await prove(loadKeys(), tx.input);
  const a = [proof.pi_a[0], proof.pi_a[1]];
  const b = [[proof.pi_b[0][1], proof.pi_b[0][0]], [proof.pi_b[1][1], proof.pi_b[1][0]]];
  const c = [proof.pi_c[0], proof.pi_c[1]];
  const hex = (buf) => "0x" + buf.toString("hex");
  const secret = M.toBytes(C.meteringSecret(w.skW, M.fromBytes(tx.sid)), M.TOKEN_BYTES);

  const rows = [];
  const row = (step, r, note) => {
    rows.push({ step, gas: Number(r.gas), ms: r.ms === undefined ? undefined : Math.round(r.ms), note });
    console.log(`${step.padEnd(26)} ${String(r.gas).padStart(9)} gas${r.ms === undefined ? "" : `  ${String(Math.round(r.ms)).padStart(6)} ms`}   ${note}`);
  };

  // 1. proof verification; a statement with another Band Manager must be rejected
  row("Proof verification", await send("verify", [a, b, c, tx.statement]), "Groth16, 18 public inputs");
  const tampered = tx.statement.map((x, i) => (i === 8 ? x + 1n : x));
  if (await send("verify", [a, b, c, tampered]).then(() => true, () => false)) throw new Error("the verifier accepted a changed statement");

  // 2. tree insertion: mean of 8; the root must equal the off-chain tree's
  const tree = new MerkleTree(20, C.H);
  let gas = 0n, ms = 0;
  for (let i = 0; i < 8; i++) {
    const cm = C.commit(BigInt(100 + i), w.hM, w.aW, BigInt(1000 + i));
    const r = await send("insert", [cm.x, cm.y]);
    gas += BigInt(r.gas);
    ms += r.ms ?? 0;
    tree.insert(C.leafOf(cm));
  }
  if ((await read("root")) !== tree.root) throw new Error("on-chain root differs from the off-chain tree");
  row("Tree insertion", { gas: gas / 8n, ms: ms ? ms / 8 : undefined }, "depth 20, 21 Poseidon hashes; mean of 8");

  // 3. token check of Claim, for one unit and for a whole lease
  await send("open", [hex(tx.y0)]);
  row("Token check, delta = 1", await send("claim", [hex(tx.sid), 1, hex(M.mToken(tx.sid, secret, L, 1))]), "1 SHA-256");
  await send("open", [hex(tx.y0)]);
  row(`Token check, delta = ${L}`, await send("claim", [hex(tx.sid), L, hex(secret)]), `${L} SHA-256`);

  // 4. refund: cm_r + amount * G1 must be the commitment of that amount
  const blank = tx.cmOut[1];
  const amount = 1880n; // (L - idx) * p with idx = 100 and p = 10
  row("Refund", await send("refund", [blank.x, blank.y, amount]), "Baby Jubjub, amount 1880");
  const expected = C.commit(amount, w.hM, w.aW, BigInt(tx.input.rhoOut[1]));
  if ((await read("refundX")) !== expected.x || (await read("refundY")) !== expected.y) throw new Error("refund note differs from the off-chain commitment");
  row("Refund, largest amount", await send("refund", [blank.x, blank.y, (1n << 64n) - 1n]), "all 64 bits set");

  console.log("\nevery on-chain result matches the off-chain library");
  return rows;
}
