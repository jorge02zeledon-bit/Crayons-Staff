import test from "node:test";
import assert from "node:assert/strict";
import { PHRASES, phrasesFor, pickPhrase } from "../lib/phrases.ts";

test("forty phrases per punch type, each with a blank for the name", () => {
  for (const kind of ["in", "break_start", "break_end", "out"]) {
    assert.equal(PHRASES[kind].length, 40, kind);
    for (const p of PHRASES[kind]) assert.match(p, /_{3,}/, p);
  }
});

test("the blank becomes the first name", () => {
  const s = pickPhrase("break_start", "Maria Lopez", 12, 0);
  assert.equal(s, "Enjoy your break, Maria!");
  assert.ok(!/_/.test(pickPhrase("out", "Tom Nguyen", 18, 0.99)));
  assert.match(pickPhrase("in", "", 8, 0.5), /there/);
});

test("time of day trims the pool", () => {
  for (const p of phrasesFor("in", 14)) assert.doesNotMatch(p, /morning/i);
  assert.ok(phrasesFor("in", 8).some((p) => /morning/i.test(p)));
  for (const p of phrasesFor("out", 12)) assert.doesNotMatch(p, /evening/i);
  for (const p of phrasesFor("out", 18)) assert.doesNotMatch(p, /\bday\b/i);
  assert.equal(phrasesFor("break_end", 10).length, 40);
});

test("random index stays inside the pool", () => {
  for (const r of [0, 0.5, 0.999, 1, 1.5, -1]) assert.ok(pickPhrase("in", "Ana", 9, r).length > 5);
});
