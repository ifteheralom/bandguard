// PAYG metering (Sec. IV-C) and the per-lease anchors (Sec. V-D), outside the
// circuit. H is SHA-256 truncated to 248 bits, so that a token, the metering
// anchor y0 and the cancel anchor z0 each fit in one public input of the proof.
//
//   s_id    = H(nf_1)
//   y_L     = s,   y_{j-1} = H(s_id || j || y_j),   anchor y_0
//   z_0     = H(s_id || 0 || s_c)
import * as crypto from "node:crypto";

export const TOKEN_BYTES = 31;

const sha256 =
  typeof crypto.hash === "function"
    ? (buf) => crypto.hash("sha256", buf, "buffer")
    : (buf) => crypto.createHash("sha256").update(buf).digest();

const h248 = (buf) => sha256(buf).subarray(0, TOKEN_BYTES);

export const toBytes = (x, len) => Buffer.from(x.toString(16).padStart(2 * len, "0"), "hex");
export const fromBytes = (buf) => BigInt("0x" + buf.toString("hex"));

/** Lease identifier from the first nullifier (a field element), as 31 bytes. */
export function leaseId(nf1) {
  return h248(toBytes(nf1, 32));
}

// One link of the chain: H(s_id || j || y), with j as a 32-bit big-endian integer.
function link(scratch, j, y) {
  scratch.writeUInt32BE(j, TOKEN_BYTES);
  y.copy(scratch, TOKEN_BYTES + 4);
  return h248(scratch);
}

function scratchFor(sid) {
  const scratch = Buffer.alloc(2 * TOKEN_BYTES + 4);
  sid.copy(scratch, 0);
  return scratch;
}

/** MInit(s_id, s, L): the anchor y_0 of a chain of L tokens. L hash evaluations. */
export function mInit(sid, s, L) {
  const scratch = scratchFor(sid);
  let y = s;
  for (let j = L; j >= 1; j--) y = link(scratch, j, y);
  return y;
}

/** MToken(s_id, s, L, i): the token y_i, recomputed from the secret. L - i hash evaluations. */
export function mToken(sid, s, L, i) {
  if (i < 1 || i > L) throw new RangeError("token index out of range");
  const scratch = scratchFor(sid);
  let y = s;
  for (let j = L; j > i; j--) y = link(scratch, j, y);
  return y;
}

/** MVerify(s_id, k, y_k, i, y_i): does y_i hash down to the last accepted token y_k? i - k hash evaluations. */
export function mVerify(sid, k, yk, i, yi) {
  if (i <= k || yi.length !== TOKEN_BYTES) return false;
  const scratch = scratchFor(sid);
  let y = yi;
  for (let j = i; j > k; j--) y = link(scratch, j, y);
  return y.equals(yk);
}

/** Cancel anchor z_0 = H(s_id || 0 || s_c); index 0 never occurs in the chain. */
export function cancelAnchor(sid, sc) {
  return link(scratchFor(sid), 0, sc);
}
