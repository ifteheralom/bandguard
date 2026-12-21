// Groth16 with snarkjs: witness generation, proving, verification.
import { readFileSync } from "node:fs";
import * as snarkjs from "snarkjs";

const build = (f) => new URL(`../build/${f}`, import.meta.url);

/** Reads the witness generator and the keys into memory once. */
export function loadKeys() {
  return {
    wasm: new Uint8Array(readFileSync(build("main_js/main.wasm"))),
    zkey: new Uint8Array(readFileSync(build("main.zkey"))),
    vkey: JSON.parse(readFileSync(build("verification_key.json"), "utf8")),
  };
}

/** Witness for an assignment (throws if a constraint fails). */
export async function witness(keys, input) {
  const out = { type: "mem" };
  await snarkjs.wtns.calculate(input, keys.wasm, out);
  return out;
}

export const proveWitness = (keys, wtns) => snarkjs.groth16.prove(keys.zkey, wtns);
export const prove = async (keys, input) => proveWitness(keys, await witness(keys, input));
export const verify = (keys, statement, proof) => snarkjs.groth16.verify(keys.vkey, statement.map(String), proof);

/** Stops snarkjs's worker threads so the process can exit. */
export async function shutdown() {
  if (globalThis.curve_bn128) await globalThis.curve_bn128.terminate();
}
