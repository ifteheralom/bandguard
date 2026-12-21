// Building blocks of the Band-Guard relation: PRF, note commitment, Merkle path.
pragma circom 2.1.6;

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/bitify.circom";
include "circomlib/circuits/babyjub.circom";
include "circomlib/circuits/escalarmulfix.circom";
include "bases.circom";

// PRF_sk(tag || x) = Poseidon(sk, tag, x).
// Tags: 0 address, 1 nullifier (2, 3, 4 are used only outside the circuit).
template PRF() {
    signal input sk;
    signal input tag;
    signal input x;
    signal output out;

    component h = Poseidon(3);
    h.inputs[0] <== sk;
    h.inputs[1] <== tag;
    h.inputs[2] <== x;
    out <== h.out;
}

// s * BASE for a field element s, with its canonical 254-bit decomposition.
// The result depends on s modulo the subgroup order; s is a Poseidon output
// (mandate hash or address), so two openings would need a second preimage.
template FieldMulFix(BASE) {
    signal input in;
    signal output out[2];

    component bits = Num2Bits_strict();
    bits.in <== in;
    component mul = EscalarMulFix(254, BASE);
    for (var i = 0; i < 254; i++) {
        mul.e[i] <== bits.out[i];
    }
    out[0] <== mul.out[0];
    out[1] <== mul.out[1];
}

// cm = rho*G0 + v*G1 + hP + aP, where hP = h*G2 and aP = a*G3 are computed by
// the caller (so that a shared address is multiplied once).
// Enforces rho < 2^250 (below the subgroup order, so a note has exactly one
// randomness and hence one nullifier) and v < 2^64.
template Commit() {
    signal input rho;
    signal input v;
    signal input hP[2];
    signal input aP[2];
    signal output out[2];

    var G0[2] = BG_G0();
    var G1[2] = BG_G1();

    component rhoBits = Num2Bits(250);
    rhoBits.in <== rho;
    component mulRho = EscalarMulFix(250, G0);
    for (var i = 0; i < 250; i++) {
        mulRho.e[i] <== rhoBits.out[i];
    }

    component vBits = Num2Bits(64);
    vBits.in <== v;
    component mulV = EscalarMulFix(64, G1);
    for (var i = 0; i < 64; i++) {
        mulV.e[i] <== vBits.out[i];
    }

    component add1 = BabyAdd();
    add1.x1 <== mulRho.out[0];
    add1.y1 <== mulRho.out[1];
    add1.x2 <== mulV.out[0];
    add1.y2 <== mulV.out[1];

    component add2 = BabyAdd();
    add2.x1 <== hP[0];
    add2.y1 <== hP[1];
    add2.x2 <== aP[0];
    add2.y2 <== aP[1];

    component add3 = BabyAdd();
    add3.x1 <== add1.xout;
    add3.y1 <== add1.yout;
    add3.x2 <== add2.xout;
    add3.y2 <== add2.yout;

    out[0] <== add3.xout;
    out[1] <== add3.yout;
}

// Root of a Poseidon Merkle tree of the given depth from a leaf, its sibling
// path and its index (bit i of the index is 1 if the node at level i is a
// right child).
template MerklePath(depth) {
    signal input leaf;
    signal input siblings[depth];
    signal input index;
    signal output root;

    component idx = Num2Bits(depth);
    idx.in <== index;

    component h[depth];
    signal cur[depth + 1];
    signal left[depth];
    cur[0] <== leaf;
    for (var i = 0; i < depth; i++) {
        left[i] <== cur[i] + idx.out[i] * (siblings[i] - cur[i]);
        h[i] = Poseidon(2);
        h[i].inputs[0] <== left[i];
        h[i].inputs[1] <== cur[i] + siblings[i] - left[i];
        cur[i + 1] <== h[i].out;
    }
    root <== cur[depth];
}
