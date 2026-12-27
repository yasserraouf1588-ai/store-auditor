# مدقق المتاجر (Store Auditor)

موقع بتحط فيه رابط متجر (سلة / زد / Shopify / WooCommerce)، ويفتحه بمتصفح حقيقي (Playwright)، ويفحص:
صفحة المنتج، رحلة العميل (رئيسية، منتج، سلة)، صفحة الدفع، والأسعار والشحن. التقرير فيه ✓ لكل نقطة سليمة، وتحت كل نقطة ضعيفة اقتراح.
الفحص قراءة فقط: بيقف عند صفحة الدفع ومبيكملش طلب ولا بيكتب بيانات.

## التشغيل على سيرفرك (Docker)
```bash
# عرّف ANTHROPIC_API_KEY و ADMIN_PASSWORD كمتغيرات بيئة
docker build -t store-auditor .
docker run -d --restart=always -p 3000:3000 -e ANTHROPIC_API_KEY=... -e ADMIN_PASSWORD=... -v auditor-data:/data store-auditor
```
بعدها حط قدامه دومين (Nginx أو Caddy أو Cloudflare Tunnel) وابعت الرابط للعميل.
يشتغل كمان على Railway / Render / Fly (استخدم الـ Dockerfile، واربط Volume على `/data`).

## التشغيل المحلي
```bash
npm install && npx playwright install --with-deps chromium
ANTHROPIC_API_KEY=... ADMIN_PASSWORD=... npm start
```

## الصفحات
- `/` الصفحة الرئيسية وإدخال الرابط
- `/report/:id` التقرير (رابط قابل للمشاركة، من غير تسجيل دخول)
- `/admin` كل الفحوصات (باسم أي مستخدم وكلمة سر `ADMIN_PASSWORD`)

## ملاحظات
- الحماية: بيرفض الروابط الداخلية (SSRF)، وحد 5 فحوصات في الساعة لكل IP (`RATE_LIMIT_PER_HOUR`)، ومهلة 3 دقايق للفحص.
- متاجر كتير بتطلب تسجيل دخول قبل الدفع، فالتقرير بيوضح لو خطوة ماتفحصتش وبيحكم بس على اللي اتشاف.
- بعض المتاجر بتمنع المتصفحات الآلية (Cloudflare مثلاً). ساعتها بيظهر للعميل إن المتجر ما فتحش.
- للتجربة من غير مفتاح: `MOCK_AI=1` (تقرير تجريبي).
- الفحص بيستهلك رصيد Claude API: حوالي 5 لقطات شاشة + نص لكل فحص.
