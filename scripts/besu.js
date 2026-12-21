// Gas and latency of the escrow's steps on the Besu QBFT network of besu/:
// `npm run besu` (after `besu/network.sh up`). Reports, per step, the gas of
// the transaction from its receipt and the time from submission to inclusion
// in a block. Set RPC to use another node (default http://127.0.0.1:8545).
import { mkdirSync, writeFileSync } from "node:fs";
import { JsonRpcProvider, Wallet, ContractFactory, Contract } from "ethers";
import { compile, runSteps } from "./steps.js";
import { shutdown } from "../src/prover.js";

const provider = new JsonRpcProvider(process.env.RPC ?? "http://127.0.0.1:8545", undefined, { pollingInterval: 100 });
// The network charges no gas price, so a fresh account needs no funds.
const signer = Wallet.createRandom().connect(provider);
const fees = { type: 0, gasPrice: 0n };

const network = {
  client: await provider.send("web3_clientVersion", []).catch(() => "unknown"),
  chainId: Number((await provider.getNetwork()).chainId),
  validators: (await provider.send("qbft_getValidatorsByBlockNumber", ["latest"]).catch(() => [])).length,
};
const [b1, b0] = [await provider.getBlock("latest"), await provider.getBlock((await provider.getBlockNumber()) - 1)];
network.blockPeriodSeconds = b1.timestamp - b0.timestamp;
console.log(`${network.client}, chain ${network.chainId}, ${network.validators} validators, block period ${network.blockPeriodSeconds} s\n`);

const art = await compile();
const deploy = async (bytecode, abi = [], args = []) => {
  const contract = await new ContractFactory(abi, bytecode, signer).deploy(...args, { ...fees, gasLimit: 10_000_000n });
  const receipt = await contract.deploymentTransaction().wait();
  return { address: await contract.getAddress(), gas: receipt.gasUsed };
};
const verifier = await deploy(art.verifier);
const poseidon = await deploy(art.poseidon);
const escrowDeployed = await deploy(art.steps, art.iface, [verifier.address, poseidon.address]);
const escrow = new Contract(escrowDeployed.address, art.iface, signer);
const deployment = { verifier: Number(verifier.gas), poseidon: Number(poseidon.gas), escrowSteps: Number(escrowDeployed.gas) };
console.log("deployment gas:", deployment, "\n");

const latencies = [];
const send = async (fn, args) => {
  // A reverting call is detected before submission, as a client would do.
  await escrow[fn].staticCall(...args);
  const t = performance.now();
  const tx = await escrow[fn](...args, { ...fees, gasLimit: 5_000_000n });
  const receipt = await tx.wait();
  const ms = performance.now() - t;
  if (receipt.status !== 1) throw new Error(`${fn} reverted`);
  latencies.push(ms);
  return { gas: receipt.gasUsed, ms };
};
const read = (fn) => escrow[fn]();

const rows = await runSteps(send, read);
const mean = latencies.reduce((x, y) => x + y, 0) / latencies.length;
const latency = { transactions: latencies.length, meanMs: Math.round(mean), minMs: Math.round(Math.min(...latencies)), maxMs: Math.round(Math.max(...latencies)) };
console.log(`latency from submission to inclusion: mean ${latency.meanMs} ms, min ${latency.minMs}, max ${latency.maxMs} (${latency.transactions} transactions)`);

mkdirSync(new URL("../results/", import.meta.url), { recursive: true });
writeFileSync(new URL("../results/besu.json", import.meta.url), JSON.stringify({ network, solc: art.solc, gas: "transaction gas from the receipt", deployment, latency, rows }, null, 2) + "\n");
console.log("written: results/besu.json");
await shutdown();
process.exit(0);
