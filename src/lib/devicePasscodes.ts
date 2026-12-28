/**
 * Standalone devices only. Use a versioned verifier so we can still read
 * custom codes saved by prior releases without shipping any shared defaults.
 */
const format = /^pbkdf2-v1\$([a-f0-9]{32})\$([a-f0-9]{64})$/;

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function verifier(code: string, salt: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', iterations: 600_000, salt: encoder.encode(salt) }, key, 256
  );
  return ['pbkdf2-v1', salt, hex(new Uint8Array(bits))].join('$');
}

export function legacyPasscode(stored: string): boolean {
  return !!stored && !format.test(stored);
}

export async function verifyPasscode(stored: string, entered: string): Promise<boolean> {
  const code = entered.trim();
  if (!code || !stored) return false;
  const encoded = format.exec(stored);
  return encoded ? await verifier(code, encoded[1]) === stored : code === stored.trim();
}

export function makePasscode(entry: string, confirmation: string): Promise<string> {
  const code = entry.trim();
  if (code.length < 6) throw new Error('Choose a passcode with at least 6 characters.');
  if (code !== confirmation.trim()) throw new Error('The two passcodes do not match.');
  if (!globalThis.crypto?.subtle) throw new Error('Open the planner over HTTPS to set a passcode.');
  return verifier(code, hex(crypto.getRandomValues(new Uint8Array(16))));
}
