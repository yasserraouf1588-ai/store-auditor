import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { assertPublicUrl } from './security.js';

const CART_RX = /(إضافة\s*(إلى|الى|ل)\s*السلة|أضف\s*(إلى|الى|ل)?\s*السلة|اضافة\s*للسلة|أضف للسلة|اشتري|اطلب\s*الآن|add to (cart|bag)|buy now)/i;
const CHECKOUT_RX = /(إتمام\s*(الطلب|الشراء)|اتمام\s*(الطلب|الشراء)|متابعة\s*(الشراء|الدفع|الطلب)|الدفع|إتمام|checkout|proceed)/i;

function detectPlatform(html, url) {
  const h = html.toLowerCase();
  if (/salla\.sa|salla-|cdn\.salla|window\.salla/.test(h)) return 'سلة';
  if (/zid\.sa|zid\.store|zidcdn|zid-/.test(h)) return 'زد';
  if (/cdn\.shopify|shopify\.com|shopify-/.test(h)) return 'Shopify';
  if (/woocommerce|wp-content/.test(h)) return 'WooCommerce';
  return 'غير معروف';
}

// Runs inside the page: collects measurable signals only, never submits anything.
const PAGE_SIGNALS = () => {
  const vis = e => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const text = (document.body.innerText || '').replace(/\s+/g, ' ');
  const priceRx = /(\d[\d,.،]*)\s*(ر\.?\s?س|ريال|SAR|SR|﷼|ج\.?\s?م|EGP|\$)/gi;
  const prices = [...text.matchAll(priceRx)].slice(0, 25).map(m => m[0].trim());
  const btns = [...document.querySelectorAll('button,a,input[type=submit]')].filter(vis);
  const find = rx => btns.find(b => rx.test((b.innerText || b.value || b.getAttribute('aria-label') || '').trim()));
  const cartBtn = find(/(إضافة|أضف|اضافة)\s*(إلى|الى|ل)?\s*السلة|اشتري|add to (cart|bag)|buy now/i);
  const r = cartBtn?.getBoundingClientRect();
  let sticky = false;
  for (const b of btns) { const s = getComputedStyle(b.closest('div,section,form,footer') || b); const sp = getComputedStyle(b).position; if ((sp === 'fixed' || s.position === 'fixed' || s.position === 'sticky') && /(السلة|اشتري|اطلب|cart|buy)/i.test(b.innerText || '')) sticky = true; }
  const imgs = [...document.images].filter(vis);
  const inputs = [...document.querySelectorAll('input,select,textarea')].filter(e => vis(e) && !['hidden', 'submit', 'button', 'checkbox', 'radio'].includes(e.type));
  const old = [...document.querySelectorAll('del,s,strike,[class*=old],[class*=compare],[class*=before]')].filter(vis).map(e => e.innerText.trim()).filter(Boolean).slice(0, 3);
  const has = rx => rx.test(text);
  return {
    title: (document.querySelector('h1')?.innerText || document.title || '').trim().slice(0, 160),
    prices, oldPrices: old,
    hasCartButton: !!cartBtn, cartButtonText: cartBtn ? (cartBtn.innerText || cartBtn.value || '').trim().slice(0, 40) : null,
    cartButtonAboveFold: r ? r.top < window.innerHeight : null,
    stickyCartButton: sticky,
    imageCount: imgs.length, bigImages: imgs.filter(i => i.getBoundingClientRect().width > 200).length,
    imagesMissingAlt: imgs.filter(i => !i.alt).length,
    selects: document.querySelectorAll('select').length,
    visibleFormFields: inputs.length,
    fieldNames: inputs.slice(0, 20).map(e => (e.placeholder || e.name || e.getAttribute('aria-label') || e.type || '').slice(0, 30)),
    couponField: inputs.some(e => /(coupon|promo|كوبون|خصم|قسيمة)/i.test((e.placeholder || '') + (e.name || ''))) || has(/كود\s*الخصم|كوبون/),
    reviews: has(/(تقييم|تقييمات|مراجعات|reviews?|★|⭐)/i),
    stock: has(/(متوفر|غير متوفر|نفد|الكمية|in stock|out of stock|بقي)/i),
    delivery: has(/(التوصيل|توصيل|الشحن|شحن|delivery|shipping)/i),
    freeShipping: has(/(شحن مجاني|توصيل مجاني|free shipping)/i),
    returnPolicy: has(/(استرجاع|إرجاع|ارجاع|استبدال|return|refund)/i),
    trust: has(/(ضمان|أصلي|اصلي|مضمون|آمن|secure|guarantee|authentic)/i),
    whatsapp: !!document.querySelector('a[href*="wa.me"],a[href*="whatsapp"]'),
    payments: ['مدى', 'mada', 'apple pay', 'stc pay', 'تمارا', 'tamara', 'تابي', 'tabby', 'visa', 'mastercard', 'الدفع عند الاستلام', 'تحويل بنكي', 'paypal'].filter(k => text.toLowerCase().includes(k.toLowerCase())),
    vat: has(/(ضريبة|القيمة المضافة|vat|شامل الضريبة|tax)/i),
    loginWall: has(/(تسجيل الدخول|رمز التحقق|OTP|sign in|log in)/i) && inputs.some(e => /(tel|email|password)/i.test(e.type)),
    guest: has(/(زائر|بدون تسجيل|guest)/i),
    textSample: text.slice(0, 3500),
    wordCount: text.split(' ').length,
  };
};

export async function collect({ url, shotDir, onStep }) {
  await fs.mkdir(shotDir, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'ar-SA', timezoneId: 'Asia/Riyadh', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1' });
  // Safety: block requests to private addresses made by the page itself.
  await ctx.route('**/*', async route => {
    try { await assertPublicUrl(route.request().url()); await route.continue(); } catch { await route.abort(); }
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  const out = { startUrl: url, platform: 'غير معروف', steps: {}, shots: [] };
  const shot = async (name, label) => { const f = `${name}.jpg`; try { await page.screenshot({ path: path.join(shotDir, f), type: 'jpeg', quality: 62 }); out.shots.push({ name, label, file: f }); } catch {} };
  const settle = async () => { await page.waitForLoadState('domcontentloaded').catch(() => {}); await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {}); await page.waitForTimeout(800); };

  try {
    // 1) home
    onStep?.('opening-home');
    const t0 = Date.now();
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await settle();
    out.loadMs = Date.now() - t0;
    const html = await page.content();
    out.platform = detectPlatform(html, url);
    const isProductUrl = /\/(p\d+|products?\/|product\/)/i.test(new URL(url).pathname);
    out.steps.home = { reached: true, ...(await page.evaluate(PAGE_SIGNALS)) };
    await shot('1-home', 'الصفحة الرئيسية');

    // 2) product page
    onStep?.('product');
    if (!isProductUrl) {
      const link = await page.evaluate(() => {
        const as = [...document.querySelectorAll('a[href]')].map(a => ({ h: a.href, img: !!a.querySelector('img'), t: (a.innerText || '').length }));
        const rx = /\/(p\d+|products\/|product\/)/i;
        const c = as.filter(a => rx.test(a.h) && a.img) .concat(as.filter(a => rx.test(a.h)));
        return c[0]?.h || null;
      });
      if (link) { await assertPublicUrl(link); await page.goto(link, { waitUntil: 'domcontentloaded', timeout: 30000 }); await settle(); }
      else out.steps.product = { reached: false, error: 'مالقيتش رابط منتج في الصفحة الرئيسية' };
    }
    if (!out.steps.product) {
      out.productUrl = page.url();
      const t1 = Date.now();
      out.steps.product = { reached: true, url: page.url(), ...(await page.evaluate(PAGE_SIGNALS)) };
      out.steps.product.perf = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return n ? { domContentLoadedMs: Math.round(n.domContentLoadedEventEnd), loadMs: Math.round(n.loadEventEnd), transferKB: Math.round(performance.getEntriesByType('resource').reduce((s, r) => s + (r.transferSize || 0), 0) / 1024) } : null; });
      await shot('2-product', 'صفحة المنتج');
      await page.evaluate(() => window.scrollBy(0, 700)); await page.waitForTimeout(400);
      await shot('2b-product-scrolled', 'صفحة المنتج (بعد النزول)');
    }

    // 3) add to cart + cart
    onStep?.('cart');
    if (out.steps.product.reached && out.steps.product.hasCartButton) {
      await page.evaluate(() => window.scrollTo(0, 0));
      const btn = page.getByRole('button', { name: CART_RX }).first();
      const alt = page.getByText(CART_RX).first();
      const target = (await btn.count()) ? btn : alt;
      try {
        await target.click({ timeout: 8000 });
        await page.waitForTimeout(2200);
        await shot('3-after-add', 'بعد الإضافة للسلة');
        out.steps.afterAdd = { reached: true, ...(await page.evaluate(PAGE_SIGNALS)) };
        out.steps.afterAdd.feedback = await page.evaluate(() => /(تمت|تم)\s*(الإضافة|إضافة)|added to (cart|bag)|عربة|السلة/i.test(document.body.innerText));
      } catch (e) { out.steps.afterAdd = { reached: false, error: 'ما قدرتش أضغط زر الإضافة للسلة: ' + String(e.message).split('\n')[0] }; }
      const origin = new URL(page.url()).origin;
      let cartOk = false;
      for (const p of ['/cart', '/cart/view', '/checkout/cart']) {
        try { await page.goto(origin + p, { waitUntil: 'domcontentloaded', timeout: 20000 }); await settle(); const sig = await page.evaluate(PAGE_SIGNALS); if (sig.prices.length || sig.wordCount > 30) { out.steps.cart = { reached: true, url: page.url(), ...sig }; cartOk = true; break; } } catch {}
      }
      if (!cartOk) out.steps.cart = { reached: false, error: 'مقدرتش أوصل لصفحة السلة' };
      else await shot('4-cart', 'صفحة السلة');
    } else out.steps.cart = { reached: false, error: 'مفيش زر إضافة للسلة واضح في صفحة المنتج' };

    // 4) checkout (read-only: never submit, never type personal data)
    onStep?.('checkout');
    if (out.steps.cart.reached) {
      try {
        const cb = page.getByRole('link', { name: CHECKOUT_RX }).or(page.getByRole('button', { name: CHECKOUT_RX })).first();
        if (await cb.count()) { await cb.click({ timeout: 8000 }); await settle(); }
        else await page.goto(new URL(page.url()).origin + '/checkout', { waitUntil: 'domcontentloaded', timeout: 20000 }).then(settle);
        out.steps.checkout = { reached: true, url: page.url(), ...(await page.evaluate(PAGE_SIGNALS)) };
        await shot('5-checkout', 'صفحة الدفع');
        await page.evaluate(() => window.scrollBy(0, 800)); await page.waitForTimeout(500);
        await shot('5b-checkout-scrolled', 'صفحة الدفع (بعد النزول)');
      } catch (e) { out.steps.checkout = { reached: false, error: 'مقدرتش أكمل لصفحة الدفع: ' + String(e.message).split('\n')[0] }; }
    } else out.steps.checkout = { reached: false, error: 'مفيش سلة نوصل منها للدفع' };
  } catch (e) {
    out.fatal = String(e.message).split('\n')[0];
  } finally {
    await browser.close();
  }
  return out;
}
