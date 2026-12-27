import Anthropic from '@anthropic-ai/sdk';
import fs from 'node:fs/promises';
import path from 'node:path';

const MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-5-5';

const SECTION_IDS = ['product', 'journey', 'checkout', 'pricing'];
const itemSchema = {
  type: 'object',
  properties: {
    t: { type: 'string', description: 'اسم النقطة المفحوصة بجملة قصيرة بالعربي' },
    ok: { type: 'string', enum: ['yes', 'partial', 'no'], description: 'yes = سليم، partial = ناقص، no = ضعيف أو مفقود' },
    fix: { type: 'string', description: 'اقتراح عملي محدد. اتركه فاضي لو ok=yes' }
  },
  required: ['t', 'ok']
};
const TOOL = {
  name: 'submit_audit',
  description: 'Submit the finished store audit.',
  input_schema: {
    type: 'object',
    properties: {
      summary: { type: 'string', description: 'ملخص من 2-3 جمل' },
      top3: { type: 'array', maxItems: 3, items: { type: 'object', properties: { title: { type: 'string' }, why: { type: 'string' } }, required: ['title', 'why'] } },
      sections: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', enum: SECTION_IDS },
            title: { type: 'string' },
            note: { type: 'string', description: 'لو القسم ماتفحصش كامل اشرح ليه' },
            items: { type: 'array', items: itemSchema }
          },
          required: ['id', 'title', 'items']
        }
      },
      priceBreakdown: {
        type: 'object',
        description: 'أرقام فعلية شفتها فقط. اترك الحقل لو مش ظاهر.',
        properties: {
          product: { type: 'string' }, shipping: { type: 'string' }, fees: { type: 'string' }, vat: { type: 'string' }, total: { type: 'string' }, comment: { type: 'string' }
        }
      }
    },
    required: ['summary', 'top3', 'sections']
  }
};

const SYSTEM = `أنت خبير CRO وتجارة إلكترونية بتفحص متجر سعودي. هتاخد بيانات اتجمعت من المتجر فعلاً (نصوص وإشارات قياس ولقطات شاشة) وتكتب تقرير فحص.
قواعد:
- اكتب بعربي مبسط وواضح، بنبرة مهنية مش متكلفة.
- الأقسام الأربعة: صفحة المنتج (id=product)، رحلة العميل (id=journey: من الرئيسية للمنتج للسلة)، صفحة الدفع (id=checkout)، الأسعار والشحن (id=pricing: سعر المنتج، الشحن، الرسوم، الضريبة، الإجمالي، وضوح السعر النهائي).
- كل قسم من 5 إلى 9 نقاط. النقطة السليمة ok=yes من غير اقتراح. أي نقطة partial أو no لازم يكون ليها fix عملي ومحدد وينفع ينفذ في سلة أو زد.
- ماتخترعش أرقام أو معلومات. لو خطوة ما اتفحصتش (مثلاً الدفع محتاج تسجيل دخول) اكتب ده في note القسم، وما تحكمش على اللي ماشفتوش.
- ما تدّيش وعود بأرباح أو نتايج مضمونة.
- لو الإشارة مش واضحة من البيانات، اعتمد على لقطات الشاشة.`;

function mockReport() {
  return {
    summary: 'تقرير تجريبي (MOCK_AI). بيتاكد من شكل التقرير فقط.',
    top3: [{ title: 'أضف شريط شحن مجاني', why: 'بيرفع قيمة السلة' }, { title: 'ثبّت زر الإضافة للسلة في الموبايل', why: 'بيقلل الاحتكاك' }, { title: 'وضّح الإجمالي بعد الشحن', why: 'بيقلل التخلي عن السلة' }],
    sections: SECTION_IDS.map((id, i) => ({
      id, title: ['صفحة المنتج', 'رحلة العميل', 'صفحة الدفع', 'الأسعار والشحن'][i],
      items: [
        { t: 'نقطة سليمة', ok: 'yes' },
        { t: 'نقطة ناقصة', ok: 'partial', fix: 'اقتراح تجريبي للنقطة الناقصة.' },
        { t: 'نقطة ضعيفة', ok: 'no', fix: 'اقتراح تجريبي للنقطة الضعيفة.' }
      ]
    })),
    priceBreakdown: { product: '100 ر.س', shipping: '25 ر.س', fees: '0', vat: 'شامل', total: '125 ر.س', comment: 'مثال' }
  };
}

export async function analyze({ collected, shotDir }) {
  let raw;
  if (process.env.MOCK_AI === '1') raw = mockReport();
  else {
    if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY مش متظبط على السيرفر');
    const client = new Anthropic();
    const content = [];
    const wanted = ['2-product', '4-cart', '5-checkout', '5b-checkout-scrolled', '1-home'];
    for (const s of collected.shots.filter(s => wanted.includes(s.name)).slice(0, 5)) {
      try { const buf = await fs.readFile(path.join(shotDir, s.file)); content.push({ type: 'text', text: `لقطة: ${s.label}` }, { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: buf.toString('base64') } }); } catch {}
    }
    const slim = JSON.parse(JSON.stringify(collected, (k, v) => (k === 'textSample' && typeof v === 'string' ? v.slice(0, 2500) : v)));
    content.push({ type: 'text', text: `المنصة المكتشفة: ${collected.platform}\nالبيانات المجمعة (JSON):\n${JSON.stringify(slim).slice(0, 60000)}\n\nاكتب التقرير بالأداة submit_audit.` });
    const res = await client.messages.create({
      model: MODEL, max_tokens: 6000, system: SYSTEM,
      tools: [TOOL], tool_choice: { type: 'tool', name: 'submit_audit' },
      messages: [{ role: 'user', content }]
    });
    raw = res.content.find(c => c.type === 'tool_use')?.input;
    if (!raw) throw new Error('الذكاء الاصطناعي ما رجّعش تقرير');
  }
  // normalise ok values to the shape the front end uses: true | 'partial' | false
  const sections = (raw.sections || []).map(s => ({ ...s, items: (s.items || []).map(i => ({ t: i.t, ok: i.ok === 'yes' ? true : i.ok === 'partial' ? 'partial' : false, fix: i.fix || '' })) }));
  let good = 0, all = 0;
  sections.forEach(s => s.items.forEach(i => { all++; if (i.ok === true) good++; else if (i.ok === 'partial') good += 0.5; }));
  return { ...raw, sections, overall: all ? Math.round((good / all) * 100) : 0, goodCount: sections.reduce((n, s) => n + s.items.filter(i => i.ok === true).length, 0), totalCount: all };
}
