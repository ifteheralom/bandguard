// Correctness check, to run before timing: `npm test`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as C from "../src/crypto.js";
import * as M from "../src/metering.js";
import { makeWorld, authorize, buildPay, buildFund, buildReturn, DEAL, NOW, L } from "../src/protocol.js";
import { loadKeys, witness, prove, verify, shutdown } from "../src/prover.js";

await C.init();
const keys = loadKeys();
const w = makeWorld();
const source = readFileSync(new URL("../circuits/relation.circom", import.meta.url), "utf8").split("\n");
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ok    ${name}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}: ${String(e.message).split("\n")[0]}`);
  }
}

// The proof must verify for the statement of the transaction.
async function accept({ input, statement }) {
  const { proof, publicSignals } = await prove(keys, input);
  assert.deepEqual(publicSignals, statement.map(String));
  assert.equal(await verify(keys, statement, proof), true);
  return proof;
}

// Witness generation must fail at a line of relation.circom that contains `clause`.
async function reject(input, clause) {
  const saved = console.error;
  console.error = () => {};
  let msg = null;
  try {
    await witness(keys, input);
  } catch (e) {
    msg = String(e.message);
  } finally {
    console.error = saved;
  }
  assert.ok(msg, "the circuit accepted the witness");
  const line = source[Number(/Relation_\d+ line: (\d+)/.exec(msg)?.[1]) - 1] ?? msg;
  assert.ok(line.includes(clause), `failed at "${line.trim()}", expected "${clause}"`);
}

// Recomputes output commitment j after its opening was changed.
function recommit(input, j) {
  const cm = C.commit(BigInt(input.u[j]), BigInt(input.hOut[j]), BigInt(input.aOut[j]), BigInt(input.rhoOut[j]));
  input.cmOut[j] = [cm.x.toString(), cm.y.toString()];
}
const short = { t1: DEAL.t0 + 3000n }; // 10 intervals

console.log("Metering");
await test("tokens verify against the anchor and against each other", () => {
  const { sid, y0 } = buildPay(w);
  const s = M.toBytes(C.meteringSecret(w.skW, M.fromBytes(sid)), M.TOKEN_BYTES);
  const y1 = M.mToken(sid, s, L, 1), y5 = M.mToken(sid, s, L, 5);
  assert.ok(M.mVerify(sid, 0, y0, 1, y1) && M.mVerify(sid, 1, y1, 5, y5) && M.mVerify(sid, 0, y0, L, s));
  assert.ok(!M.mVerify(sid, 0, y0, 1, y5) && !M.mVerify(sid, 1, y1, 1, y1));
});

console.log("Accepted proofs, one per mode");
let payProof, payStatement;
await test("pay", async () => {
  const tx = authorize(w);
  payStatement = tx.statement;
  payProof = await accept(tx);
});
await test("fund", () => accept(buildFund(w)));
await test("return", () => accept(buildReturn(w)));

console.log("Rejected witnesses");
await test("wallet refuses a deal outside the mandate", () => assert.equal(authorize(w, { ...DEAL, ...short, p: 21n }), null));
await test("price above the cap", () => reject(buildPay(w, { ...DEAL, ...short, p: 21n }).input, "leP.out"));
await test("cost above the cap", () => reject(buildPay(w, { ...DEAL, p: 20n, t1: DEAL.t0 + 301n * 300n }).input, "leC.out"));
await test("channel outside the bitmap", () => reject(buildPay(w, { ...DEAL, b: 12n }).input, "inB"));
await test("area outside the zone tree", () => reject(buildPay(w, { ...DEAL, z: 5000n }).input, "zone.root"));
await test("end after expiry", () => reject(buildPay(w, { ...DEAL, t0: w.mandate[4] - 300n, t1: w.mandate[4] + 300n }).input, "leT.out"));
await test("wrong spending key", () => {
  const { input } = buildPay(w);
  input.sk = "9999";
  input.nf = input.rho.map((r) => C.nullifier(9999n, BigInt(r)).toString());
  input.aOut = input.aOut.map(() => C.address(9999n).toString());
  recommit(input, 0);
  recommit(input, 1);
  return reject(input, "path[i].root - rt");
});
await test("outputs that do not conserve value", () => {
  const { input } = buildPay(w);
  input.u[0] = (BigInt(input.u[0]) + 1n).toString();
  recommit(input, 0);
  return reject(input, "paid + wd");
});
await test("pay-mode output under another mandate", () => {
  const { input } = buildPay(w);
  input.hOut[0] = "123";
  recommit(input, 0);
  return reject(input, "hOut[j] - h[0]");
});
await test("pay-mode output to another address", () => {
  const { input } = buildPay(w);
  input.aOut[0] = "123";
  recommit(input, 0);
  return reject(input, "aOut[j] - a)");
});
await test("fund mode on a wallet note with the wallet's key", () => {
  const { input } = buildFund(w);
  input.sk = w.skW.toString();
  input.v[0] = w.wallet[0].v.toString();
  input.rho[0] = w.wallet[0].rho.toString();
  const path = w.tree.path(w.wallet[0].index);
  input.pathSiblings[0] = path.siblings.map(String);
  input.pathIndex[0] = String(path.index);
  input.nf = input.rho.map((r) => C.nullifier(w.skW, BigInt(r)).toString());
  input.u[1] = "6500"; // 10000 = 3000 + 6500 + 500
  recommit(input, 1);
  return reject(input, "fundedBy === 0");
});

console.log("Statement binding");
await test("no verification-key element of a public input is the identity", () => {
  assert.equal(keys.vkey.IC.length, 19);
  for (const P of keys.vkey.IC) assert.notDeepEqual(P, ["0", "1", "0"]);
});
await test("a proof fails for a statement changed in any of its 18 fields", async () => {
  for (let i = 0; i < 18; i++) {
    const x = [...payStatement];
    x[i] += 1n;
    assert.equal(await verify(keys, x, payProof), false, `field ${i}`);
  }
});

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
await shutdown();
process.exit(failed ? 1 : 0);
