// Off-chain side of Band-Guard with a fixed test deployment: static keys, one
// mandate, three notes in the tree, one 24-hour deal. Each builder returns
// { input, statement }: the circuit assignment and the 18 public inputs.
import { H, address, nullifier, noteRandomness, cancelSecret, meteringSecret, commit, leafOf } from "./crypto.js";
import { MerkleTree } from "./tree.js";
import { TOKEN_BYTES, toBytes, fromBytes, leaseId, mInit, cancelAnchor } from "./metering.js";

// Must match circuits/main.circom.
export const D = 20, DZ = 12, NB = 15, TAU = 300n;
export const L = 288; // 24 h at 5-minute intervals
export const W_SB = 120n; // settlement window, seconds
export const NOW = 1_800_000_000n; // ledger time

const SK_O = 1111n; // treasury key (static test value)
const SK_W = 2222n; // wallet key (static test value)
const BM = 0xb4d01n; // Band Manager's ledger address

export const DEAL = { BM, b: 3n, z: 1001n, t0: NOW + 600n, t1: NOW + 600n + BigInt(L) * TAU, kappa: 30n, p: 10n };

/** Builds the fixed deployment. Call after crypto.init(). */
export function makeWorld() {
  const aO = address(SK_O), aW = address(SK_W);
  const zones = new MerkleTree(DZ, H);
  for (let z = 1000n; z < 1008n; z++) zones.insert(z); // 8 permitted areas; area z has index z - 1000
  // M = (pmax, cmax, B, Zroot, texp): channels 0..9 permitted
  const mandate = [20n, 6000n, 0b1111111111n, zones.root, NOW + 30n * 86400n];
  const hM = H(...mandate, aO);
  const tree = new MerkleTree(D, H);
  const note = (v, a, rho) => ({ v, rho, index: tree.insert(leafOf(commit(v, hM, a, rho))) });
  const wallet = [note(10000n, aW, noteRandomness(SK_W, hM, 1)), note(2000n, aW, noteRandomness(SK_W, hM, 2))];
  const treasury = note(5000n, aO, 12345n);
  return { skO: SK_O, skW: SK_W, aO, aW, zones, mandate, hM, tree, wallet, treasury };
}

const str = (x) => x.toString();
const DUMMY = { v: 0n, rho: 7n, index: null }; // value-0 input, need not be in the tree

function assemble(w, { mode, sk, ins, outs, aux, Lw = 0n, zoneIndex = 0 }) {
  const nf = ins.map((n) => nullifier(sk, n.rho));
  const cmOut = outs.map((o) => commit(o.v, o.h, o.a, o.rho));
  const paths = ins.map((n) => (n.index === null ? { siblings: new Array(D).fill(0n), index: 0 } : w.tree.path(n.index)));
  const zp = w.zones.path(zoneIndex);
  const input = {
    mode: str(mode), rt: str(w.tree.root), nf: nf.map(str), cmOut: cmOut.map((c) => [str(c.x), str(c.y)]), aux: aux.map(str),
    sk: str(sk), aO: str(w.aO), mand: [w.mandate.map(str), w.mandate.map(str)],
    v: ins.map((n) => str(n.v)), rho: ins.map((n) => str(n.rho)),
    pathSiblings: paths.map((p) => p.siblings.map(str)), pathIndex: paths.map((p) => str(p.index)),
    u: outs.map((o) => str(o.v)), hOut: outs.map((o) => str(o.h)), aOut: outs.map((o) => str(o.a)), rhoOut: outs.map((o) => str(o.rho)),
    L: str(Lw), zoneSiblings: zp.siblings.map(str), zoneIndex: str(zp.index),
  };
  const statement = [mode, w.tree.root, ...nf, cmOut[0].x, cmOut[0].y, cmOut[1].x, cmOut[1].y, ...aux];
  return { input, statement, nf, cmOut };
}

/** Allow(M, d), Eq. (allow), for the areas 1000..1007 of the fixed mandate. */
export function allow(w, d) {
  const [pmax, cmax, B, , texp] = w.mandate;
  const Lw = (d.t1 - d.t0) / TAU;
  return d.p <= pmax && Lw * d.p <= cmax && d.b < BigInt(NB) && ((B >> d.b) & 1n) === 1n && d.z >= 1000n && d.z < 1008n && d.t1 <= texp;
}

/** Algorithm 2 without the wallet's checks (the tests use it to build deals that must fail). */
export function buildPay(w, d = DEAL) {
  const Lw = (d.t1 - d.t0) / TAU, c = Lw * d.p;
  const ins = [w.wallet[0], DUMMY]; // the largest note covers c, so input 2 is a dummy
  const sid = leaseId(nullifier(w.skW, ins[0].rho)), sidF = fromBytes(sid);
  const y0 = mInit(sid, toBytes(meteringSecret(w.skW, sidF), TOKEN_BYTES), Number(Lw)); // metering anchor
  const z0 = cancelAnchor(sid, toBytes(cancelSecret(w.skW, sidF), TOKEN_BYTES)); // cancel anchor
  const tsb = NOW + W_SB < d.t0 ? NOW + W_SB : d.t0;
  const outs = [
    { v: ins[0].v - c, h: w.hM, a: w.aW, rho: noteRandomness(w.skW, sidF, 1) }, // change
    { v: 0n, h: w.hM, a: w.aW, rho: noteRandomness(w.skW, sidF, 2) }, // blank refund note
  ];
  const aux = [d.BM, d.p, d.t1, d.t0, d.b, d.z, d.kappa, fromBytes(y0), fromBytes(z0), tsb];
  const zoneIndex = d.z >= 1000n && d.z < 1008n ? Number(d.z - 1000n) : 0;
  return { ...assemble(w, { mode: 0n, sk: w.skW, ins, outs, aux, Lw, zoneIndex }), sid, y0, z0, tsb };
}

/** Algorithm 2 (Authorize) up to the proof; null where the algorithm returns "bottom". */
export function authorize(w, d = DEAL) {
  if ((d.t1 - d.t0) % TAU !== 0n || d.t1 <= d.t0 || !allow(w, d) || NOW >= d.t0) return null;
  if (w.wallet[0].v < ((d.t1 - d.t0) / TAU) * d.p) return null;
  return buildPay(w, d);
}

/** Algorithm 1 (Fund): treasury note 5000 -> wallet note 3000, change 1500, public payout 500 to rcp. */
export function buildFund(w) {
  const outs = [
    { v: 3000n, h: w.hM, a: w.aW, rho: noteRandomness(w.skW, w.hM, 3) },
    { v: 1500n, h: w.hM, a: w.aO, rho: 54321n },
  ];
  const aux = [0xabcdefn /* rcp */, 0n /* D */, 500n /* vpub */, 0n, 0n, 0n, 0n, 0n, 0n, 0n];
  return assemble(w, { mode: 2n, sk: w.skO, ins: [w.treasury, DUMMY], outs, aux });
}

/** Return: both wallet notes into one treasury note. */
export function buildReturn(w) {
  const outs = [
    { v: 12000n, h: w.hM, a: w.aO, rho: 111n },
    { v: 0n, h: w.hM, a: w.aO, rho: 222n },
  ];
  return assemble(w, { mode: 1n, sk: w.skW, ins: w.wallet, outs, aux: new Array(10).fill(0n) });
}
