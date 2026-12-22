"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { isHttpUrl, sanitizeDefaultName } = require("./util.cjs");

test("accepts only HTTP(S) URLs", () => {
  assert.equal(isHttpUrl("https://example.com/a"), true);
  assert.equal(isHttpUrl("http://localhost:3000"), true);
  assert.equal(isHttpUrl("javascript:alert(1)"), false);
  assert.equal(isHttpUrl("file:///etc/passwd"), false);
  assert.equal(isHttpUrl(""), false);
});

test("sanitizes save dialog default names", () => {
  assert.equal(sanitizeDefaultName("Vocals stem.wav"), "Vocals-stem.wav");
  assert.equal(sanitizeDefaultName("../secret"), "secret");
  assert.equal(sanitizeDefaultName(""), "download");
});
