// Instantiation used in the evaluation: commitment tree of depth 20, zone tree
// of depth 12, 15 channels (CBRS channel plan), 5-minute metering interval.
pragma circom 2.1.6;

include "relation.circom";

component main {public [mode, rt, nf, cmOut, aux]} = Relation(20, 12, 15, 300);
