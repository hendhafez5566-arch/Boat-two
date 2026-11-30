'use client';
import { FieldInput, FieldSelect, Button } from '../product/ProductUI';
import { useLocale } from '../product/locale';
import { useEffect, useState } from 'react';
import type { TemplateRow } from './TemplateDraftForm';
import { api } from '../../lib/api';
type CustomContactField = { id: string; key: string; label: string; type: 'text' | 'number' | 'date' | 'boolean' };
type TemplateProducts = {
  thumbnail: string;
  sections: { title: string; retailerIds: string[] }[];
};
const emptyProducts: TemplateProducts = { thumbnail: '', sections: [{ title: '', retailerIds: [] }] };

export type TemplateValue = {
  name: string;
  language: string;
  bodyParams: string[];
  header?:
    | { type: 'text'; text: string }
    | { type: 'image' | 'video' | 'document'; url: string; filename?: string };
  products?: TemplateProducts;
  productCarousel?: { catalogId: string; retailerIds: string[] };
  mediaCarousel?: { format: 'IMAGE' | 'VIDEO'; urls: string[] };
  buttonParams?: { index: number; type: 'quick_reply' | 'url' | 'catalog'; value: string }[];
};
export type ApprovedTemplate = {
  name: string;
  language: string;
  body: string;
  category?: string;
  status: string;
  supported: boolean;
  components?: TemplateRow['components'];
  parameter_settings?: {label:string;source:string}[] | null;
};
export function defaultTemplateBodyParams(definition?: ApprovedTemplate): string[] {
  if(!definition || definition.category==='AUTHENTICATION') return [];
  return Array.from({length:count(definition.body)},(_,i)=>{
    const source=definition.parameter_settings?.[i]?.source??'';
    return /^\{\{\s*(?:(?:contact|company|channel)\.name|order\.(?:id|status|total|currency)|booking\.(?:id|date|time|service|timezone)|contact\.field:[a-z][a-z0-9_]{0,99})\s*\}\}$/.test(source)?source:'';
  });
}
function carouselCards(definition?: ApprovedTemplate) {
  return definition?.components?.find(c => c.type === 'CAROUSEL')?.cards ?? [];
}
function carouselFormat(cards: ReturnType<typeof carouselCards>) {
  return cards[0]?.components.find(c => c.type === 'HEADER')?.format;
}
function count(text = '') {
  return new Set(text.match(/\{\{\d+\}\}/g) ?? []).size;
}
function validProductId(value: string) {
  const id = value.trim();
  return id.length > 0 && id.length <= 200 && Array.from(id).every(character => {
    const code = character.charCodeAt(0);
    return code > 31 && code !== 127;
  });
}

export function validTemplateValue(def: ApprovedTemplate, value: TemplateValue) {
  if (def.status !== 'APPROVED' || !def.supported || def.name !== value.name || def.language !== value.language)
    return false;
  if (def.category === 'AUTHENTICATION')
    return value.bodyParams.length === 1 && /^[a-zA-Z0-9]{1,15}$/.test(value.bodyParams[0]) &&
      !value.header && !value.products && !value.productCarousel && !value.mediaCarousel && !value.buttonParams?.length;
  if (value.bodyParams.some((v) => /\{\{|\}\}/.test(v) && !/^\{\{\s*(?:(?:contact|company|channel)\.name|order\.(?:id|status|total|currency)|booking\.(?:id|date|time|service|timezone)|contact\.field:[a-z][a-z0-9_]{0,99})\s*\}\}$/.test(v.trim())))
    return false;
  if (count(def.body) !== value.bodyParams.length || value.bodyParams.some((v) => !v.trim()))
    return false;
  const h = def.components?.find((c) => c.type === 'HEADER');
  if (
    h?.format === 'TEXT' &&
    count(h.text) &&
    (value.header?.type !== 'text' || !value.header.text.trim())
  )
    return false;
  if (
    h &&
    ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(h.format ?? '') &&
    (!value.header || value.header.type === 'text' || value.header.type !== h.format?.toLowerCase() || !/^https:\/\//.test(value.header.url))
  )
    return false;
  const cards = carouselCards(def);
  const format = carouselFormat(cards);
  if (format === 'PRODUCT') {
    const carousel = value.productCarousel;
    const ids = carousel?.retailerIds.map(id => id.trim()) ?? [];
    if (!/^\d{1,30}$/.test(carousel?.catalogId.trim() ?? '') || ids.length < 2 || ids.length > 10 ||
        new Set(ids).size !== ids.length || ids.some(id => !validProductId(id)))
      return false;
  } else if (value.productCarousel) return false;
  if (format === 'IMAGE' || format === 'VIDEO') {
    if (value.mediaCarousel?.format !== format || value.mediaCarousel.urls.length !== cards.length ||
        value.mediaCarousel.urls.some(link => !/^https:\/\//i.test(link))) return false;
  } else if (value.mediaCarousel) return false;
  const buttons = def.components?.find(c => c.type === 'BUTTONS')?.buttons ?? [];
  if (buttons.some(button => button.type === 'MPM')) {
    const products = value.products;
    if (!products || !validProductId(products.thumbnail) || !products.sections.length || products.sections.length > 10)
      return false;
    const ids = products.sections.flatMap(section => section.retailerIds);
    if (ids.length > 30 || new Set(ids.map(id => id.trim())).size !== ids.length ||
        products.sections.some(section => !section.title.trim() || section.title.length > 24 ||
          !section.retailerIds.length || section.retailerIds.some(id => !validProductId(id))))
      return false;
  } else if (value.products) return false;
  return buttons.every(
    (b, index) =>
      !['QUICK_REPLY', 'URL', 'CATALOG'].includes(b.type) ||
      (b.type === 'URL' && !count(b.url)) ||
      !!value.buttonParams?.find((p) => p.index === index)?.value.trim(),
  );
}
export function TemplateParameters({
  definition,
  value,
  onChange,
  bindings = false,
  conversationFields,
  conversationCustomFields,
  parameterLabels,
}: {
  definition: ApprovedTemplate;
  value: TemplateValue;
  onChange: (v: TemplateValue) => void;
  bindings?: boolean;
  conversationFields?: Record<string, string | undefined>;
  conversationCustomFields?: Pick<CustomContactField, 'key' | 'label'>[];
  parameterLabels?: string[];
}) {
  const { t } = useLocale(),
    h = definition.components?.find((c) => c.type === 'HEADER');
  const authentication = definition.category === 'AUTHENTICATION';
  bindings = bindings && !authentication;
  const buttons = definition.components?.find((c) => c.type === 'BUTTONS')?.buttons ?? [];
  const products = value.products ?? emptyProducts;
  const carousel = value.productCarousel ?? { catalogId: '', retailerIds: [] };
  const cards = carouselCards(definition);
  const cardFormat = carouselFormat(cards);
  function updateSection(index: number, patch: Partial<TemplateProducts['sections'][number]>) {
    onChange({ ...value, products: {
      ...products, sections: products.sections.map((section, i) => i === index ? { ...section, ...patch } : section),
    } });
  }
  const [customFields, setCustomFields] = useState<CustomContactField[]>([]);
  const [fieldsError, setFieldsError] = useState('');
  const [newFieldLabel, setNewFieldLabel] = useState('');
  const [newFieldType, setNewFieldType] = useState<'text' | 'number' | 'date' | 'boolean'>('text');
  const [creatingField, setCreatingField] = useState(false);
  useEffect(() => {
    if (!bindings || conversationFields) return;
    let mounted = true;
    api<CustomContactField[]>('/crm/fields')
      .then((rows) => { if (mounted) setCustomFields(rows); })
      .catch((error) => { if (mounted) setFieldsError((error as Error).message); });
    return () => { mounted = false; };
  }, [bindings, conversationFields]);
  async function addCustomField() {
    const label = newFieldLabel.trim();
    if (!label || creatingField) return;
    const key = 'field_' + Array.from(label).map((c) => c.codePointAt(0)!.toString(16)).join('').slice(0, 32);
    setCreatingField(true);
    setFieldsError('');
    try {
      await api('/crm/fields', {
        method: 'POST',
        body: JSON.stringify({ label, key, type: newFieldType }),
      });
      setCustomFields(await api<CustomContactField[]>('/crm/fields'));
      setNewFieldLabel('');
    } catch (error) {
      setFieldsError((error as Error).message);
    } finally {
      setCreatingField(false);
    }
  }
  function button(index: number, type: 'quick_reply' | 'url' | 'catalog', text: string) {
    onChange({
      ...value,
      buttonParams: [
        ...(value.buttonParams ?? []).filter((p) => p.index !== index),
        { index, type, value: text },
      ].sort((a, b) => a.index - b.index),
    });
  }
  return (
    <div className="stack">
      {!conversationFields && <p className="notice whitespace-pre-wrap">{definition.body}</p>}
      {bindings && !conversationFields && (
        <div className="stack">
          <p className="muted">{t('اختر مصدر البيانات من حقول شركتك؛ لا يلزم إدخال قيم كل عميل هنا.', 'Select a source from your company’s fields. No per-recipient values are entered here.')}</p>
          {fieldsError && <p role="alert" className="notice error">{fieldsError}</p>}
          <details>
            <summary>{t('إنشاء حقل جديد للشركة', 'Create a new company field')}</summary>
            <div className="stack">
              <label className="field">
                {t('اسم الحقل', 'Field name')}
                <FieldInput maxLength={100} value={newFieldLabel} onChange={(e) => setNewFieldLabel(e.target.value)} />
              </label>
              <label className="field">
                {t('نوع الحقل', 'Field type')}
                <FieldSelect value={newFieldType} onChange={(e) => setNewFieldType(e.target.value as typeof newFieldType)}>
                  <option value="text">{t('نص', 'Text')}</option>
                  <option value="number">{t('رقم', 'Number')}</option>
                  <option value="date">{t('تاريخ', 'Date')}</option>
                  <option value="boolean">{t('نعم / لا', 'Yes / No')}</option>
                </FieldSelect>
              </label>
              <Button type="button"  disabled={!newFieldLabel.trim() || creatingField} onClick={() => void addCustomField()}>
                {creatingField ? t('جارٍ الإنشاء…', 'Creating…') : t('إضافة الحقل', 'Add field')}
              </Button>
              <small className="muted">{t('بعد إنشاء الحقل، أدخل قيمته في ملفات العملاء من CRM.', 'After creation, set its value on each CRM contact.')}</small>
            </div>
          </details>
        </div>
      )}
      {Array.from({ length: count(definition.body) }, (_, index) => {
        const raw = value.bodyParams[index] ?? '';
        const fields = [
          ['{{contact.name}}', t('اسم العميل', 'Contact name')],
          ['{{company.name}}', t('اسم الشركة', 'Company name')],
          ['{{channel.name}}', t('اسم قناة الإرسال', 'Delivery channel name')],
          ['{{order.id}}', t('رقم الطلب المرتبط بالمحادثة', 'Order ID linked to the conversation')],
          [
            '{{order.status}}',
            t('حالة الطلب المرتبط بالمحادثة', 'Order status linked to the conversation'),
          ],
          ['{{order.total}}', t('إجمالي الطلب', 'Order total')],
          ['{{order.currency}}', t('عملة الطلب', 'Order currency')],
          ...[
            ['{{booking.id}}', t('رقم الحجز القادم', 'Upcoming booking ID')],
            ['{{booking.date}}', t('تاريخ الحجز القادم', 'Upcoming booking date')],
            ['{{booking.time}}', t('ساعة الحجز القادم', 'Upcoming booking time')],
            ['{{booking.service}}', t('الخدمة المحجوزة', 'Booked service')],
            ['{{booking.timezone}}', t('المنطقة الزمنية للحجز', 'Booking timezone')],
          ],
          ...(conversationCustomFields ?? customFields).filter((f) => /^[a-z][a-z0-9_]{0,99}$/.test(f.key)).map((f) => [
            `{{contact.field:${f.key}}}`,
            f.label,
          ]),
        ];
        const currentBinding = bindings && fields.some(([key]) => key === raw) ? raw : '';
        const update = (text: string) => {
          const bodyParams = Array.from({ length: count(definition.body) }, (_, i) =>
            i === index ? text : (value.bodyParams[i] ?? ''),
          );
          onChange({ ...value, bodyParams });
        };
        return (
          <div className="stack" key={index}>
            <label className="field">
              {authentication ? t('رمز التحقق', 'Verification code') : (parameterLabels?.[index]?.trim() || definition.parameter_settings?.[index]?.label?.trim() || (t('قيمة المتغير', 'Variable value') + ' ' + (index + 1)))}
              {!currentBinding ? <FieldInput value={raw} maxLength={authentication ? 15 : 1024}
                onChange={event => update(event.target.value)} /> :
                <FieldInput readOnly value={conversationFields ? (conversationFields[currentBinding.slice(2,-2)] ?? '') : (fields.find(([key]) => key === currentBinding)?.[1] ?? '')}
                  placeholder={t('لا توجد قيمة لهذا العميل', 'No value for this contact')} />}
              {!authentication && <small className="muted" dir="auto">{definition.body.split(/\{\{\d+\}\}/)[index]?.trim().slice(-70)} { '{{' + (index + 1) + '}}' } {definition.body.split(/\{\{\d+\}\}/)[index+1]?.trim().slice(0,70)}</small>}
            </label>
            {currentBinding && conversationFields && <Button type="button"  onClick={() => update(conversationFields[currentBinding.slice(2,-2)] ?? '')}>{t('تعديل القيمة يدويًا','Edit value manually')}</Button>}
            {bindings && (
              <details>
                <summary>{t('ربط تلقائي بالبيانات', 'Automatic data binding')}</summary>
                <label className="field">
                  {t('مصدر البيانات', 'Data source')}
                  <FieldSelect value={currentBinding} onChange={event => update(event.target.value)}>
                    <option value="">{t('إدخال يدوي', 'Manual entry')}</option>
                    {fields.filter(([key]) => !conversationFields || key === currentBinding || !!conversationFields[key.slice(2,-2)]?.trim()).map(([key,label]) =>
                      <option key={key} value={key} disabled={!!conversationFields && !conversationFields[key.slice(2,-2)]?.trim()}>{label}</option>)}
                  </FieldSelect>
                </label>
                {conversationFields && <small className="muted">{t('تظهر فقط المصادر التي تحتوي على بيانات لهذا العميل.', 'Only sources with data for this contact are shown.')}</small>}
              </details>
            )}
          </div>
        );
      })}
      {h?.format === 'TEXT' &&
        (count(h.text) ? (
          <label className="field">
            {t('قيمة ترويسة القالب', 'Template header value')}
            <FieldInput
              maxLength={60}
              value={value.header?.type === 'text' ? value.header.text : ''}
              onChange={(e) =>
                onChange({ ...value, header: { type: 'text', text: e.target.value } })
              }
            />
          </label>
        ) : (
          <p>{h.text}</p>
        ))}
      {h && ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(h.format ?? '') && (
        <>
          <label className="field">
            {t('رابط وسائط ترويسة القالب', 'Template header media URL')} · {h.format}
            <FieldInput
              type="url"
              maxLength={2048}
              placeholder="https://"
              value={value.header && value.header.type !== 'text' ? value.header.url : ''}
              onChange={(e) =>
                onChange({
                  ...value,
                  header: {
                    type: h.format!.toLowerCase() as 'image' | 'video' | 'document',
                    url: e.target.value,
                    ...(value.header?.type === 'document' && value.header.filename
                      ? { filename: value.header.filename }
                      : {}),
                  },
                })
              }
            />
          </label>
          {h.format === 'DOCUMENT' && (
            <label className="field">
              {t('اسم المستند الاختياري', 'Optional document filename')}
              <FieldInput
                maxLength={200}
                value={value.header?.type === 'document' ? (value.header.filename ?? '') : ''}
                onChange={(e) =>
                  onChange({
                    ...value,
                    header: {
                      type: 'document',
                      url: value.header && value.header.type !== 'text' ? value.header.url : '',
                      ...(e.target.value ? { filename: e.target.value } : {}),
                    },
                  })
                }
              />
            </label>
          )}
        </>
      )}
      {(cardFormat === 'IMAGE' || cardFormat === 'VIDEO') && (
        <fieldset className="stack">
          <legend>{t('وسائط بطاقات الشرائح', 'Carousel card media')} · {cardFormat}</legend>
          {cards.map((card, index) => (
            <label key={index} className="field">
              {t('رابط وسائط البطاقة', 'Card media URL')} {index + 1}
              <FieldInput dir="ltr" type="url" maxLength={2048} placeholder="https://"
                value={value.mediaCarousel?.urls[index] ?? ''}
                onChange={e => {
                  const link = e.target.value;
                  onChange({ ...value, mediaCarousel: {
                    format: cardFormat,
                    urls: cards.map((_, i) => i === index ? link : value.mediaCarousel?.urls[i] ?? ''),
                  } });
                }} />
              <small dir="auto">{card.components.find(c => c.type === 'BODY')?.text}</small>
            </label>
          ))}
        </fieldset>
      )}
      {cardFormat === 'PRODUCT' && (
        <fieldset className="stack">
          <legend>{t('شرائح منتجات الكتالوج', 'Catalog product carousel')}</legend>
          <label className="field">
            {t('معرّف كتالوج Meta', 'Meta catalog ID')}
            <FieldInput dir="ltr" inputMode="numeric" maxLength={30} value={carousel.catalogId}
              onChange={e => onChange({ ...value, productCarousel: { ...carousel, catalogId: e.target.value } })} />
          </label>
          <label className="field">
            {t('معرّفات المنتجات بالترتيب من ٢ إلى ١٠، واحد في كل سطر', 'Enter 2 to 10 product IDs in order, one per line')}
            <textarea dir="ltr" rows={4} maxLength={2010} value={carousel.retailerIds.join('\n')}
              onChange={e => onChange({ ...value, productCarousel: {
                ...carousel, retailerIds: e.target.value.split('\n'),
              } })} />
          </label>
        </fieldset>
      )}
      {buttons.some(button => button.type === 'MPM') && (
        <fieldset className="stack">
          <legend>{t('منتجات كتالوج واتساب', 'WhatsApp catalog products')}</legend>
          <label className="field">
            {t('معرّف منتج صورة الغلاف', 'Cover product ID')}
            <FieldInput dir="ltr" maxLength={200} value={products.thumbnail}
              onChange={e => onChange({ ...value, products: { ...products, thumbnail: e.target.value } })} />
          </label>
          {products.sections.map((section, index) => (
            <div key={index} className="card stack">
              <label className="field">
                {t('عنوان القسم', 'Section title')} {index + 1}
                <FieldInput maxLength={24} value={section.title} onChange={e => updateSection(index, { title: e.target.value })} />
              </label>
              <label className="field">
                {t('معرّفات المنتجات من كتالوج Meta، واحد في كل سطر', 'Meta catalog product IDs, one per line')}
                <textarea dir="ltr" rows={3} maxLength={6050} value={section.retailerIds.join('\n')}
                  onChange={e => updateSection(index, { retailerIds: e.target.value.split('\n') })} />
              </label>
              <Button type="button"  disabled={products.sections.length === 1}
                onClick={() => onChange({ ...value, products: {
                  ...products, sections: products.sections.filter((_, i) => i !== index),
                } })}>
                {t('حذف القسم', 'Remove section')}
              </Button>
            </div>
          ))}
          <Button type="button"  disabled={products.sections.length >= 10}
            onClick={() => onChange({ ...value, products: {
              ...products, sections: [...products.sections, { title: '', retailerIds: [] }],
            } })}>
            {t('إضافة قسم منتجات', 'Add product section')}
          </Button>
          <small>{t('حتى ٣٠ منتجًا مختلفًا في ١٠ أقسام.', 'Up to 30 unique products in 10 sections.')}</small>
        </fieldset>
      )}
      {!authentication && buttons.map((b, index) =>
        b.type === 'QUICK_REPLY' || b.type === 'CATALOG' || (b.type === 'URL' && count(b.url)) ? (
          <label className="field" key={index}>
            {b.text} ·{' '}
            {b.type === 'QUICK_REPLY'
              ? t('معرّف الرد', 'Reply payload')
              : b.type === 'CATALOG' ? t('معرّف منتج صورة الكتالوج', 'Catalog thumbnail product ID') : t('لاحقة الرابط', 'URL suffix')}
            <FieldInput
              maxLength={b.type === 'CATALOG' ? 200 : 1024}
              value={value.buttonParams?.find((p) => p.index === index)?.value ?? ''}
              onChange={(e) =>
                button(index, b.type === 'QUICK_REPLY' ? 'quick_reply' : b.type === 'CATALOG' ? 'catalog' : 'url', e.target.value)
              }
            />
          </label>
        ) : (
          <p key={index}>
            {b.text} · {b.url ?? b.phone_number}
          </p>
        ),
      )}
    </div>
  );
}
export function TemplatePreview({
  definition,
  value,
}: {
  definition?: ApprovedTemplate;
  value: TemplateValue;
}) {
  const { t } = useLocale();
  const h = definition?.components?.find((c) => c.type === 'HEADER');
  return (
    <div className="stack">
      {value.header?.type === 'text' ? (
        <strong>{h?.text?.replace('{{1}}', value.header.text) ?? value.header.text}</strong>
      ) : value.header ? (
        <p>
          {value.header.type} · {value.header.url}
          {value.header.filename ? ' · ' + value.header.filename : ''}
        </p>
      ) : h?.text ? (
        <strong>{h.text}</strong>
      ) : null}
      <p dir="auto" className="whitespace-pre-wrap">
        {definition?.body.replace(
          /\{\{(\d+)\}\}/g,
          (m, n) =>
            (
              ({
                '{{contact.name}}': t('[اسم العميل]', '[Contact name]'),
                '{{company.name}}': t('[اسم الشركة]', '[Company name]'),
                '{{channel.name}}': t('[اسم قناة الإرسال]', '[Delivery channel name]'),
                '{{order.id}}': t('[رقم الطلب]', '[Order ID]'),
                '{{order.status}}': t('[حالة الطلب]', '[Order status]'),
                '{{order.total}}': t('[إجمالي الطلب]', '[Order total]'),
                '{{order.currency}}': t('[عملة الطلب]', '[Order currency]'),
                '{{booking.id}}': t('[رقم الحجز]', '[Booking ID]'),
                '{{booking.date}}': t('[تاريخ الحجز]', '[Booking date]'),
                '{{booking.time}}': t('[ساعة الحجز]', '[Booking time]'),
                '{{booking.service}}': t('[الخدمة]', '[Service]'),
                '{{booking.timezone}}': t('[المنطقة الزمنية]', '[Timezone]'),
              }) as Record<string, string>
            )[value.bodyParams[Number(n) - 1]] ||
            (/^\{\{contact\.field:[a-z][a-z0-9_]{0,99}\}\}$/.test(value.bodyParams[Number(n) - 1] ?? '')
              ? t('[حقل مخصص]', '[Custom field]')
              : value.bodyParams[Number(n) - 1]) ||
            m,
        ) ?? value.name}
      </p>
      {definition?.components?.find((c) => c.type === 'FOOTER')?.text && (
        <p className="muted">{definition.components.find((c) => c.type === 'FOOTER')!.text}</p>
      )}
      {definition?.components
        ?.find((c) => c.type === 'BUTTONS')
        ?.buttons?.map((b, index) => (
          <p className="badge" key={index}>
            {b.text}
            {definition.category !== 'AUTHENTICATION' && b.type === 'URL'
              ? ' · ' +
                b.url?.replace(
                  '{{1}}',
                  value.buttonParams?.find((p) => p.index === index)?.value ?? '{{1}}',
                )
              : ''}
          </p>
        ))}
      {value.products?.sections.filter(section => section.title.trim()).map((section, index) => (
        <p key={index} className="badge">
          <bdi>{section.title}</bdi> · {section.retailerIds.filter(id => id.trim()).length} {t('منتج', 'products')}
        </p>
      ))}
      {value.mediaCarousel && carouselCards(definition).map((card, index) => (
        <div className="card stack" key={index}>
          <strong>{t('بطاقة', 'Card')} {index + 1}</strong>
          <p dir="auto">{card.components.find(c => c.type === 'BODY')?.text}</p>
          <bdi>{value.mediaCarousel?.urls[index]}</bdi>
        </div>
      ))}
      {value.productCarousel?.retailerIds.filter(id => id.trim()).map((id, index) => (
        <p key={index} className="badge">{t('بطاقة منتج', 'Product card')} {index + 1} · <bdi>{id}</bdi></p>
      ))}
      <small className="muted">
        {t(
          'معاينة المحتوى؛ قد يختلف شكل تطبيق المزود.',
          'Content preview; provider appearance may differ.',
        )}
      </small>
    </div>
  );
}
