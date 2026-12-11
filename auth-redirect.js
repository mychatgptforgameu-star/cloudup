// auth-redirect.js — OAuth implicit-redirect helpers.
// Pure module: the DOM and storage never touch these functions directly.
// The token lives in sessionStorage only, so a fresh tab starts with a redirect.

export const TOKEN_KEY = "cloudup.token";
export const STATE_KEY = "cloudup.oauthState";
export const TRIED_KEY = "cloudup.autoTried";

const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const DEFAULT_EXPIRES_IN = 3600;
const EXPIRY_MARGIN_MS = 60000;

export function buildAuthUrl({ clientId, redirectUri, scope, state }) {
  const params = new URLSearchParams();
  params.set("client_id", clientId);
  params.set("redirect_uri", redirectUri);
  params.set("response_type", "token");
  params.set("scope", scope);
  params.set("include_granted_scopes", "true");
  params.set("state", state);
  return `${AUTH_ENDPOINT}?${params.toString()}`;
}

export function redirectUriFor(loc) {
  return `${loc.origin}${loc.pathname.replace(/index\.html$/, "")}`;
}

export function parseAuthHash(hash) {
  const raw = String(hash || "").replace(/^#/, "");
  if (!raw) return null;
  const params = new URLSearchParams(raw);
  const accessToken = params.get("access_token");
  const error = params.get("error");
  if (!accessToken && !error) return null;
  const seconds = Number.parseInt(params.get("expires_in") || "", 10);
  return {
    accessToken: accessToken || null,
    expiresIn: Number.isFinite(seconds) ? seconds : DEFAULT_EXPIRES_IN,
    state: params.get("state") || null,
    error: error || null,
  };
}

export function saveToken(storage, token, expiresInSec, nowMs) {
  storage.setItem(TOKEN_KEY, JSON.stringify({ token, exp: nowMs + expiresInSec * 1000 }));
}

export function readToken(storage, nowMs) {
  try {
    const raw = storage.getItem(TOKEN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.token !== "string" || typeof parsed.exp !== "number") return null;
    return parsed.exp - EXPIRY_MARGIN_MS > nowMs ? parsed.token : null;
  } catch {
    return null;
  }
}

export function newState() {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
