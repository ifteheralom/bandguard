// Gas of the escrow's steps on an in-process EVM, without any network:
// `npm run onchain`. Reports execution gas (without the 21,000 base and calldata).
import { mkdirSync, writeFileSync } from "node:fs";
import { createEVM } from "@ethereumjs/evm";
import { createAddressFromString, hexToBytes, bytesToHex } from "@ethereumjs/util";
import { compile, runSteps } from "./steps.js";
import { shutdown } from "../src/prover.js";

const art = await compile();
const evm = await createEVM();
const caller = createAddressFromString("0x00000000000000000000000000000000000b4d01");
const run = async (to, data) => {
  const res = await evm.runCall({ caller, to, data: hexToBytes(data), gasLimit: 100_000_000n });
  if (res.execResult.exceptionError) throw new Error(res.execResult.exceptionError.error);
  return res;
};
const verifier = (await run(undefined, art.verifier)).createdAddress;
const poseidon = (await run(undefined, art.poseidon)).createdAddress;
const escrow = (await run(undefined, art.steps + art.iface.encodeDeploy([verifier.toString(), poseidon.toString()]).slice(2))).createdAddress;

const send = async (fn, args) => ({ gas: (await run(escrow, art.iface.encodeFunctionData(fn, args))).execResult.executionGasUsed });
const read = async (fn) => art.iface.decodeFunctionResult(fn, bytesToHex((await run(escrow, art.iface.encodeFunctionData(fn, []))).execResult.returnValue))[0];

const rows = await runSteps(send, read);
mkdirSync(new URL("../results/", import.meta.url), { recursive: true });
writeFileSync(new URL("../results/onchain.json", import.meta.url), JSON.stringify({ evm: "@ethereumjs/evm, execution gas", solc: art.solc, rows }, null, 2) + "\n");
console.log("written: results/onchain.json");
await shutdown();
process.exit(0);
