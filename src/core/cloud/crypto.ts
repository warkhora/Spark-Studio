/* API keys leave the computer only encrypted, with a key made from a passphrase that
   is never sent anywhere (PBKDF2-SHA256 → AES-256-GCM). */

const ITERATIONS = 600_000;

const b64 = (b: ArrayBuffer | Uint8Array) => btoa(Array.from(b instanceof Uint8Array ? b : new Uint8Array(b), (x) => String.fromCharCode(x)).join(""));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export interface KeyState {
  salt: string;
  /** the derived AES key */
  raw: string;
}
export interface Sealed {
  salt: string;
  iv: string;
  box: string;
}

export async function deriveKey(passphrase: string, salt = b64(crypto.getRandomValues(new Uint8Array(16)))): Promise<KeyState> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase.normalize("NFKC")), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: unb64(salt), iterations: ITERATIONS }, material, 256);
  return { salt, raw: b64(bits) };
}

const aes = (k: KeyState) => crypto.subtle.importKey("raw", unb64(k.raw), "AES-GCM", false, ["encrypt", "decrypt"]);
/** tied to the account: a box copied into another account doesn't open */
const params = (iv: Uint8Array<ArrayBuffer>, uid: string) => ({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(`spark-keys:${uid}`) });

export async function seal(k: KeyState, uid: string, value: unknown): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const box = await crypto.subtle.encrypt(params(iv, uid), await aes(k), new TextEncoder().encode(JSON.stringify(value)));
  return { salt: k.salt, iv: b64(iv), box: b64(box) };
}

/** throws when the passphrase is wrong or the box was changed */
export async function unseal(k: KeyState, uid: string, s: Sealed): Promise<unknown> {
  if (s.salt !== k.salt) throw new Error("locked with another passphrase");
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(params(unb64(s.iv), uid), await aes(k), unb64(s.box))));
}
