import { getRandomBytesAsync } from "expo-crypto";
import forge from "node-forge/dist/forge.min.js";

export function base64url(bytes: string) {
  return forge.util
    .encode64(bytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

/** Pure JS RSA; entropy is always supplied by Expo's asynchronous native CSPRNG. */
export async function signAssertion(
  privatePem: string,
  kid: string,
  claims: Record<string, unknown>,
): Promise<string> {
  const input = [{ alg: "PS256", typ: "JWT", kid }, claims]
    .map((item) => base64url(forge.util.encodeUtf8(JSON.stringify(item))))
    .join(".");
  // Expo caps each request at 1,024 bytes. Keep enough entropy for PSS and
  // RSA blinding while respecting that limit on the native runtime.
  const entropy = new Uint8Array(2048);
  try {
    for (let start = 0; start < entropy.length; start += 1024) {
      const chunk = await getRandomBytesAsync(1024);
      entropy.set(chunk, start);
      chunk.fill(0);
    }
  } catch (error) {
    entropy.fill(0);
    throw error;
  }
  let offset = 0;
  const secureBytes = (count: number) => {
    if (offset + count > entropy.length)
      throw new Error("Signing entropy exhausted.");
    const bytes = String.fromCharCode(...entropy.slice(offset, offset + count));
    offset += count;
    return bytes;
  };
  const original = forge.random.getBytesSync;
  const originalGetBytes = forge.random.getBytes;
  forge.random.getBytesSync = secureBytes;
  forge.random.getBytes = (
    count: number,
    callback?: (error: Error | null, bytes: string) => void,
  ) => {
    const bytes = secureBytes(count);
    if (callback) callback(null, bytes);
    return bytes;
  };
  try {
    const key = forge.pki.privateKeyFromPem(privatePem);
    const hash = forge.md.sha256.create();
    hash.update(input, "utf8");
    const pss = forge.pss.create({
      md: forge.md.sha256.create(),
      mgf: forge.mgf.mgf1.create(forge.md.sha256.create()),
      saltLength: 32,
      prng: { getBytesSync: secureBytes },
    });
    return `${input}.${base64url(key.sign(hash, pss))}`;
  } finally {
    forge.random.getBytesSync = original;
    forge.random.getBytes = originalGetBytes;
    entropy.fill(0);
  }
}
