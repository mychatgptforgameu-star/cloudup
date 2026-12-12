/**
 * Build receiver/secret.js for the CloudUp receiver.
 *
 * Script use:
 *   node receiver/tools/make-secret.mjs --out receiver/secret.js --password-out <file> \
 *     [--password-file <file>] [--force]
 *
 * Prints only WROTE lines; the password and the keys are never printed.
 * Exit 0 ok, 2 usage error or refusal.
 */

import crypto from "node:crypto";
import fs from "node:fs";

export const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

export function normalizePassword(s) {
  return String(s).toLowerCase().replace(/[\s-]+/g, "");
}

/** 12 picks of randomInt(32), as xxxx-xxxx-xxxx. */
export function generatePassword(randomInt) {
  let out = "";
  for (let i = 0; i < 12; i++) {
    if (i === 4 || i === 8) {
      out += "-";
    }
    out += ALPHABET[randomInt(32)];
  }
  return out;
}

export function buildSecret({ password, salt, tokenKey }) {
  const passHash = crypto
    .createHmac("sha256", salt)
    .update(normalizePassword(password), "utf8")
    .digest("hex");
  return { v: 1, salt, passHash, tokenKey };
}

/** The one-line secret file content. */
export function renderSecret(secret) {
  return 'const CLOUDUP_SECRET = Object.freeze({ v: 1, salt: "' + secret.salt +
    '", passHash: "' + secret.passHash + '", tokenKey: "' + secret.tokenKey + '" });\n';
}

function usage(message) {
  process.stderr.write("make-secret: " + message + "\n");
  process.stderr.write("usage: node make-secret.mjs --out <path> --password-out <path>" +
    " [--password-file <path>] [--force]\n");
  process.exit(2);
}

function main() {
  const args = process.argv.slice(2);
  const opts = { force: false };
  let i = 0;
  function next(name) {
    i += 1;
    if (i >= args.length) {
      usage("missing value for " + name);
    }
    return args[i];
  }
  for (; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--force") {
      opts.force = true;
    } else if (a === "--out") {
      opts.out = next(a);
    } else if (a === "--password-out") {
      opts.passwordOut = next(a);
    } else if (a === "--password-file") {
      opts.passwordFile = next(a);
    } else {
      usage("unknown argument " + a);
    }
  }
  if (!opts.out) {
    usage("--out is required");
  }
  if (!opts.passwordOut) {
    usage("--password-out is required");
  }
  if (fs.existsSync(opts.out) && !opts.force) {
    usage("refusing to overwrite " + opts.out + " without --force");
  }

  let password;
  if (opts.passwordFile) {
    try {
      password = fs.readFileSync(opts.passwordFile, "utf8");
    } catch (err) {
      usage("cannot read " + opts.passwordFile);
    }
    if (normalizePassword(password).length < 8) {
      usage("password in " + opts.passwordFile + " is under 8 characters once normalised");
    }
  } else {
    password = generatePassword(crypto.randomInt);
  }

  const salt = crypto.randomBytes(16).toString("hex");
  const tokenKey = crypto.randomBytes(32).toString("hex");
  const secret = buildSecret({ password, salt, tokenKey });

  fs.writeFileSync(opts.out, renderSecret(secret), "utf8");
  console.log("WROTE " + opts.out);
  fs.writeFileSync(opts.passwordOut, password + "\n", "utf8");
  console.log("WROTE " + opts.passwordOut);
  process.exit(0);
}

const self = (process.argv[1] || "").replace(/\\/g, "/").toLowerCase();
if (self.endsWith("/make-secret.mjs")) {
  main();
}
