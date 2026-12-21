// Off-chain benchmarks for Table II: `npm run bench -- --runs 100`
// Mean over --runs timed runs (default 100) after 3 warm-up runs; keys loaded once.
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import * as C from "../src/crypto.js";
import * as M from "../src/metering.js";
import { makeWorld, authorize, buildPay, L } from "../src/protocol.js";
import { loadKeys, witness, proveWitness, prove, shutdown } from "../src/prover.js";

const arg = process.argv.indexOf("--runs");
const RUNS = arg > 0 ? Number(process.argv[arg + 1]) : 100;
const WARMUP = 3;
const BATCH = 1000; // calls per sample for the microsecond-range token check

await C.init();
const keys = loadKeys();
const w = makeWorld();
const pay = buildPay(w);
const s = M.toBytes(C.meteringSecret(w.skW, M.fromBytes(pay.sid)), M.TOKEN_BYTES);
const y1 = M.mToken(pay.sid, s, L, 1);

const ms = () => Number(process.hrtime.bigint()) / 1e6;
const rows = [];
async function bench(name, fn, perSample = 1) {
  const samples = [];
  for (let r = -WARMUP; r < RUNS; r++) {
    const t = ms();
    await fn();
    if (r >= 0) samples.push((ms() - t) / perSample);
  }
  const mean = samples.reduce((a, b) => a + b, 0) / RUNS;
  const sd = Math.sqrt(samples.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, RUNS - 1));
  rows.push({ step: name, mean_ms: +mean.toPrecision(4), sd_ms: +sd.toPrecision(3), runs: RUNS });
  console.log(`${name.padEnd(28)} ${mean.toPrecision(4).padStart(10)} ms  (sd ${sd.toPrecision(3)})`);
}

console.log(`${os.cpus()[0].model}, ${os.cpus().length} cores, Node ${process.version}; ${RUNS} runs\n`);

let wtns;
await bench("Witness generation", async () => (wtns = await witness(keys, pay.input)));
await bench("Proving", () => proveWitness(keys, wtns));
await bench("Proof generation (both)", () => prove(keys, pay.input));
await bench("Note derivation", () => {
  const rho = C.noteRandomness(w.skW, w.hM, 1); // randomness, commitment, nullifier of one note
  C.commit(10000n, w.hM, w.aW, rho);
  C.nullifier(w.skW, rho);
});
await bench(`Hash chain, L = ${L}`, () => M.mInit(pay.sid, s, L));
await bench("Token check", () => {
  for (let i = 0; i < BATCH; i++) M.mVerify(pay.sid, 0, pay.y0, 1, y1);
}, BATCH);
await bench("Authorize in total", async () => prove(keys, authorize(w).input)); // Algorithm 2: checks, derivations, anchors, proof

const env = { cpu: os.cpus()[0].model, cores: os.cpus().length, node: process.version, os: `${os.type()} ${os.arch()}`, date: new Date().toISOString() };
mkdirSync(new URL("../results/", import.meta.url), { recursive: true });
writeFileSync(new URL("../results/bench.json", import.meta.url), JSON.stringify({ env, sizes: { proofBytes: 256, tokenBytes: M.TOKEN_BYTES, publicInputs: 18 }, rows }, null, 2) + "\n");
console.log("\nwritten: results/bench.json");
await shutdown();
process.exit(0);
