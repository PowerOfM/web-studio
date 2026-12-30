import type { SessionPayload } from "../shared/types";

/**
 * Pure Web Crypto (crypto.subtle) JWT utilities:
 * 1. HS256 stateless session cookies (zero dependencies)
 * 2. Google OIDC ID Token RS256 verification via Google's public JWKS
 * 3. GitHub App RS256 JWT signing from PKCS#8 or PKCS#1 PEM private keys
 */

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlEncodeString(str: string): string {
  return base64UrlEncodeBytes(new TextEncoder().encode(str));
}

export function base64UrlDecodeBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const padded = b64url
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(b64url.length / 4) * 4, "=");
  const binary = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function decodeJwtPart<T = any>(part: string): T {
  const bytes = base64UrlDecodeBytes(part);
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

// --- 1. Session HS256 JWT ---

async function getHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function signSessionJwt(
  payload: Omit<SessionPayload, "iat" | "exp">,
  secret: string,
  ttlSeconds = 60 * 60 * 24 * 7
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: SessionPayload = {
    ...payload,
    iat: now,
    exp: now + ttlSeconds,
  };
  const headerB64 = base64UrlEncodeString(
    JSON.stringify({ alg: "HS256", typ: "JWT" })
  );
  const payloadB64 = base64UrlEncodeString(JSON.stringify(fullPayload));
  const signingInput = `${headerB64}.${payloadB64}`;
  const key = await getHmacKey(secret);
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(signingInput)
  );
  return `${signingInput}.${base64UrlEncodeBytes(new Uint8Array(sig))}`;
}

export async function verifySessionJwt(
  token: string,
  secret: string
): Promise<SessionPayload | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const header = decodeJwtPart<{ alg: string }>(headerB64);
    if (header.alg !== "HS256") return null;

    const key = await getHmacKey(secret);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlDecodeBytes(sigB64),
      new TextEncoder().encode(`${headerB64}.${payloadB64}`)
    );
    if (!valid) return null;

    const payload = decodeJwtPart<SessionPayload>(payloadB64);
    const now = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp < now) return null;
    return payload;
  } catch {
    return null;
  }
}

// --- 2. Google OIDC ID Token RS256 Verifier ---

interface GoogleJwk extends JsonWebKey {
  kid: string;
}

let cachedGoogleJwks: { keys: GoogleJwk[]; fetchedAt: number } | null = null;

async function getGoogleJwks(): Promise<GoogleJwk[]> {
  const now = Date.now();
  if (cachedGoogleJwks && now - cachedGoogleJwks.fetchedAt < 3600_000) {
    return cachedGoogleJwks.keys;
  }
  const res = await fetch("https://www.googleapis.com/oauth2/v3/certs");
  if (!res.ok) {
    throw new Error(`Failed to fetch Google JWKS: ${res.status}`);
  }
  const data = (await res.json()) as { keys: GoogleJwk[] };
  cachedGoogleJwks = { keys: data.keys, fetchedAt: now };
  return data.keys;
}

export interface VerifiedGoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
  picture: string;
}

export async function verifyGoogleIdToken(
  idToken: string,
  expectedClientId: string
): Promise<VerifiedGoogleIdentity> {
  const parts = idToken.split(".");
  if (parts.length !== 3) {
    throw new Error("Malformed Google ID token");
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeJwtPart<{ alg: string; kid: string }>(headerB64);
  if (header.alg !== "RS256" || !header.kid) {
    throw new Error("Unsupported Google ID token algorithm");
  }

  let keys = await getGoogleJwks();
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    cachedGoogleJwks = null;
    keys = await getGoogleJwks();
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) {
    throw new Error("Matching Google JWK key ID not found");
  }

  const cryptoKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );

  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    base64UrlDecodeBytes(sigB64),
    new TextEncoder().encode(`${headerB64}.${payloadB64}`)
  );
  if (!valid) {
    throw new Error("Invalid Google ID token signature");
  }

  const payload = decodeJwtPart<{
    iss: string;
    aud: string;
    sub: string;
    email: string;
    email_verified: boolean;
    name?: string;
    picture?: string;
    exp: number;
  }>(payloadB64);

  if (
    payload.iss !== "https://accounts.google.com" &&
    payload.iss !== "accounts.google.com"
  ) {
    throw new Error("Invalid Google token issuer");
  }
  if (expectedClientId && payload.aud !== expectedClientId) {
    throw new Error("Google token audience mismatch");
  }
  const now = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp < now - 30) {
    throw new Error("Google ID token expired");
  }
  if (!payload.email || !payload.email_verified) {
    throw new Error("Google account email is not verified");
  }

  return {
    sub: payload.sub,
    email: payload.email.toLowerCase(),
    emailVerified: Boolean(payload.email_verified),
    name: payload.name || payload.email.split("@")[0],
    picture: payload.picture || "",
  };
}

// --- 3. GitHub App RS256 JWT Signer (Supports PKCS#8 and PKCS#1 RSA PEM) ---

function wrapPkcs1ToPkcs8(pkcs1Der: Uint8Array): Uint8Array {
  // ASN.1 AlgorithmIdentifier for rsaEncryption: 1.2.840.113549.1.1.1 + NULL
  const rsaOid = new Uint8Array([
    0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01,
    0x01, 0x05, 0x00,
  ]);

  function encodeLength(len: number): Uint8Array {
    if (len < 128) return new Uint8Array([len]);
    const bytes: number[] = [];
    let n = len;
    while (n > 0) {
      bytes.unshift(n & 0xff);
      n >>= 8;
    }
    return new Uint8Array([0x80 | bytes.length, ...bytes]);
  }

  function encodeTag(tag: number, content: Uint8Array): Uint8Array {
    const lenBytes = encodeLength(content.length);
    const res = new Uint8Array(1 + lenBytes.length + content.length);
    res[0] = tag;
    res.set(lenBytes, 1);
    res.set(content, 1 + lenBytes.length);
    return res;
  }

  const version = new Uint8Array([0x02, 0x01, 0x00]);
  const octetString = encodeTag(0x04, pkcs1Der);
  const seqBody = new Uint8Array(
    version.length + rsaOid.length + octetString.length
  );
  seqBody.set(version, 0);
  seqBody.set(rsaOid, version.length);
  seqBody.set(octetString, version.length + rsaOid.length);
  return encodeTag(0x30, seqBody);
}

function pemToPkcs8Der(pem: string): Uint8Array<ArrayBuffer> {
  const normalized = pem.replace(/\\n/g, "\n").trim();
  const isPkcs1 = normalized.includes("BEGIN RSA PRIVATE KEY");
  const b64 = normalized
    .replace(/-----BEGIN [A-Z ]+-----/g, "")
    .replace(/-----END [A-Z ]+-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(b64);
  const der = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    der[i] = binary.charCodeAt(i);
  }
  if (!isPkcs1) return der;
  const wrapped = wrapPkcs1ToPkcs8(der);
  const out = new Uint8Array(new ArrayBuffer(wrapped.length));
  out.set(wrapped);
  return out;
}

export async function signGitHubAppJwt(
  appId: string,
  privateKeyPem: string
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const headerB64 = base64UrlEncodeString(
    JSON.stringify({ alg: "RS256", typ: "JWT" })
  );
  const payloadB64 = base64UrlEncodeString(
    JSON.stringify({
      iat: now - 60,
      exp: now + 9 * 60,
      iss: appId,
    })
  );
  const pkcs8 = pemToPkcs8Der(privateKeyPem);
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pkcs8,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(signingInput)
  );
  return `${signingInput}.${base64UrlEncodeBytes(new Uint8Array(sig))}`;
}

// --- 4. AES-256-GCM Secret Encryption for Database-Stored API Keys ---

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`web-studio-aes-v1:${secret}`)
  );
  return crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

export async function encryptSecret(
  plaintext: string,
  secret: string
): Promise<string> {
  const key = await deriveAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plaintext)
  );
  return `enc:v1:${base64UrlEncodeBytes(iv)}.${base64UrlEncodeBytes(new Uint8Array(encrypted))}`;
}

export async function decryptSecret(
  encoded: string,
  secret: string
): Promise<string> {
  if (!encoded.startsWith("enc:v1:")) {
    throw new Error("Unsupported encrypted secret format");
  }
  const rest = encoded.slice("enc:v1:".length);
  const dot = rest.indexOf(".");
  if (dot === -1) throw new Error("Malformed encrypted secret");
  const iv = base64UrlDecodeBytes(rest.slice(0, dot));
  const ciphertext = base64UrlDecodeBytes(rest.slice(dot + 1));
  const key = await deriveAesKey(secret);
  const plainBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    key,
    ciphertext
  );
  return new TextDecoder().decode(plainBuf);
}

export function maskApiKey(rawKey: string): string {
  const k = rawKey.trim();
  if (!k) return "";
  if (k.length <= 6) return "••••";
  const prefix = k.length >= 12 ? k.slice(0, 3) : "";
  const suffix = k.slice(-4);
  return `${prefix}••••${suffix}`;
}
