// Write directly to a secret store or private file. Keep this key across deployments.
import {createECDH} from "node:crypto";
const subject = process.argv[2];
if (!subject || !/^mailto:[^\s@]+@[^\s@]+$/.test(subject)) throw Error("Supply mailto: followed by the operator contact email");
const key = createECDH("prime256v1");
const publicKey = key.generateKeys().toString("base64url");
const privateKey = key.getPrivateKey().toString("hex").padStart(64, "0");
process.stdout.write(JSON.stringify({subject, publicKey, privateKey: Buffer.from(privateKey, "hex").toString("base64url")}));
