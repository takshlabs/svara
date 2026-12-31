import { generateKeyPairSync, sign } from "node:crypto";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const kid = "test-key";
export const googleKeys = [{ ...publicKey.export({ format: "jwk" }), kid }];

export function googleToken(claims) {
  const input = encode({ alg: "RS256", kid }) + "." + encode(claims);
  return input + "." + sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url");
}
