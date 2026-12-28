// Password hashing with Argon2id (hash-wasm runs in Workers and in Node). Passwords are never logged.

import { argon2Verify, argon2id } from "hash-wasm";

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

const PARAMS = { memorySize: 19456, iterations: 2, parallelism: 1 };
const HASH_LENGTH = 32;
const SALT_LENGTH = 16;
const CURRENT = `$argon2id$v=19$m=${PARAMS.memorySize},t=${PARAMS.iterations},p=${PARAMS.parallelism}$`;

// A hash of a random password nobody knows, with the current parameters. Checking an unknown email
// against it costs the same time as checking a real account.
export const DUMMY_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$6Jc63GvNS6zZfDq3NJSRwQ$oWt8tOQKC4NlYSl/+69E++/xVUCe9Fb2CQzHZUHvQcw";

function characters(text) {
  return Array.from(text).length;
}

// The error copy for a new password, or null when it can be used.
export function checkPassword(password, email) {
  if (typeof password !== "string" || characters(password) < PASSWORD_MIN)
    return `Use at least ${PASSWORD_MIN} characters.`;
  if (characters(password) > PASSWORD_MAX)
    return `Use at most ${PASSWORD_MAX} characters.`;
  if (
    typeof email === "string" &&
    password.trim().toLowerCase() === email.trim().toLowerCase()
  )
    return "Your password cannot be your email address.";
  return null;
}

export async function hashPassword(password) {
  return argon2id({
    password,
    salt: crypto.getRandomValues(new Uint8Array(SALT_LENGTH)),
    ...PARAMS,
    hashLength: HASH_LENGTH,
    outputType: "encoded",
  });
}

// `rehash` is true when the stored hash uses older parameters and should be replaced after a good sign-in.
export async function verifyPassword(hash, password) {
  if (typeof hash !== "string" || typeof password !== "string")
    return { ok: false, rehash: false };
  let ok = false;
  try {
    ok = await argon2Verify({ password, hash });
  } catch {
    ok = false;
  }
  return { ok, rehash: ok && !current(hash) };
}

function current(hash) {
  // A 32-byte hash is 43 characters of unpadded base64.
  return hash.startsWith(CURRENT) && hash.split("$")[5]?.length === 43;
}
