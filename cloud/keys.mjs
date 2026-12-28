import { generatePassKeys } from "./crypto.mjs";
const { privateKey, publicKey } = await generatePassKeys();
console.log("PASS_PRIVATE_KEY=" + privateKey);
console.log("SVARA_PASS_KEY=" + publicKey);
