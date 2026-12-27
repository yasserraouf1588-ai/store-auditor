import dns from 'node:dns/promises';
import net from 'node:net';

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    return l === '::1' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l.startsWith('::ffff:127.') || l.startsWith('::ffff:10.') || l.startsWith('::ffff:192.168.');
  }
  return true;
}

// Blocks internal addresses so the public tool can't be used to probe your own network (SSRF).
export async function assertPublicUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new Error('الرابط مش صحيح'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('الرابط لازم يبدأ بـ http أو https');
  if (process.env.ALLOW_PRIVATE === '1') return u; // local testing only
  const host = u.hostname;
  if (net.isIP(host)) { if (isPrivateIp(host)) throw new Error('الرابط ده مش مسموح'); return u; }
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) throw new Error('الرابط ده مش مسموح');
  let addrs;
  try { addrs = await dns.lookup(host, { all: true }); } catch { throw new Error('مقدرتش أوصل للدومين ده'); }
  if (!addrs.length || addrs.some(a => isPrivateIp(a.address))) throw new Error('الرابط ده مش مسموح');
  return u;
}

const hits = new Map();
export function rateLimit(ip, max = Number(process.env.RATE_LIMIT_PER_HOUR || 5)) {
  const now = Date.now(), win = 3600_000;
  const arr = (hits.get(ip) || []).filter(t => now - t < win);
  if (arr.length >= max) return false;
  arr.push(now); hits.set(ip, arr); return true;
}
