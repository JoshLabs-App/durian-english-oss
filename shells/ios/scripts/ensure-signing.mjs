#!/usr/bin/env node
/**
 * 确保本机能用 App Store 证书签名榴莲英语（不经 EAS）。
 *
 * xcodebuild 的自动签名（cloud signing）需要 ASC API Key 有 Admin 权限，
 * 我们这把 key 没有，所以改成手动签名：用 API 找出/创建 Distribution 证书和
 * App Store Provisioning Profile，装到本机，再把名字写进 manifest 给打包脚本用。
 *
 * 关键：只认本机钥匙串里已有私钥的那张证书。Apple 上可能还挂着别处（比如 EAS 服务器）
 * 生成的证书，私钥不在本机，选中了就签不动。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import https from "node:https";

const ROOT = path.resolve(import.meta.dirname, "../..");
const SIGNING_DIR = path.join(ROOT, "ios", ".local-signing");
const BUNDLE_ID = process.env.IOS_BUNDLE_ID?.trim() || "com.durianenglish.app";
const TEAM_ID = process.env.IOS_TEAM_ID?.trim() || "AJ2998VZH6";
const APP_LABEL = process.env.IOS_APP_LABEL?.trim() || "DurianEnglish";

const KEY_ID = process.env.EXPO_ASC_KEY_ID?.trim() || process.env.ASC_API_KEY_ID?.trim() || "9HDA27WY8C";
const ISSUER_ID =
  process.env.EXPO_ASC_ISSUER_ID?.trim() ||
  process.env.ASC_API_KEY_ISSUER_ID?.trim() ||
  "a56f0624-e4a4-438d-be5d-92403dd9969b";
const KEY_PATH =
  process.env.ASC_API_KEY_PATH?.trim() ||
  process.env.EXPO_ASC_API_KEY_PATH?.trim() ||
  path.join(os.homedir(), ".appstoreconnect/private_keys/AuthKey_9HDA27WY8C.p8");

const b64url = (s) => Buffer.from(s).toString("base64url");

function token() {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "ES256", kid: KEY_ID, typ: "JWT" }));
  const body = b64url(JSON.stringify({ iss: ISSUER_ID, iat: now, exp: now + 1200, aud: "appstoreconnect-v1" }));
  const data = `${head}.${body}`;
  const sig = crypto.sign("sha256", Buffer.from(data), {
    key: fs.readFileSync(KEY_PATH, "utf8"),
    dsaEncoding: "ieee-p1363",
  });
  return `${data}.${sig.toString("base64url")}`;
}

function api(method, apiPath, body) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      new URL(`https://api.appstoreconnect.apple.com${apiPath}`),
      { method, headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" } },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => {
          let parsed = null;
          try { parsed = raw ? JSON.parse(raw) : null; } catch { parsed = raw; }
          resolve({ status: res.statusCode ?? 0, body: parsed });
        });
      },
    );
    req.on("error", reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

/** 本机钥匙串里有私钥的签名身份，指纹就是证书的 SHA-1 */
function localIdentityHashes() {
  const out = execFileSync("security", ["find-identity", "-v", "-p", "codesigning"], { encoding: "utf8" });
  return new Set([...out.matchAll(/^\s*\d+\)\s+([0-9A-F]{40})\s+"(.+)"$/gm)]
    .filter((m) => m[2].startsWith("Apple Distribution") || m[2].startsWith("iPhone Distribution"))
    .map((m) => m[1]));
}

const sha1 = (buf) => crypto.createHash("sha1").update(buf).digest("hex").toUpperCase();

function generateCsr() {
  const keyPath = path.join(SIGNING_DIR, "distribution.key");
  const csrPath = path.join(SIGNING_DIR, "distribution.csr");
  if (!fs.existsSync(keyPath)) {
    execFileSync("openssl", ["genrsa", "-out", keyPath, "2048"]);
    fs.chmodSync(keyPath, 0o600);
  }
  if (!fs.existsSync(csrPath)) {
    execFileSync("openssl", ["req", "-new", "-key", keyPath, "-out", csrPath,
      "-subj", "/emailAddress=support@example.com/CN=iOS Distribution/C=CA"]);
  }
  return { keyPath, csrContent: fs.readFileSync(csrPath, "utf8") };
}

function importIntoKeychain(certBase64, keyPath) {
  const certPath = path.join(SIGNING_DIR, "distribution.cer");
  fs.writeFileSync(certPath, Buffer.from(certBase64, "base64"));
  for (const file of [certPath, keyPath]) {
    try {
      execFileSync("security", ["import", file, "-k",
        `${os.homedir()}/Library/Keychains/login.keychain-db`, "-T", "/usr/bin/codesign"], { stdio: "pipe" });
    } catch (err) {
      const msg = String(err?.stderr ?? err?.message ?? err);
      if (!msg.includes("already exists")) throw err;
    }
  }
}

function installProfile(base64, name) {
  const buf = Buffer.from(base64, "base64");
  const localPath = path.join(SIGNING_DIR, `${name.replace(/[^\w.-]+/g, "_")}.mobileprovision`);
  fs.writeFileSync(localPath, buf);
  const dir = path.join(os.homedir(), "Library/MobileDevice/Provisioning Profiles");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${crypto.createHash("md5").update(buf).digest("hex")}.mobileprovision`), buf);
  return localPath;
}

async function main() {
  if (!fs.existsSync(KEY_PATH)) throw new Error(`找不到 ASC API Key：${KEY_PATH}`);
  fs.mkdirSync(SIGNING_DIR, { recursive: true });

  const local = localIdentityHashes();
  const certRes = await api("GET", "/v1/certificates?filter[certificateType]=DISTRIBUTION&limit=200");
  if (certRes.status >= 400) throw new Error(`读取证书失败 (${certRes.status})：${JSON.stringify(certRes.body)}`);

  let cert = (certRes.body?.data ?? []).find((c) => {
    const content = c.attributes?.certificateContent;
    return content && local.has(sha1(Buffer.from(content, "base64")));
  });

  const { keyPath, csrContent } = generateCsr();
  if (cert) {
    console.log(`→ 复用本机已有的 Distribution 证书（${cert.attributes?.serialNumber ?? cert.id}）`);
  } else {
    console.log("→ 本机没有可用私钥的 Distribution 证书，新建一张…");
    const created = await api("POST", "/v1/certificates", {
      data: { type: "certificates", attributes: { certificateType: "DISTRIBUTION", csrContent } },
    });
    if (created.status >= 400) throw new Error(`创建证书失败 (${created.status})：${JSON.stringify(created.body)}`);
    cert = created.body.data;
    importIntoKeychain(cert.attributes.certificateContent, keyPath);
  }

  const bundleRes = await api("GET", `/v1/bundleIds?filter[identifier]=${encodeURIComponent(BUNDLE_ID)}&limit=200`);
  const bundle = (bundleRes.body?.data ?? []).find((b) => b.attributes?.identifier === BUNDLE_ID);
  if (!bundle) throw new Error(`Apple 上找不到 Bundle ID：${BUNDLE_ID}`);

  const listed = await api("GET", "/v1/profiles?filter[profileType]=IOS_APP_STORE&limit=200&include=certificates");
  let profile = (listed.body?.data ?? [])
    .filter((p) => p.relationships?.bundleId?.data?.id === bundle.id
      && (p.relationships?.certificates?.data ?? []).some((c) => c.id === cert.id)
      && p.attributes?.profileState === "ACTIVE")
    .sort((a, b) => String(b.attributes?.createdDate).localeCompare(String(a.attributes?.createdDate)))[0];

  if (profile) {
    console.log(`→ 复用 App Store Profile：${profile.attributes?.name}`);
  } else {
    const name = `${APP_LABEL} AppStore ${new Date().toISOString().replace(/[:.]/g, "-")}`;
    console.log(`→ 创建 App Store Profile：${name}`);
    const created = await api("POST", "/v1/profiles", {
      data: {
        type: "profiles",
        attributes: { name, profileType: "IOS_APP_STORE" },
        relationships: {
          bundleId: { data: { type: "bundleIds", id: bundle.id } },
          certificates: { data: [{ type: "certificates", id: cert.id }] },
        },
      },
    });
    if (created.status >= 400) throw new Error(`创建描述文件失败 (${created.status})：${JSON.stringify(created.body)}`);
    profile = created.body.data;
  }

  const content = profile.attributes?.profileContent;
  if (!content) throw new Error("Apple 没有返回描述文件内容");
  const profilePath = installProfile(content, profile.attributes?.name ?? `${APP_LABEL}AppStore`);

  const manifest = {
    teamId: TEAM_ID,
    bundleId: BUNDLE_ID,
    certificateId: cert.id,
    certificateSerial: cert.attributes?.serialNumber ?? null,
    profileName: profile.attributes?.name,
    profileUuid: profile.attributes?.uuid,
    profilePath,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(SIGNING_DIR, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify(manifest, null, 2));
}

main().catch((err) => {
  console.error(err?.message ?? err);
  process.exit(1);
});
