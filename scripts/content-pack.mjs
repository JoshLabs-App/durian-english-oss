#!/usr/bin/env node
/**
 * 课程同步产物包（JOSHUA 2026-12-13 定：课程数据放 R2，云端构建时下载，不进 git）。
 *
 * 包含三处 sync-content 产物（都不进 git）：
 *   web/public/data/**、web/public/assets/**、web/src/content/audioTiming.ts
 *
 * 用法（在 web/ 下用 npm 调）：
 *   npm run content:publish   本机：打包、上传 R2（joshlabs-releases/durian-english/content/），
 *                             更新 latest.json 指针，并改写 web/content-pack.json（要提交进 git）
 *   npm run content:fetch     按 web/content-pack.json 下载、校验哈希并解包；云端构建第一步
 *   npm run content:status    只比对本机产物与 web/content-pack.json 是否一致
 *
 * 包格式：gzip( 一行 JSON 文件表 + 换行 + 各文件原始字节依次拼接 )，不依赖 tar，Mac / Linux 一致。
 * 校验两层：整包 sha256（content-pack.json 的 sha256）+ 内容摘要 digest（按路径排序的「路径 + 文件 sha256」再取 sha256）。
 * 令牌：上传读 CLOUDFLARE_API_TOKEN 或 ~/Desktop/APP/00/cloudflare/token，只在本机用；下载走公开直链，不要令牌。
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(REPO, 'web');
const POINTER = join(WEB, 'content-pack.json');
const ROOTS = ['public/data', 'public/assets'];
const SINGLE_FILES = ['src/content/audioTiming.ts'];
const ACCOUNT_ID = 'YOUR_CLOUDFLARE_ACCOUNT_ID';
const BUCKET = 'joshlabs-releases';
const PREFIX = 'durian-english/content';
const PUBLIC_BASE = (process.env.R2_RELEASES_BASE_URL || 'https://dl.askbible.me').replace(/\/+$/, '');
const IN_CI = Boolean(process.env.CI || process.env.WORKERS_CI);

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const posix = (p) => p.split(sep).join('/');

function walk(dir) {
  const out = [];
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === '.DS_Store') continue;
    const abs = join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(abs));
    else if (ent.isFile()) out.push(abs);
  }
  return out;
}

/** 读本机三处产物，返回按路径排序的 [{ path, buf, sha256 }]。缺任何一处返回 null。 */
function collectLocal() {
  const files = [];
  for (const r of ROOTS) {
    const abs = join(WEB, r);
    if (!existsSync(abs)) return null;
    for (const f of walk(abs)) files.push(posix(relative(WEB, f)));
  }
  for (const f of SINGLE_FILES) {
    if (!existsSync(join(WEB, f))) return null;
    files.push(f);
  }
  files.sort();
  return files.map((p) => {
    const buf = readFileSync(join(WEB, p));
    return { path: p, buf, sha256: sha256(buf) };
  });
}

const digestOf = (entries) => sha256(entries.map((e) => `${e.path}\0${e.sha256}\n`).join(''));

function readPointer() {
  if (!existsSync(POINTER)) throw new Error(`缺少 ${posix(relative(REPO, POINTER))}：先在本机跑 npm run content:publish`);
  return JSON.parse(readFileSync(POINTER, 'utf8'));
}

function encodePack(entries) {
  const index = entries.map(({ path, buf, sha256: h }) => ({ path, size: buf.length, sha256: h }));
  const head = Buffer.from(JSON.stringify(index) + '\n', 'utf8');
  return gzipSync(Buffer.concat([head, ...entries.map((e) => e.buf)]), { level: 9 });
}

function decodePack(gz) {
  const raw = gunzipSync(gz);
  const nl = raw.indexOf(0x0a);
  const index = JSON.parse(raw.subarray(0, nl).toString('utf8'));
  let off = nl + 1;
  return index.map(({ path, size, sha256: h }) => {
    if (path.startsWith('/') || path.split('/').includes('..')) throw new Error(`包内路径非法：${path}`);
    if (!ROOTS.some((r) => path.startsWith(r + '/')) && !SINGLE_FILES.includes(path)) throw new Error(`包内路径不在白名单：${path}`);
    const buf = raw.subarray(off, off + size);
    off += size;
    if (sha256(buf) !== h) throw new Error(`包内文件哈希不符：${path}`);
    return { path, buf, sha256: h };
  });
}

async function fetchBuf(url) {
  let lastErr;
  for (let i = 1; i <= 3; i++) {
    try {
      const res = await fetch(url, { headers: { 'Cache-Control': 'no-cache' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      lastErr = e;
      if (i < 3) await new Promise((r) => setTimeout(r, 1500 * i));
    }
  }
  throw new Error(`下载失败 ${url}：${lastErr?.message}`);
}

function resolveToken() {
  if (process.env.CLOUDFLARE_API_TOKEN?.trim()) return process.env.CLOUDFLARE_API_TOKEN.trim();
  for (const p of [join(homedir(), 'Desktop', 'APP', '00', 'cloudflare', 'token'), join(homedir(), '.config', 'cloudflare', 'token')]) {
    if (existsSync(p)) {
      const v = readFileSync(p, 'utf8').trim();
      if (v) return v;
    }
  }
  throw new Error('缺少 Cloudflare 令牌：设置 CLOUDFLARE_API_TOKEN 或放在 ~/Desktop/APP/00/cloudflare/token');
}

async function putObject(token, key, body, headers) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/r2/buckets/${BUCKET}/objects/${key.split('/').map(encodeURIComponent).join('/')}`;
  const res = await fetch(url, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, ...headers }, body });
  if (!res.ok) throw new Error(`上传 ${key} 失败：HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
}

async function publish() {
  const entries = collectLocal();
  if (!entries) throw new Error('本机缺课程产物：先在 web/ 跑 npm run sync');
  const digest = digestOf(entries);
  const pack = encodePack(entries);
  const packSha = sha256(pack);
  const file = `durian-content-${digest.slice(0, 16)}.pack.gz`;
  const key = `${PREFIX}/${file}`;
  const url = `${PUBLIC_BASE}/${key}`;
  const pointer = {
    schemaVersion: 1,
    digest,
    sha256: packSha,
    size: pack.length,
    files: entries.length,
    url,
    updatedAt: new Date().toISOString(),
  };
  const token = resolveToken();
  const exists = await fetch(url, { method: 'HEAD' }).then((r) => r.ok).catch(() => false);
  if (exists) {
    // 同一内容摘要已上传过：沿用线上那份的整包哈希，不重复上传
    const live = await fetchBuf(url);
    decodePack(live);
    pointer.sha256 = sha256(live);
    pointer.size = live.length;
    console.log(`[content-pack] R2 已有同内容包，跳过上传：${key}`);
  } else {
    await putObject(token, key, pack, { 'Content-Type': 'application/gzip', 'Cache-Control': 'public, max-age=31536000, immutable' });
    console.log(`[content-pack] 已上传 ${key}（${(pack.length / 1024 / 1024).toFixed(2)} MB，${entries.length} 个文件）`);
  }
  await putObject(token, `${PREFIX}/latest.json`, Buffer.from(JSON.stringify(pointer, null, 2) + '\n'), {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
  });
  // 公网回读核验
  const back = await fetchBuf(url);
  if (sha256(back) !== pointer.sha256) throw new Error('公网回读整包哈希不符');
  if (digestOf(decodePack(back)) !== digest) throw new Error('公网回读内容摘要不符');
  writeFileSync(POINTER, JSON.stringify(pointer, null, 2) + '\n');
  console.log(`[content-pack] 已更新 web/content-pack.json（digest ${digest.slice(0, 16)}），记得把它提交进 git 再推 cloud-release`);
}

async function fetchPack({ force }) {
  const pointer = readPointer();
  const local = collectLocal();
  if (local && digestOf(local) === pointer.digest) {
    console.log(`[content-pack] 本机产物已是 ${pointer.digest.slice(0, 16)}，不用下载`);
    return;
  }
  if (local && !IN_CI && !force) {
    throw new Error('本机课程产物与 web/content-pack.json 不一致。若本机是新同步的课，先 npm run content:publish；确要用 R2 版本覆盖本机，加 --force');
  }
  const gz = await fetchBuf(pointer.url);
  if (sha256(gz) !== pointer.sha256) throw new Error(`整包哈希不符：期望 ${pointer.sha256}，实际 ${sha256(gz)}`);
  const entries = decodePack(gz);
  if (digestOf(entries) !== pointer.digest) throw new Error('内容摘要不符');
  for (const r of ROOTS) rmSync(join(WEB, r), { recursive: true, force: true });
  for (const { path, buf } of entries) {
    const abs = join(WEB, path);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, buf);
  }
  console.log(`[content-pack] 已解包 ${entries.length} 个文件（digest ${pointer.digest.slice(0, 16)}）`);
}

function status() {
  const pointer = readPointer();
  const local = collectLocal();
  const d = local ? digestOf(local) : null;
  console.log(JSON.stringify({ pointer: pointer.digest, local: d, same: d === pointer.digest }));
  if (d !== pointer.digest) process.exitCode = 1;
}

const cmd = process.argv[2];
try {
  if (cmd === 'publish') await publish();
  else if (cmd === 'fetch') await fetchPack({ force: process.argv.includes('--force') });
  else if (cmd === 'status') status();
  else throw new Error('用法：content-pack.mjs publish | fetch [--force] | status');
} catch (e) {
  console.error(`[content-pack] ${e.message}`);
  process.exit(1);
}
