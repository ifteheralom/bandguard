// The Band-Guard relation R (Sec. V-B, Fig. "relation"): one circuit, three modes.
//
// Statement (public inputs, in this order; 18 field elements):
//   mode            0 = pay, 1 = return, 2 = fund
//   rt              root of the commitment tree
//   nf[2]           nullifiers of the two inputs
//   cmOut[2][2]     output commitments (affine Baby Jubjub points)
//   aux[10]         public terms of the mode; unused slots are zero
//
//   slot   pay mode                          fund mode
//   aux[0] BM   (payee)                      rcp  (recipient of the payout)
//   aux[1] p    (unit price)                 D    (public deposit)
//   aux[2] t1   (end of the window)          vpub (public payout)
//   aux[3] t0   (start of the window)        0
//   aux[4] b    (channel index)              0
//   aux[5] z    (license area)               0
//   aux[6] kappa (operating limits)          0
//   aux[7] y0   (metering anchor)            0
//   aux[8] z0   (cancel anchor)              0
//   aux[9] tsb  (settlement deadline)        0
//
// aux[0], aux[6..9] are unrelated to the witness. They are bound by the
// constraints x_i * 0 = 0 that the Groth16 setup of snarkjs adds for every
// public input (scripts/test.js checks this on the verification key).
//
// Parameters: D depth of the commitment tree, DZ depth of the zone tree,
// NB number of channels in the bitmap, TAU metering interval in seconds.
pragma circom 2.1.6;

include "circomlib/circuits/comparators.circom";
include "lib.circom";

template Relation(D, DZ, NB, TAU) {
    // ---- statement ----
    signal input mode;
    signal input rt;
    signal input nf[2];
    signal input cmOut[2][2];
    signal input aux[10];

    // ---- witness ----
    signal input sk;                  // spending key
    signal input aO;                  // treasury address
    signal input mand[2][5];          // per input: pmax, cmax, B (bitmap), Zroot, texp
    signal input v[2];                // input values
    signal input rho[2];              // input randomness
    signal input pathSiblings[2][D];  // input paths in the commitment tree
    signal input pathIndex[2];
    signal input u[2];                // output values
    signal input hOut[2];             // output mandate hashes
    signal input aOut[2];             // output addresses
    signal input rhoOut[2];           // output randomness
    signal input L;                   // number of intervals of the deal (pay)
    signal input zoneSiblings[DZ];    // path of the area in the zone tree (pay)
    signal input zoneIndex;

    var G2[2] = BG_G2();
    var G3[2] = BG_G3();

    // ---- mode flags ----
    component isPay = IsZero();
    isPay.in <== mode;
    component isRet = IsEqual();
    isRet.in[0] <== mode;
    isRet.in[1] <== 1;
    component isFund = IsEqual();
    isFund.in[0] <== mode;
    isFund.in[1] <== 2;
    isPay.out + isRet.out + isFund.out === 1;

    // ---- 1. inputs ----
    // a = PRF_sk(0)
    component addr = PRF();
    addr.sk <== sk;
    addr.tag <== 0;
    addr.x <== 0;
    signal a <== addr.out;

    component aP = FieldMulFix(G3);   // a * G3, shared by both inputs
    aP.in <== a;

    component hM[2];
    component hP[2];
    component cmIn[2];
    component nfc[2];
    component leaf[2];
    component path[2];
    signal h[2];
    for (var i = 0; i < 2; i++) {
        // h_i = H(M_i, aO)
        hM[i] = Poseidon(6);
        for (var k = 0; k < 5; k++) {
            hM[i].inputs[k] <== mand[i][k];
        }
        hM[i].inputs[5] <== aO;
        h[i] <== hM[i].out;

        // cm_i = Com(v_i, h_i, a; rho_i); also v_i < 2^64, rho_i < 2^250
        hP[i] = FieldMulFix(G2);
        hP[i].in <== h[i];
        cmIn[i] = Commit();
        cmIn[i].rho <== rho[i];
        cmIn[i].v <== v[i];
        cmIn[i].hP[0] <== hP[i].out[0];
        cmIn[i].hP[1] <== hP[i].out[1];
        cmIn[i].aP[0] <== aP.out[0];
        cmIn[i].aP[1] <== aP.out[1];

        // nf_i = PRF_sk(1 || rho_i)
        nfc[i] = PRF();
        nfc[i].sk <== sk;
        nfc[i].tag <== 1;
        nfc[i].x <== rho[i];
        nfc[i].out === nf[i];

        // v_i = 0, or cm_i lies under rt
        leaf[i] = Poseidon(2);
        leaf[i].inputs[0] <== cmIn[i].out[0];
        leaf[i].inputs[1] <== cmIn[i].out[1];
        path[i] = MerklePath(D);
        path[i].leaf <== leaf[i].out;
        path[i].index <== pathIndex[i];
        for (var k = 0; k < D; k++) {
            path[i].siblings[k] <== pathSiblings[i][k];
        }
        (path[i].root - rt) * v[i] === 0;
    }

    // ---- 2. outputs ----
    // cm'_j = Com(u_j, h'_j, a'_j; rho'_j); also u_j < 2^64, rho'_j < 2^250
    component hOutP[2];
    component aOutP[2];
    component cmO[2];
    for (var j = 0; j < 2; j++) {
        hOutP[j] = FieldMulFix(G2);
        hOutP[j].in <== hOut[j];
        aOutP[j] = FieldMulFix(G3);
        aOutP[j].in <== aOut[j];
        cmO[j] = Commit();
        cmO[j].rho <== rhoOut[j];
        cmO[j].v <== u[j];
        cmO[j].hP[0] <== hOutP[j].out[0];
        cmO[j].hP[1] <== hOutP[j].out[1];
        cmO[j].aP[0] <== aOutP[j].out[0];
        cmO[j].aP[1] <== aOutP[j].out[1];
        cmO[j].out[0] === cmOut[j][0];
        cmO[j].out[1] === cmOut[j][1];
    }

    // ---- 3. ranges of the public amounts and times ----
    // aux[1] is p or D, aux[2] is t1 or vpub, aux[3] is t0.
    component auxRange[3];
    for (var k = 0; k < 3; k++) {
        auxRange[k] = Num2Bits(64);
        auxRange[k].in <== aux[k + 1];
    }

    // ---- 4. pay mode: Allow(M_1, d) ----
    // The mandate of input 1; in pay mode M_1 = M_2 is enforced below.
    signal pmax <== mand[0][0];
    signal cmax <== mand[0][1];
    signal zroot <== mand[0][3];
    signal texp <== mand[0][4];
    component pmaxRange = Num2Bits(64);
    pmaxRange.in <== pmax;
    component cmaxRange = Num2Bits(64);
    cmaxRange.in <== cmax;
    component texpRange = Num2Bits(64);
    texpRange.in <== texp;
    component bitmap = Num2Bits(NB);
    bitmap.in <== mand[0][2];

    // L = (t1 - t0) / TAU and c = L * p, with L < 2^32 and c < 2^64.
    component lRange = Num2Bits(32);
    lRange.in <== L;
    isPay.out * (L * TAU - aux[2] + aux[3]) === 0;
    signal c <== L * aux[1];
    component cRange = Num2Bits(64);
    cRange.in <== c;

    // p <= pmax
    component leP = LessEqThan(64);
    leP.in[0] <== aux[1];
    leP.in[1] <== pmax;
    isPay.out * (1 - leP.out) === 0;

    // c <= cmax
    component leC = LessEqThan(64);
    leC.in[0] <== c;
    leC.in[1] <== cmax;
    isPay.out * (1 - leC.out) === 0;

    // t1 <= texp
    component leT = LessEqThan(64);
    leT.in[0] <== aux[2];
    leT.in[1] <== texp;
    isPay.out * (1 - leT.out) === 0;

    // b in B: bit b of the bitmap is set (fails for b >= NB)
    component isB[NB];
    signal sel[NB];
    var inB = 0;
    for (var k = 0; k < NB; k++) {
        isB[k] = IsEqual();
        isB[k].in[0] <== aux[4];
        isB[k].in[1] <== k;
        sel[k] <== isB[k].out * bitmap.out[k];
        inB += sel[k];
    }
    isPay.out * (1 - inB) === 0;

    // z in Z: Merkle path to the zone root of the mandate
    component zone = MerklePath(DZ);
    zone.leaf <== aux[5];
    zone.index <== zoneIndex;
    for (var k = 0; k < DZ; k++) {
        zone.siblings[k] <== zoneSiblings[k];
    }
    isPay.out * (zone.root - zroot) === 0;

    // ---- 5. value and destination, per mode ----
    // pay:    v1 + v2 = c + u1,  u2 = 0
    // return: v1 + v2 = u1,      u2 = 0
    // fund:   v1 + v2 + D = u1 + u2 + vpub
    signal dep <== isFund.out * aux[1];
    signal wd <== isFund.out * aux[2];
    signal paid <== isPay.out * c;
    v[0] + v[1] + dep === u[0] + u[1] + paid + wd;
    (isPay.out + isRet.out) * u[1] === 0;

    // pay and return: M_1 = M_2, outputs under the mandate of the inputs
    (isPay.out + isRet.out) * (h[0] - h[1]) === 0;
    for (var j = 0; j < 2; j++) {
        (isPay.out + isRet.out) * (hOut[j] - h[0]) === 0;
        isPay.out * (aOut[j] - a) === 0;      // pay: back to the spender
        isRet.out * (aOut[j] - aO) === 0;     // return: to the treasury
    }

    // fund: funded inputs can be spent only by the treasury their mandate names
    signal fundedBy <== (v[0] + v[1]) * (a - aO);
    isFund.out * fundedBy === 0;
}
