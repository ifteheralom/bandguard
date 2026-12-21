// SPDX-License-Identifier: MIT
// The cryptographic steps of the Band-Guard escrow, one function each, for the
// on-chain rows of Table II. Not the full escrow: no funds, charter records or
// lease table.
pragma solidity ^0.8.20;

interface IVerifier {
    function verifyProof(uint256[2] calldata a, uint256[2][2] calldata b, uint256[2] calldata c, uint256[18] calldata x)
        external view returns (bool);
}

interface IPoseidon2 {
    function poseidon(uint256[2] calldata inputs) external pure returns (uint256);
}

contract EscrowSteps {
    uint256 constant DEPTH = 20;
    // Baby Jubjub over the BN254 scalar field: a x^2 + y^2 = 1 + d x^2 y^2
    uint256 constant Q = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    uint256 constant A = 168700;
    uint256 constant Dc = 168696;
    // Commitment base G1 (the value base), as in circuits/bases.circom
    uint256 constant G1X = 10779686973548126816232236979665010998295567158385065859590021148916395355060;
    uint256 constant G1Y = 19260458693228463113966084220766014839255727685907203495449762916855139755478;

    IVerifier immutable verifier;
    IPoseidon2 immutable hasher;

    // Commitment tree (incremental Merkle tree, empty leaf 0)
    uint256[DEPTH] zeros;
    uint256[DEPTH] filled;
    uint256 public root;
    uint256 public size;

    // One lease: last paid token and its index
    bytes31 public token;
    uint32 public idx;

    // Last refund note
    uint256 public refundX;
    uint256 public refundY;

    constructor(address verifier_, address hasher_) {
        verifier = IVerifier(verifier_);
        hasher = IPoseidon2(hasher_);
        uint256 z = 0;
        for (uint256 i = 0; i < DEPTH; i++) {
            zeros[i] = z;
            z = hasher.poseidon([z, z]);
        }
        root = z;
    }

    /// Step 1: Verify(vk, x, pi) for the 18 public inputs of the relation.
    function verify(uint256[2] calldata a, uint256[2][2] calldata b, uint256[2] calldata c, uint256[18] calldata x) external {
        require(verifier.verifyProof(a, b, c, x), "invalid proof");
    }

    /// Step 2: insert a note commitment into the tree (DEPTH + 1 Poseidon hashes).
    function insert(uint256 cmX, uint256 cmY) external {
        _insert(cmX, cmY);
    }

    function _insert(uint256 cmX, uint256 cmY) internal {
        uint256 node = hasher.poseidon([cmX, cmY]);
        uint256 i = size++;
        for (uint256 level = 0; level < DEPTH; level++) {
            if (i & 1 == 0) {
                filled[level] = node;
                node = hasher.poseidon([node, zeros[level]]);
            } else {
                node = hasher.poseidon([filled[level], node]);
            }
            i >>= 1;
        }
        root = node;
    }

    /// Opens the lease of the token steps with its metering anchor y0.
    function open(bytes31 y0) external {
        token = y0;
        idx = 0;
    }

    /// Step 3: the token check of Claim. Hashing y_i down i - idx steps must give the last paid token.
    function claim(bytes31 sid, uint32 i, bytes31 yi) external {
        require(i > idx, "no new unit");
        bytes31 y = yi;
        for (uint32 j = i; j > idx; j--) {
            y = bytes31(sha256(abi.encodePacked(sid, j, y)));
        }
        require(y == token, "invalid token");
        token = yi;
        idx = i;
    }

    /// Step 4: the refund of Close, cm_r + amount * G1 on Baby Jubjub.
    function refund(uint256 cmX, uint256 cmY, uint64 amount) external {
        (refundX, refundY) = _refund(cmX, cmY, amount);
    }

    function _refund(uint256 cmX, uint256 cmY, uint64 amount) internal view returns (uint256, uint256) {
        // amount * G1 by double-and-add in projective coordinates, then one affine addition
        uint256[3] memory acc = [uint256(0), 1, 1];
        uint256[3] memory base = [G1X, G1Y, 1];
        uint256 k = amount;
        while (k != 0) {
            if (k & 1 == 1) acc = _add(acc, base);
            base = _add(base, base);
            k >>= 1;
        }
        acc = _add(acc, [cmX, cmY, 1]);
        uint256 zinv = _inverse(acc[2]);
        return (mulmod(acc[0], zinv, Q), mulmod(acc[1], zinv, Q));
    }

    // Complete addition on a twisted Edwards curve, projective coordinates.
    function _add(uint256[3] memory p, uint256[3] memory r) internal pure returns (uint256[3] memory o) {
        uint256 a = mulmod(p[2], r[2], Q);
        uint256 b = mulmod(a, a, Q);
        uint256 c = mulmod(p[0], r[0], Q);
        uint256 d = mulmod(p[1], r[1], Q);
        uint256 e = mulmod(Dc, mulmod(c, d, Q), Q);
        uint256 f = addmod(b, Q - e, Q);
        uint256 g = addmod(b, e, Q);
        uint256 t = mulmod(addmod(p[0], p[1], Q), addmod(r[0], r[1], Q), Q);
        t = addmod(t, Q - addmod(c, d, Q), Q);
        o[0] = mulmod(a, mulmod(f, t, Q), Q);
        o[1] = mulmod(a, mulmod(g, addmod(d, Q - mulmod(A, c, Q), Q), Q), Q);
        o[2] = mulmod(f, g, Q);
    }

    // Inverse modulo Q by the modular-exponentiation precompile.
    function _inverse(uint256 x) internal view returns (uint256 r) {
        (bool ok, bytes memory out) = address(5).staticcall(abi.encode(uint256(32), uint256(32), uint256(32), x, Q - 2, Q));
        require(ok, "modexp failed");
        r = abi.decode(out, (uint256));
    }
}
