// How the receptionist reads addresses aloud.
import assert from "node:assert/strict";
import { spokenAddress } from "../src/verticals/letting-agent";

assert.equal(spokenAddress("The Burton Building, 90-94 Oldham Street, Manchester, M4 1LJ"), "The Burton Building, 90 to 94 Oldham Street, Manchester, M4 1LJ");
assert.equal(spokenAddress("Flat 2a–2b High St"), "Flat 2a to 2b High St");
assert.equal(spokenAddress("1 Lower Ormond Street"), "1 Lower Ormond Street");
console.log("speech tests passed");
