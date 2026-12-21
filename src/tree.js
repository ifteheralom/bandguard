// Sparse incremental Merkle tree over a two-to-one hash. Empty leaves are 0.
// Level 0 holds the leaves; bit i of an index says whether the node at level
// i is a right child (the convention of MerklePath in circuits/lib.circom).
export class MerkleTree {
  constructor(depth, hash2) {
    this.depth = depth;
    this.hash2 = hash2;
    this.zeros = [0n];
    for (let i = 0; i < depth; i++) this.zeros.push(hash2(this.zeros[i], this.zeros[i]));
    this.layers = Array.from({ length: depth + 1 }, () => new Map());
    this.size = 0;
  }

  node(level, index) {
    return this.layers[level].get(index) ?? this.zeros[level];
  }

  get root() {
    return this.node(this.depth, 0);
  }

  /** Appends a leaf and returns its index. */
  insert(leaf) {
    if (this.size >= 2 ** this.depth) throw new Error("tree is full");
    const index = this.size++;
    let i = index;
    this.layers[0].set(i, leaf);
    for (let level = 0; level < this.depth; level++) {
      const left = this.node(level, i & ~1);
      const right = this.node(level, i | 1);
      i >>= 1;
      this.layers[level + 1].set(i, this.hash2(left, right));
    }
    return index;
  }

  /** Sibling path of a leaf: { siblings, index }. */
  path(index) {
    const siblings = [];
    let i = index;
    for (let level = 0; level < this.depth; level++) {
      siblings.push(this.node(level, i ^ 1));
      i >>= 1;
    }
    return { siblings, index };
  }
}
