import assert from "node:assert/strict";
import test from "node:test";
import { redact } from "../src/redact.mjs";

test("explicit JSON cookie headers redact all values without damaging the surrounding object", () => {
  const input = JSON.stringify({
    Cookie: 'session=fixture first; preferences="synthetic quote"; other=fixture',
    "Set-Cookie": "id=fixture; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly",
    "X-Cookie": "public metadata",
    ordinary: "cookie recipe"
  });
  const expected = JSON.stringify({
    Cookie: "[REDACTED]", "Set-Cookie": "[REDACTED]",
    "X-Cookie": "public metadata", ordinary: "cookie recipe"
  });
  assert.equal(redact(input), expected);
  assert.equal(redact(expected), expected);
});

test("raw header blocks and curl header arguments redact complete cookies", () => {
  const input = "> Cookie: fixture-session=abc; foo=def\n< Set-Cookie: sid=abc; Secure\r\nContent-Type: text/plain\n-H 'Cookie: sid=xyz; other=abc'\n--header=\"Set-Cookie: id=xyz; HttpOnly\"";
  const expected = "> Cookie: [REDACTED]\n< Set-Cookie: [REDACTED]\r\nContent-Type: text/plain\n-H 'Cookie: [REDACTED]'\n--header=\"Set-Cookie: [REDACTED]\"";
  assert.equal(redact(input), expected);
  assert.equal(redact(expected), expected);
});

test("non-header mentions and lookalike field names stay unchanged", () => {
  const input = 'Cookie recipe: flour\nX-Cookie: ordinary\n{"cookieCount":4,"note":"a cookie recipe","Cookie":""}\n--header "X-Cookie: ordinary"';
  assert.equal(redact(input), input);
});

test("JSON arrays of repeated cookie header values preserve array structure", () => {
  const input = JSON.stringify({"set-cookie": ["first=fixture; Secure", 'second="fixture"; HttpOnly', ""], "X-Cookie": ["keep"]});
  const expected = JSON.stringify({"set-cookie": ["[REDACTED]", "[REDACTED]", ""], "X-Cookie": ["keep"]});
  assert.equal(redact(input), expected);
  assert.equal(redact(expected), expected);
});
