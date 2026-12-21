// Compiles the circuit and runs a Groth16 setup: `npm run setup` (once).
// Single-party setup for benchmarking only; such keys must not be deployed.
// Set PTAU=/path/to/file.ptau to use a public powers-of-tau file (2^15 or more).
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as snarkjs from "snarkjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const b = (f) => `${root}build/${f}`;
mkdirSync(b(""), { recursive: true });

// circom from PATH (or $CIRCOM); otherwise the same compiler from the circom2 npm package.
const native = process.env.CIRCOM || "circom";
const [cmd, pre] = spawnSync(native, ["--version"]).status === 0 ? [native, []] : [process.execPath, [`${root}node_modules/circom2/cli.js`]];
console.log("1/3 compiling the circuit");
// Relative paths with the project as working directory, and circuits/ as an
// include path, so that includes also resolve on Windows.
execFileSync(cmd, [...pre, "circuits/main.circom", "--r1cs", "--wasm", "--O2", "-l", "node_modules", "-l", "circuits", "-o", "build"], {
  cwd: root,
  stdio: ["ignore", "ignore", "inherit"],
});
const info = await snarkjs.r1cs.info(b("main.r1cs"));
const power = Math.ceil(Math.log2(info.nConstraints + info.nPubInputs + 1));

let ptau = process.env.PTAU ?? b(`pot${power}.ptau`);
if (!existsSync(ptau)) {
  console.log(`2/3 generating powers of tau, 2^${power} (several minutes)`);
  const curve = await snarkjs.curves.getCurveFromName("bn128");
  await snarkjs.powersOfTau.newAccumulator(curve, power, b("pot_0.ptau"));
  await snarkjs.powersOfTau.contribute(b("pot_0.ptau"), b("pot_1.ptau"), "benchmark", "benchmark-entropy");
  await snarkjs.powersOfTau.preparePhase2(b("pot_1.ptau"), ptau);
  rmSync(b("pot_0.ptau"));
  rmSync(b("pot_1.ptau"));
}
console.log("3/3 deriving the keys");
await snarkjs.zKey.newZKey(b("main.r1cs"), ptau, b("main_0.zkey"));
await snarkjs.zKey.contribute(b("main_0.zkey"), b("main.zkey"), "benchmark", "benchmark-entropy");
rmSync(b("main_0.zkey"));
writeFileSync(b("verification_key.json"), JSON.stringify(await snarkjs.zKey.exportVerificationKey(b("main.zkey"))));

console.log({
  constraints: info.nConstraints,
  wires: info.nVars,
  publicInputs: info.nPubInputs,
  provingKeyMiB: +(statSync(b("main.zkey")).size / 2 ** 20).toFixed(1),
  witnessGeneratorMiB: +(statSync(b("main_js/main.wasm")).size / 2 ** 20).toFixed(1),
});
process.exit(0);
