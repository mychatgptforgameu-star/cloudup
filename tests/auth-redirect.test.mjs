import test from "node:test";
import assert from "node:assert/strict";
import {
  STATE_KEY,
  TOKEN_KEY,
  TRIED_KEY,
  buildAuthUrl,
  inAppBrowser,
  lineExternalUrl,
  newState,
  parseAuthHash,
  readToken,
  redirectUriFor,
  saveToken,
} from "../auth-redirect.js";

const CLIENT = "abc.apps.googleusercontent.com";
const REDIRECT = "https://mychatgptforgameu-star.github.io/cloudup/";
const SCOPE = "https://www.googleapis.com/auth/drive.file";

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    map,
  };
}

test("constants name the three storage keys", () => {
  assert.equal(TOKEN_KEY, "cloudup.token");
  assert.equal(STATE_KEY, "cloudup.oauthState");
  assert.equal(TRIED_KEY, "cloudup.autoTried");
});

test("buildAuthUrl starts at the Google endpoint with a query", () => {
  const url = buildAuthUrl({ clientId: CLIENT, redirectUri: REDIRECT, scope: SCOPE, state: "s1" });
  assert.ok(url.startsWith("https://accounts.google.com/o/oauth2/v2/auth?"));
  assert.equal(url.split("?")[0], "https://accounts.google.com/o/oauth2/v2/auth");
});

test("buildAuthUrl keeps the parameter order from the brief", () => {
  const url = buildAuthUrl({ clientId: CLIENT, redirectUri: REDIRECT, scope: SCOPE, state: "s1" });
  const keys = [...new URL(url).searchParams.keys()];
  assert.deepEqual(keys, ["client_id", "redirect_uri", "response_type", "scope", "include_granted_scopes", "state"]);
});

test("buildAuthUrl sets response_type=token and include_granted_scopes=true", () => {
  const params = new URL(buildAuthUrl({ clientId: CLIENT, redirectUri: REDIRECT, scope: SCOPE, state: "s1" })).searchParams;
  assert.equal(params.get("response_type"), "token");
  assert.equal(params.get("include_granted_scopes"), "true");
  assert.equal(params.get("client_id"), CLIENT);
  assert.equal(params.get("state"), "s1");
});

test("buildAuthUrl encodes the scope URL but round-trips it exactly", () => {
  const url = buildAuthUrl({ clientId: CLIENT, redirectUri: REDIRECT, scope: SCOPE, state: "s1" });
  assert.match(url, /scope=https%3A%2F%2Fwww\.googleapis\.com%2Fauth%2Fdrive\.file/);
  assert.equal(new URL(url).searchParams.get("scope"), SCOPE);
  assert.equal(new URL(url).searchParams.get("redirect_uri"), REDIRECT);
});

test("redirectUriFor strips a trailing index.html", () => {
  assert.equal(
    redirectUriFor({ origin: "https://example.com", pathname: "/cloudup/index.html" }),
    "https://example.com/cloudup/"
  );
});

test("redirectUriFor keeps a directory path unchanged", () => {
  assert.equal(redirectUriFor({ origin: "https://example.com", pathname: "/cloudup/" }), "https://example.com/cloudup/");
  assert.equal(redirectUriFor({ origin: "https://example.com", pathname: "/cloudup" }), "https://example.com/cloudup");
});

test("parseAuthHash returns null without token or error", () => {
  assert.equal(parseAuthHash("#token_type=Bearer&scope=drive.file"), null);
  assert.equal(parseAuthHash(""), null);
  assert.equal(parseAuthHash(null), null);
});

test("parseAuthHash reads a hash with a leading #", () => {
  const parsed = parseAuthHash("#access_token=tok1&state=st1&expires_in=120&token_type=Bearer&scope=x");
  assert.deepEqual(parsed, { accessToken: "tok1", expiresIn: 120, state: "st1", error: null });
});

test("parseAuthHash reads a hash without a leading #", () => {
  const parsed = parseAuthHash("access_token=tok1&state=st1");
  assert.equal(parsed.accessToken, "tok1");
  assert.equal(parsed.state, "st1");
});

test("parseAuthHash defaults expiresIn to 3600 when missing", () => {
  assert.equal(parseAuthHash("#access_token=tok1&state=st1").expiresIn, 3600);
  assert.equal(parseAuthHash("#access_token=tok1&expires_in=nope").expiresIn, 3600);
});

test("parseAuthHash reports an error hash", () => {
  const parsed = parseAuthHash("#error=access_denied&state=x");
  assert.equal(parsed.error, "access_denied");
  assert.equal(parsed.accessToken, null);
  assert.equal(parsed.expiresIn, 3600);
});

test("saveToken stores JSON with a token and an absolute expiry", () => {
  const storage = memoryStorage();
  saveToken(storage, "tok9", 100, 1000);
  assert.deepEqual(JSON.parse(storage.map.get(TOKEN_KEY)), { token: "tok9", exp: 101000 });
});

test("readToken returns a fresh token", () => {
  const storage = memoryStorage();
  saveToken(storage, "tok9", 3600, 1000);
  assert.equal(readToken(storage, 1000), "tok9");
  assert.equal(readToken(storage, 1000 + 3600 * 1000 - 60000 - 1), "tok9");
});

test("readToken is null at exactly 60 seconds left", () => {
  const storage = memoryStorage();
  saveToken(storage, "tok9", 3600, 0);
  assert.equal(readToken(storage, 3600 * 1000 - 60000), null);
});

test("readToken is null for an expired or missing token", () => {
  const storage = memoryStorage();
  saveToken(storage, "tok9", 10, 0);
  assert.equal(readToken(storage, 20000), null);
  assert.equal(readToken(memoryStorage(), 0), null);
});

test("readToken is null on bad JSON or a bad shape", () => {
  assert.equal(readToken(memoryStorage({ [TOKEN_KEY]: "{not json" }), 0), null);
  assert.equal(readToken(memoryStorage({ [TOKEN_KEY]: JSON.stringify({ token: 1, exp: 9e15 }) }), 0), null);
  assert.equal(readToken(memoryStorage({ [TOKEN_KEY]: JSON.stringify({ exp: 9e15 }) }), 0), null);
  assert.equal(readToken(memoryStorage({ [TOKEN_KEY]: JSON.stringify(null) }), 0), null);
});

test("readToken never throws when storage access throws", () => {
  const storage = {
    getItem() {
      throw new Error("blocked");
    },
  };
  assert.equal(readToken(storage, 0), null);
});

test("newState is 32 hex characters and random", () => {
  const a = newState();
  const b = newState();
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.match(b, /^[0-9a-f]{32}$/);
  assert.notEqual(a, b);
});

const LINE_ANDROID =
  "Mozilla/5.0 (Linux; Android 13; SM-A536B Build/TP1A.220624.014; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/116.0.0.0 Mobile Safari/537.36 Line/14.2.1/IAB";
const LINE_IOS =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Line/14.2.0";
const FACEBOOK_IOS =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBDV/iPhone14,5;FBMD/iPhone;FBSN/iOS;FBSV/17.0;FBSS/3;FBID/phone;FBLC/en_US;FBOP/5]";
const MESSENGER_IOS =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FB_IAB/MESSENGER;FBAV/430.0.0.27.116;FBBV/565150951;]";
const INSTAGRAM_IOS =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 306.0.0.32.108 (iPhone14,5; iOS 17_0; en_US; en; scale=3.00; 1170x2532; 528316146)";
const TIKTOK_ANDROID =
  "Mozilla/5.0 (Linux; Android 13; SM-A536B Build/TP1A.220624.014; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/116.0.0.0 Mobile Safari/537.36 musical_ly_2023.09.1_J";
const CHROME_ANDROID =
  "Mozilla/5.0 (Linux; Android 13; SM-A536B Build/TP1A.220624.014) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Mobile Safari/537.36";
const SAFARI_IOS =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

test("inAppBrowser names LINE on Android", () => {
  assert.equal(inAppBrowser(LINE_ANDROID), "line");
});

test("inAppBrowser names LINE on iOS", () => {
  assert.equal(inAppBrowser(LINE_IOS), "line");
});

test("inAppBrowser names the Facebook app", () => {
  assert.equal(inAppBrowser(FACEBOOK_IOS), "facebook");
});

test("inAppBrowser names Messenger", () => {
  assert.equal(inAppBrowser(MESSENGER_IOS), "facebook");
});

test("inAppBrowser names Instagram", () => {
  assert.equal(inAppBrowser(INSTAGRAM_IOS), "instagram");
});

test("inAppBrowser names TikTok", () => {
  assert.equal(inAppBrowser(TIKTOK_ANDROID), "tiktok");
});

test("inAppBrowser is null in Chrome on Android", () => {
  assert.equal(inAppBrowser(CHROME_ANDROID), null);
});

test("inAppBrowser is null in Safari on iOS", () => {
  assert.equal(inAppBrowser(SAFARI_IOS), null);
});

test("inAppBrowser is null without a user agent", () => {
  assert.equal(inAppBrowser(""), null);
  assert.equal(inAppBrowser(null), null);
});

test("lineExternalUrl adds the parameter to a bare URL", () => {
  assert.equal(lineExternalUrl("https://x.github.io/cloudup/"), "https://x.github.io/cloudup/?openExternalBrowser=1");
});

test("lineExternalUrl keeps existing query parameters", () => {
  assert.equal(
    lineExternalUrl("https://x.github.io/cloudup/?mock=1&a=b"),
    "https://x.github.io/cloudup/?mock=1&a=b&openExternalBrowser=1"
  );
});

test("lineExternalUrl drops the hash", () => {
  assert.equal(
    lineExternalUrl("https://x.github.io/cloudup/#access_token=tok1&state=s1"),
    "https://x.github.io/cloudup/?openExternalBrowser=1"
  );
});

test("lineExternalUrl is null when the parameter is already there", () => {
  assert.equal(lineExternalUrl("https://x.github.io/cloudup/?openExternalBrowser=1"), null);
  assert.equal(lineExternalUrl("https://x.github.io/cloudup/?openExternalBrowser=0"), null);
});
