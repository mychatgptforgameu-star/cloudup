import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import {
  ALPHABET,
  buildSecret,
  generatePassword,
  normalizePassword,
  renderSecret
} from "../tools/make-secret.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const code = fs.readFileSync(path.join(here, "..", "Code.js"), "utf8");

const SALT = "00112233445566778899aabbccddeeff";
const TOKEN_KEY = "ab".repeat(32);
const PASSWORD = "test-pass-1234";

// A tiny harness: the tool's secret as the prelude, login through Code.js.
function harness(prelude) {
  const cache = new Map();
  const out = { text: null };
  const sandbox = {
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cache.has(k) ? cache.get(k) : null),
        put: (k, v) => cache.set(k, v)
      })
    },
    Utilities: {
      computeHmacSha256Signature(value, key) {
        const dig = crypto.createHmac("sha256", key).update(String(value), "utf8").digest();
        return Array.from(dig, (b) => (b > 127 ? b - 256 : b));
      },
      Charset: { UTF_8: "UTF-8" }
    },
    ContentService: {
      createTextOutput(text) {
        out.text = text;
        return { setMimeType() { return this; } };
      },
      MimeType: { JSON: "application/json" }
    },
    console: { error: () => {}, log: () => {} }
  };
  vm.createContext(sandbox);
  vm.runInContext(prelude, sandbox, { filename: "secret.js" });
  vm.runInContext(code, sandbox, { filename: "Code.js" });
  return (body) => {
    sandbox.doPost({ postData: { contents: JSON.stringify(body) } });
    return JSON.parse(out.text);
  };
}

test("G1 buildSecret hashes the normalised password and renderSecret is the C12.5 line", () => {
  assert.equal(ALPHABET, "0123456789abcdefghjkmnpqrstvwxyz");
  const secret = buildSecret({ password: "TEST-pass 1234", salt: SALT, tokenKey: TOKEN_KEY });
  const own = crypto.createHmac("sha256", SALT).update("testpass1234", "utf8").digest("hex");
  assert.equal(secret.passHash, own);
  assert.equal(secret.v, 1);
  assert.equal(secret.salt, SALT);
  assert.equal(secret.tokenKey, TOKEN_KEY);
  assert.equal(
    renderSecret(secret),
    'const CLOUDUP_SECRET = Object.freeze({ v: 1, salt: "' + SALT +
      '", passHash: "' + own + '", tokenKey: "' + TOKEN_KEY + '" });\n'
  );
});

test("G2 a secret from the tool logs in through Code.js", () => {
  const secret = buildSecret({ password: PASSWORD, salt: SALT, tokenKey: TOKEN_KEY });
  const post = harness(renderSecret(secret));
  const b = post({ action: "login", password: PASSWORD });
  assert.equal(b.ok, true);
  assert.match(b.token, /^v1\.\d{13}\.[0-9a-f]{64}$/);
  assert.deepEqual(post({ action: "login", password: "nope" }).error, "bad_password");
});

test("G3 generatePassword formats 12 alphabet picks as xxxx-xxxx-xxxx", () => {
  let i = 0;
  const stub = () => i++;
  assert.equal(generatePassword(stub), "0123-4567-89ab");
});

test("G4 normalizePassword lower-cases and drops spaces, tabs and dashes", () => {
  assert.equal(normalizePassword("AB-cd 12\t"), "abcd12");
});
