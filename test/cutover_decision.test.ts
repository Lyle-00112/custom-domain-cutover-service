import assert from "node:assert/strict";
import test from "node:test";
import { chooseCutover } from "../src/cutover_decision.ts";

test("keeps traffic on the incumbent until verification and DNS writing both finish", () => {
  assert.equal(chooseCutover(false, true), "hold");
  assert.equal(chooseCutover(true, false), "hold");
  assert.equal(chooseCutover(true, true), "switch");
});
