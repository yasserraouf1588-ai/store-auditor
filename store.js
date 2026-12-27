import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export const DATA = path.resolve(process.env.DATA_DIR || './data');
export const newId = () => crypto.randomBytes(6).toString('hex');
const file = id => path.join(DATA, 'audits', `${id}.json`);
const okId = id => /^[a-f0-9]{12}$/.test(id);

export async function init() { await fs.mkdir(path.join(DATA, 'audits'), { recursive: true }); await fs.mkdir(path.join(DATA, 'shots'), { recursive: true }); }
export async function save(job) { await fs.writeFile(file(job.id), JSON.stringify(job)); }
export async function load(id) { if (!okId(id)) return null; try { return JSON.parse(await fs.readFile(file(id), 'utf8')); } catch { return null; } }
export async function listAll() {
  const names = await fs.readdir(path.join(DATA, 'audits'));
  const out = [];
  for (const n of names) { try { const j = JSON.parse(await fs.readFile(path.join(DATA, 'audits', n), 'utf8')); out.push({ id: j.id, url: j.url, status: j.status, platform: j.platform, score: j.result?.overall ?? null, createdAt: j.createdAt }); } catch {} }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}
