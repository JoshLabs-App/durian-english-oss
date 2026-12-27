// 查 App Store 审核状态和副标题：node app/scripts/ios/asc-status.mjs
// JWT 签名同 ensure-signing.mjs 的 token()。只读，不改任何东西。
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const APP = "6809924643";
const KEY_ID = "9HDA27WY8C";
const ISSUER = "a56f0624-e4a4-438d-be5d-92403dd9969b";
const KEY = fs.readFileSync(path.join(os.homedir(), ".appstoreconnect/private_keys/AuthKey_9HDA27WY8C.p8"), "utf8");
const b64 = (s) => Buffer.from(s).toString("base64url");
function token() {
  const now = Math.floor(Date.now() / 1000);
  const d = `${b64(JSON.stringify({ alg: "ES256", kid: KEY_ID, typ: "JWT" }))}.${b64(JSON.stringify({ iss: ISSUER, iat: now, exp: now + 1200, aud: "appstoreconnect-v1" }))}`;
  return `${d}.${crypto.sign("sha256", Buffer.from(d), { key: KEY, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}
async function api(p) {
  const r = await fetch(`https://api.appstoreconnect.apple.com${p}`, { headers: { Authorization: `Bearer ${token()}` } });
  if (r.status >= 400) throw new Error(`${p} ${r.status} ${(await r.text()).slice(0, 300)}`);
  return r.json();
}

const v = await api(`/v1/apps/${APP}/appStoreVersions?filter[platform]=IOS&limit=5`);
for (const x of v.data) console.log("版本", x.attributes.versionString, x.attributes.appStoreState ?? x.attributes.appVersionState);
const infos = await api(`/v1/apps/${APP}/appInfos`);
for (const x of infos.data) {
  const l = await api(`/v1/appInfos/${x.id}/appInfoLocalizations`);
  for (const y of l.data) console.log("appInfo", x.attributes.appStoreState ?? x.attributes.state, y.attributes.locale, "副标题:", y.attributes.subtitle);
}
