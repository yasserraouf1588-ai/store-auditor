import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as store from './store.js';
import { assertPublicUrl, rateLimit } from './security.js';
import { collect } from './collect.js';
import { analyze } from './ai.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '10kb' }));
await store.init();

const STEPS = { queued: ['في الدور', 5], 'opening-home': ['بفتح المتجر', 15], product: ['بفحص صفحة المنتج', 35], cart: ['بجرب الإضافة للسلة والسلة', 55], checkout: ['بفحص صفحة الدفع والشحن', 75], writing: ['بكتب التقرير', 90], done: ['خلص', 100] };
let running = 0; const queue = [];
const MAX = Number(process.env.MAX_CONCURRENT || 2);

async function runJob(id) {
  const job = await store.load(id);
  const shotDir = path.join(store.DATA, 'shots', id);
  const setStep = async step => { job.step = step; job.progress = STEPS[step]?.[1] ?? job.progress; await store.save(job); };
  try {
    job.status = 'running'; await setStep('opening-home');
    const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('الفحص خد وقت أطول من المسموح (3 دقايق)')), 180_000));
    const collected = await Promise.race([collect({ url: job.url, shotDir, onStep: s => { setStep(s).catch(() => {}); } }), timeout]);
    if (collected.fatal && !collected.steps.home?.reached) throw new Error('المتجر ما فتحش أو بيمنع الفحص الآلي. جرّب رابط تاني.');
    job.platform = collected.platform; job.shots = collected.shots;
    job.reached = Object.fromEntries(Object.entries(collected.steps).map(([k, v]) => [k, { reached: !!v.reached, error: v.error }]));
    await setStep('writing');
    job.result = await analyze({ collected, shotDir });
    job.status = 'done'; job.step = 'done'; job.progress = 100;
  } catch (e) {
    job.status = 'error'; job.error = e.message || 'حصلت مشكلة غير متوقعة';
  }
  job.finishedAt = Date.now();
  await store.save(job);
}
function pump() {
  while (running < MAX && queue.length) { const id = queue.shift(); running++; runJob(id).finally(() => { running--; pump(); }); }
}

app.post('/api/audit', async (req, res) => {
  try {
    if (!rateLimit(req.ip)) return res.status(429).json({ error: 'وصلت للحد الأقصى من الفحوصات في الساعة. جرّب بعد شوية.' });
    let raw = String(req.body?.url || '').trim();
    if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw;
    const u = await assertPublicUrl(raw);
    const id = store.newId();
    await store.save({ id, url: u.href, status: 'queued', step: 'queued', progress: 5, createdAt: Date.now() });
    queue.push(id); pump();
    res.json({ id });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

app.get('/api/audit/:id', async (req, res) => {
  const j = await store.load(req.params.id);
  if (!j) return res.status(404).json({ error: 'التقرير مش موجود' });
  res.json({ id: j.id, url: j.url, status: j.status, step: j.step, stepLabel: STEPS[j.step]?.[0], progress: j.progress, platform: j.platform, shots: j.shots, reached: j.reached, result: j.result, error: j.error, createdAt: j.createdAt });
});

function adminAuth(req, res, next) {
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw) return res.status(503).send('ADMIN_PASSWORD مش متظبط');
  const b = (req.headers.authorization || '').split(' ')[1] || '';
  const given = Buffer.from(b, 'base64').toString().split(':').slice(1).join(':');
  if (given === pw) return next();
  res.set('WWW-Authenticate', 'Basic realm="admin"').status(401).send('مطلوب كلمة السر');
}
const page = f => (_, res) => res.sendFile(path.join(__dirname, f));
app.get('/admin', adminAuth, page('admin.html'));
app.get('/api/admin/list', adminAuth, async (_, res) => res.json(await store.listAll()));

app.use('/shots', express.static(path.join(store.DATA, 'shots'), { maxAge: '7d' }));
app.get('/report/:id', page('report.html'));
app.get('/style.css', page('style.css'));
app.get('/', page('index.html'));

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`مدقق المتاجر شغال على http://localhost:${port}`));
