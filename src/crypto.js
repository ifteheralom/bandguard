// Primitives of Band-Guard outside the circuit, matching circuits/lib.circom:
//   H      Poseidon over the BN254 scalar field (circomlib parameters)
//   PRF    PRF_sk(tag || x) = Poseidon(sk, tag, x)
//   Com    Pedersen commitment on Baby Jubjub with the bases of bases.json
import { readFileSync } from "node:fs";
import { buildPoseidon } from "circomlibjs";
import { babyjubjub } from "@noble/curves/misc.js";

export const Point = babyjubjub.Point;
/** Order of the prime-order subgroup of Baby Jubjub. */
export const SUBGROUP_ORDER = Point.Fn.ORDER;
/** BN254 scalar field (the field of the circuit). */
export const FIELD = Point.Fp.ORDER;

export const TAG = Object.freeze({ ADDRESS: 0n, NULLIFIER: 1n, NOTE: 2n, CANCEL: 3n, METER: 4n });
const MASK250 = (1n << 250n) - 1n;
const MASK248 = (1n << 248n) - 1n;

let poseidon = null;
let G = null;

/** Loads the Poseidon implementation and the commitment bases. Call once. */
export async function init() {
  if (poseidon) return;
  poseidon = await buildPoseidon("bn128"); // BN254, the field of the circuit
  const { bases } = JSON.parse(readFileSync(new URL("./bases.json", import.meta.url), "utf8"));
  G = bases.map((b) => {
    const P = Point.fromAffine({ x: BigInt(b.x), y: BigInt(b.y) });
    P.assertValidity();
    P.precompute(8, false); // fixed-base tables, built once
    return P;
  });
}

/** Poseidon hash of 1 to 16 field elements. */
export function H(...inputs) {
  return poseidon.F.toObject(poseidon(inputs));
}

export function prf(sk, tag, x) {
  return H(sk, tag, x);
}

export const address = (sk) => prf(sk, TAG.ADDRESS, 0n);
export const nullifier = (sk, rho) => prf(sk, TAG.NULLIFIER, rho);

/** Note randomness: a PRF output reduced to 250 bits (the circuit requires rho < 2^250). */
export const noteRandomness = (skW, x, j) => prf(skW, TAG.NOTE, H(x, BigInt(j))) & MASK250;
/** Per-lease secrets, reduced to 248 bits (the width of a metering token). */
export const cancelSecret = (skW, sid) => prf(skW, TAG.CANCEL, sid) & MASK248;
export const meteringSecret = (skW, sid) => prf(skW, TAG.METER, sid) & MASK248;

function mulBase(i, scalar) {
  const s = scalar % SUBGROUP_ORDER;
  return s === 0n ? Point.ZERO : G[i].multiply(s);
}

/** cm = rho*G0 + v*G1 + h*G2 + a*G3, as an affine point {x, y}. */
export function commit(v, h, a, rho) {
  return mulBase(0, rho).add(mulBase(1, v)).add(mulBase(2, h)).add(mulBase(3, a)).toAffine();
}

/** Leaf of the commitment tree for a commitment. */
export const leafOf = (cm) => H(cm.x, cm.y);
