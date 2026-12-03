// Validate before uploading so a missing or mismatched key cannot replace the live secret.
import {createECDH} from "node:crypto";
import {writeFileSync} from "node:fs";
const value = JSON.parse(process.env.VAPID || "{}");
if (!value.privateKey || !value.publicKey || !/^mailto:[^\s@]+@[^\s@]+$/.test(value.subject))
  throw Error("Configure the VAPID production secret using generate-vapid.mjs");
const key = createECDH("prime256v1");
key.setPrivateKey(Buffer.from(value.privateKey, "base64url"));
if (key.getPublicKey().toString("base64url") !== value.publicKey) throw Error("VAPID public/private key mismatch");
writeFileSync(process.argv[2], JSON.stringify({VAPID: JSON.stringify(value)}), {mode: 0o600});
