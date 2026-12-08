/**
 * Magic-link tokens for the supplier upload portal. The raw token appears only in
 * the link; the database stores its SHA-256. 32 random bytes → 64 hex chars.
 */
export const TOKEN_BYTES = 32;
export const DEFAULT_LINK_DAYS = 14; // Vettly 1 default
export const DEFAULT_LINK_USES = 5;  // Vettly 1 default

const hex = (b: Uint8Array) => Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");

export function generateToken(): string {
  const b = new Uint8Array(TOKEN_BYTES);
  crypto.getRandomValues(b);
  return hex(b);
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const data = typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", data as Uint8Array<ArrayBuffer>)));
}

export const isWellFormedToken = (t: string | null | undefined): t is string => !!t && /^[0-9a-f]{64}$/.test(t);
