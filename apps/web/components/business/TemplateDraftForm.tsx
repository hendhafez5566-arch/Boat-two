'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { FieldTextarea, FieldInput, FieldSelect, Button, Dialog } from '../product/ProductUI';
import { NavIcon } from '../product/NavIcon';
import studio from './template-studio.module.css';
import { templateLocales } from './template-locales';
import { useLocale } from '../product/locale';
import { starterIndustries, starterPurposes, starterTemplates } from './template-starters';
type Header = {
  type: 'HEADER';
  format: string;
  text?: string;
  example?: { header_text?: string[]; header_handle?: string[] };
};
type DraftButton = {
  type: string;
  text: string;
  url?: string;
  phone_number?: string;
  example?: string[];
};
type DraftComponent = {
  type: string;
  format?: string;
  text?: string;
  example?: Header['example'] & { body_text?: string[][] };
  buttons?: DraftButton[];
  cards?: { components: DraftComponent[] }[];
  add_security_recommendation?: boolean;
  code_expiration_minutes?: number;
};
type MediaCard = { handle: string; body: string; label: string; url: string };
const blankCard = (): MediaCard => ({ handle: '', body: '', label: '', url: '' });

export type TemplateRow = {
  id: string;
  name: string;
  language: string;
  category: string;
  body: string;
  examples: string[];
  components: DraftComponent[];
  status: string;
  quality_score?: 'GREEN' | 'YELLOW' | 'RED' | 'UNKNOWN' | null;
  supported: boolean;
  error: string | null;
  revision: number;
  folder?: string;
  tags?: string[];
  favorite?: boolean;
  organization_revision?: number;
};
export type TemplateDraftSeed = Pick<TemplateRow, 'name' | 'language' | 'category' | 'body' | 'examples' | 'components'>;

export function TemplateDraftForm({
  initial,
  busy,
  save,
  cancel,
  saveAndReview,
  uploadMedia,
  onDirtyChange,
  onUploadChange,
}: {
  initial?: TemplateDraftSeed;
  busy: boolean;
  save: (draft: unknown) => Promise<boolean>;
  uploadMedia?: (file: File, format: string) => Promise<string>;
  saveAndReview?: (draft: unknown) => Promise<boolean>;
  cancel?: () => void;
  onDirtyChange?: (dirty:boolean)=>void;
  onUploadChange?: (uploading:boolean)=>void;
}) {
  const { t, language: uiLanguage } = useLocale();
  const mediaHintId = useId();
  const h = initial?.components.find((c) => c.type === 'HEADER');
  const [format, setFormat] = useState(h?.format || 'NONE');
  const [name, setName] = useState(initial?.name || '');
  const [language, setLanguage] = useState(initial?.language || 'ar');
  const [category, setCategory] = useState(initial?.category || 'UTILITY');
  const authentication = category === 'AUTHENTICATION';
  const initialCards = initial?.components.find(component => component.type === 'CAROUSEL')?.cards;
  const initialCarouselFormat = initialCards?.[0]?.components.find(component => component.type === 'HEADER')?.format;
  const [carouselType, setCarouselType] = useState(initialCarouselFormat ?? 'NONE');
  const productCarousel = category === 'MARKETING' && carouselType === 'PRODUCT';
  const mediaFormat = category === 'MARKETING' && (carouselType === 'IMAGE' || carouselType === 'VIDEO')
    ? carouselType : undefined;
  const isCarousel = productCarousel || !!mediaFormat;
  const [cards, setCards] = useState<MediaCard[]>(() => {
    if (initialCarouselFormat !== 'IMAGE' && initialCarouselFormat !== 'VIDEO') return [blankCard(), blankCard()];
    return initialCards?.map(card => {
      const button = card.components.find(component => component.type === 'BUTTONS')?.buttons?.[0];
      return {
        handle: card.components.find(component => component.type === 'HEADER')?.example?.header_handle?.[0] ?? '',
        body: card.components.find(component => component.type === 'BODY')?.text ?? '',
        label: button?.text ?? '',
        url: button?.url ?? '',
      };
    }) ?? [blankCard(), blankCard()];
  });
  function patchCard(index: number, patch: Partial<MediaCard>) {
    setCards(current => current.map((card, i) => i === index ? { ...card, ...patch } : card));
  }
  const [securityRecommendation, setSecurityRecommendation] = useState(
    initial?.components.find(c => c.type === 'BODY')?.add_security_recommendation ?? true,
  );
  const [expiration, setExpiration] = useState(
    String(initial?.components.find(c => c.type === 'FOOTER')?.code_expiration_minutes ?? ''),
  );
  const verificationText = language === 'ar' ? 'رمز التحقق الخاص بك هو 123456.' : '123456 is your verification code.';
  const copyCodeText = language === 'ar' ? 'نسخ الرمز' : 'Copy code';
  const [body, setBody] = useState(initial?.body || '');
  const [examples, setExamples] = useState(initial?.examples.join('\n') || '');
  const [headerText, setHeaderText] = useState(h?.text || '');
  const [headerSample, setHeaderSample] = useState(
    h?.example?.header_text?.[0] || h?.example?.header_handle?.[0] || '',
  );
  const [filePreview, setFilePreview] = useState<string>();
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  useEffect(
    () => () => {
      if (filePreview) URL.revokeObjectURL(filePreview);
    },
    [filePreview],
  );
  const [footer, setFooter] = useState(
    initial?.components.find((c) => c.type === 'FOOTER')?.text || '',
  );
  const [buttons, setButtons] = useState<DraftButton[]>(
    initial?.components.find((c) => c.type === 'BUTTONS')?.buttons || [],
  );
  const fingerprint=JSON.stringify({name,language,category,body,examples,format,headerText,headerSample,footer,buttons,securityRecommendation,expiration,carouselType,cards});
  const original=useRef(fingerprint);
  const dirty=fingerprint!==original.current;
  useEffect(()=>{onDirtyChange?.(dirty);},[dirty,onDirtyChange]);
  useEffect(()=>{onUploadChange?.(uploading);return()=>onUploadChange?.(false);},[uploading,onUploadChange]);
  useEffect(()=>{if(!dirty)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[dirty]);
  function groupButtons(next: DraftButton[]) {
    return [...next.filter(b => b.type === 'QUICK_REPLY'), ...next.filter(b => b.type !== 'QUICK_REPLY')];
  }
  function update(index: number, next: Partial<DraftButton>) {
    setButtons(buttons.map((b, i) => (i === index ? { ...b, ...next } : b)));
  }
  const [starterSector, setStarterSector] = useState('all');
  const [starterPurpose, setStarterPurpose] = useState('all');
  const [starterLanguage, setStarterLanguage] = useState<'ar' | 'en'>(uiLanguage === 'en' ? 'en' : 'ar');
  const [starterSearch, setStarterSearch] = useState('');
  const [step, setStep] = useState(0);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [designError, setDesignError] = useState('');
  const bodyRef=useRef<HTMLTextAreaElement>(null);
  const [optionsOpen,setOptionsOpen]=useState(format!=='NONE'||!!footer||buttons.length>0);
  const samples = examples.split('\n');
  const tokens = [...new Set([...body.matchAll(/\{\{(\d+)\}\}/g)].map((match) => match[1]))];
  const numbered =
    tokens.length <= 20 &&
    tokens.every((token, index) => token === String(index + 1)) &&
    !/\{\{|\}\}/.test(body.replace(/\{\{\d+\}\}/g, ''));

  function validateDesign(){
    if (authentication) {
      if (expiration && (!/^\d+$/.test(expiration) || +expiration < 1 || +expiration > 90))
        return t('مدة الصلاحية من ١ إلى ٩٠ دقيقة.', 'Expiration must be between 1 and 90 minutes.');
      return '';
    }
    if(!body.trim())return t('اكتب نص الرسالة.','Enter the message text.');
    if(!numbered)return t('رتّب المتغيرات بدءًا من {{1}} دون تخطي رقم.','Use consecutive variables starting at {{1}}.');
    if(tokens.some((_,i)=>!samples[i]?.trim()))return t('أدخل مثالًا لكل متغير.','Enter one example for every variable.');
    if(productCarousel) return '';
    if (mediaFormat) {
      for (const card of cards) {
        if (!card.handle || !card.body.trim() || !card.label.trim() || /\{\{|\}\}/.test(card.body))
          return t('أضف عينة ووسم زر ونصًا ثابتًا لكل بطاقة.', 'Add a sample, button label and fixed text to each card.');
        try {
          const url = new URL(card.url);
          if (url.protocol !== 'https:' || url.username || url.password || /[{}]/.test(card.url))
            throw new Error();
        } catch {
          return t('أدخل رابط HTTPS ثابتًا لكل بطاقة.', 'Enter a fixed HTTPS URL for each card.');
        }
      }
      return '';
    }
    if(format==='TEXT'&&(!headerText.trim()||/\{\{|\}\}/.test(headerText.replace(/\{\{1\}\}/g,''))||(headerText.includes('{{1}}')&&!headerSample.trim())))return t('الترويسة النصية تحتاج نصًا صالحًا ومثالًا للمتغير {{1}} إن وجد.','Enter valid header text and a sample for variable {{1}} if used.');
    if(format!=='NONE'&&format!=='TEXT'&&!headerSample.trim())return t('ارفع عينة الترويسة أولًا.','Upload a header sample first.');
    if(footer&&(!footer.trim()||/\{\{|\}\}/.test(footer)))return t('التذييل نص ثابت بدون متغيرات.','Footer must be fixed text without variables.');
    if (buttons.some(b => b.type === 'CATALOG') && (category !== 'MARKETING' || format !== 'NONE' || buttons.length !== 1))
      return t('قالب الكتالوج يحتاج تصنيفًا تسويقيًا وزر كتالوج واحدًا وبدون ترويسة.', 'A catalog template requires the marketing category, one catalog button, and no header.');
    if (buttons.some(b => b.type === 'MPM') && (category !== 'MARKETING' || format !== 'TEXT' || buttons.length !== 1))
      return t('قالب المنتجات يحتاج تصنيفًا تسويقيًا وترويسة نصية وزر منتجات واحدًا.', 'A product template requires the marketing category, a text header, and one product button.');
    const groups=buttons.filter((b,i)=>i===0||(b.type==='QUICK_REPLY')!==(buttons[i-1].type==='QUICK_REPLY')).length;
    if(groups>2||buttons.filter(b=>b.type==='URL').length>2||buttons.filter(b=>b.type==='PHONE_NUMBER').length>1)return t('اجمع الردود السريعة في مجموعة والأزرار الأخرى في مجموعة، بحد أقصى رابطين وزر اتصال واحد.','Group quick replies separately from actions, with up to two URLs and one phone button.');
    for(const b of buttons){
      if(!b.text.trim())return t('اكتب عنوانًا لكل زر.','Enter a label for every button.');
      if(b.type==='PHONE_NUMBER'&&!/^\+[0-9]{6,15}$/.test(b.phone_number||''))return t('اكتب رقم الاتصال بالصيغة الدولية.','Enter a valid international phone number.');
      if(b.type==='URL'){
        const raw=b.url||'',dynamic=raw.endsWith('{{1}}'),prefix=dynamic?raw.slice(0,-5):raw;
        try{const u=new URL(raw.replace('{{1}}','value'));if(u.protocol!=='https:'||u.username||u.password||/[{}]/.test(prefix)||/[{}]/.test(u.hostname))throw new Error();}
        catch{return t('استخدم رابط HTTPS صالحًا؛ المتغير {{1}} يكون في النهاية فقط.','Use a valid HTTPS URL; {{1}} is allowed only at the end.');}
        if(dynamic){const example=b.example?.[0]||'';try{new URL(example);if(!example.startsWith(prefix)||example.length<=prefix.length||/[{}\r\n]/.test(example))throw new Error();}catch{return t('أدخل رابطًا تجريبيًا كاملًا يبدأ بنفس رابط الزر الثابت.','Enter a complete sample URL extending the static prefix.');}}
      }
    }
    return '';
  }
  const steps = [
    t('معلومات القالب', 'Template details'),
    t('تصميم الرسالة', 'Message design'),
    t('المعاينة والمراجعة', 'Preview and review'),
  ];
  function insertVariable(){
    if(!numbered||tokens.length>=20)return;
    const value='{{'+(tokens.length+1)+'}}';
    const input=bodyRef.current;
    // Append after the last existing variable to preserve numbering.
    const at=Math.max(input?.selectionEnd??body.length,body.lastIndexOf('{{')<0?0:body.lastIndexOf('}}')+2);
    const next=body.slice(0,at)+value+body.slice(at);
    if(next.length>1024)return;
    setBody(next);setDesignError('');
    requestAnimationFrame(()=>{input?.focus();input?.setSelectionRange(at+value.length,at+value.length);});
  }
  const search = starterSearch.trim().toLowerCase();
  const filteredStarters = starterTemplates.filter(item =>
    (starterSector === 'all' || item.sector === starterSector)
    && (starterPurpose === 'all' || item.purpose === starterPurpose)
    && [item.ar, item.en, item.body, item.bodyEn, item.name].some(value => value.toLowerCase().includes(search)),
  );
  const basicFields = (
    <div className={studio.draftFields}>
      <label className="field">
        {t('اسم القالب بالإنجليزية', 'Template name in English')}
        <FieldInput
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="booking_confirmation"
          pattern="[a-z0-9_]+"
          maxLength={512}
          required
          dir="ltr"
        /><small>{t('حروف إنجليزية صغيرة وأرقام وشرطة سفلية فقط.','Lowercase letters, numbers and underscores only.')}</small>
      </label>
      <label className="field">
        {t('اللغة', 'Language')}
        <FieldSelect value={language} onChange={(e) => setLanguage(e.target.value)}>
          {!templateLocales.some(([code]) => code === language) && (
            <option value={language}>{language}</option>
          )}
          {templateLocales.map(([code, label]) => (
            <option key={code} value={code}>
              {uiLanguage === 'ar'
                ? new Intl.DisplayNames(['ar'], { type: 'language' }).of(code.replace('_', '-')) ||
                  label
                : label}
            </option>
          ))}
        </FieldSelect>
      </label>
      <label className="field">
        {t('التصنيف', 'Category')}
        <FieldSelect value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="UTILITY">{t('خدمي', 'Utility')}</option>
          <option value="MARKETING">{t('تسويقي', 'Marketing')}</option>
          <option value="AUTHENTICATION">{t('مصادقة', 'Authentication')}</option>
        </FieldSelect>
      </label>
      {category === 'MARKETING' && <label className="field">
        {t('نوع الشرائح', 'Carousel type')}
        <FieldSelect value={carouselType} onChange={event => {
          setCarouselType(event.target.value);
          setUploadError('');
          if (event.target.value === 'IMAGE' || event.target.value === 'VIDEO')
            setCards(current => current.map(card => ({ ...card, handle: '' })));
        }}>
          <option value="NONE">{t('بدون شرائح', 'No carousel')}</option>
          <option value="PRODUCT">{t('شرائح منتجات الكتالوج', 'Catalog product carousel')}</option>
          <option value="IMAGE">{t('شرائح صور', 'Image carousel')}</option>
          <option value="VIDEO">{t('شرائح فيديو', 'Video carousel')}</option>
        </FieldSelect>
      </label>}
      {!initial && <details className={studio.starterLibrary}>
        <summary><NavIcon name="folder"/>{t('مكتبة القوالب الجاهزة','Starter template library')}</summary>
        <small>{t('اختر نموذجًا قابلًا للتعديل. القوالب تحتاج اعتماد Meta قبل الإرسال.','Choose an editable starter. Meta approval is required before sending.')}</small>
        <div className={studio.starterFilters}>
          <label className="field">{t('النشاط التجاري', 'Industry')}
            <FieldSelect value={starterSector} onChange={e => setStarterSector(e.target.value)}>
              {starterIndustries.map(([value, ar, en]) => <option key={value} value={value}>{t(ar, en)}</option>)}
            </FieldSelect>
          </label>
          <label className="field">{t('غرض الرسالة', 'Message purpose')}
            <FieldSelect value={starterPurpose} onChange={e => setStarterPurpose(e.target.value)}>
              {starterPurposes.map(([value, ar, en]) => <option key={value} value={value}>{t(ar, en)}</option>)}
            </FieldSelect>
          </label>
          <label className="field">{t('لغة النموذج', 'Starter language')}
            <FieldSelect value={starterLanguage} onChange={e => setStarterLanguage(e.target.value === 'en' ? 'en' : 'ar')}>
              <option value="ar">العربية</option>
              <option value="en">English</option>
            </FieldSelect>
          </label>
          <label className="field">{t('ابحث في المكتبة', 'Search library')}
            <FieldInput type="search" value={starterSearch} onChange={e => setStarterSearch(e.target.value)} />
          </label>
        </div>
        <div className={studio.starterResults}>
          {filteredStarters.length === 0 && <p role="status">{t('لا توجد نماذج مطابقة.', 'No matching starters.')}</p>}
          {filteredStarters.map(item => {
            const text = starterLanguage === 'ar' ? item.body : item.bodyEn;
            return <button key={item.name} type="button" className={studio.starter} onClick={() => {
              if ((name || body || examples || format !== 'NONE' || footer || buttons.length)
                && !window.confirm(t('استبدال محتوى المسودة بالنموذج المختار؟', 'Replace draft content with this starter?'))) return;
              setName(item.name);
              setLanguage(starterLanguage);
              setCategory(item.category);
              setCarouselType('NONE');
              setCards([blankCard(), blankCard()]);
              setBody(text);
              setExamples(starterLanguage === 'ar' ? item.examples : item.examplesEn);
              setFormat('NONE');
              setHeaderText('');
              setHeaderSample('');
              setFooter('');
              setButtons([]);
              setFilePreview(undefined);
              setOptionsOpen(false);
              setDesignError('');
            }}>
              <NavIcon name="copy" />
              <span><strong>{t(item.ar, item.en)}</strong><small dir="auto">{text}</small></span>
              <NavIcon name="plus" />
            </button>;
          })}
        </div>
      </details>}
    </div>
  );
  const contentFields = (
    <>
      <div className={studio.messageEditor}><div className={studio.fieldTitle}><label htmlFor={mediaHintId+'-body'}>{t('نص الرسالة','Message text')}</label><Button type="button"  disabled={!numbered||tokens.length>=20||body.length+8>1024} onClick={insertVariable}><NavIcon name="variable"/>{t('إضافة متغير','Add variable')}</Button></div>
        <FieldTextarea ref={bodyRef} id={mediaHintId+'-body'}
          required
          value={body}
          dir="auto"
          onChange={(e) => setBody(e.target.value)}
          maxLength={1024}
          rows={4}
          placeholder={t('مثال: تم تأكيد حجزك رقم {{1}}.', 'Example: Booking {{1}} is confirmed.')}
        />
      <div className={studio.fieldTitle}><small>{t('استخدم المتغيرات لتخصيص الرسالة لكل عميل.','Use variables to personalize messages.')}</small><small><bdi>{body.length}/1024</bdi></small></div></div>
      {!numbered&&<p className={studio.validation} role="alert"><NavIcon name="flag"/>{t('رتّب المتغيرات بدءًا من {{1}} بدون تخطي رقم.','Use consecutive variables starting at {{1}}.')}</p>}
      {numbered&&tokens.length>0&&<section className={studio.samplePanel}><h3><NavIcon name="variable"/>{t('أمثلة المتغيرات','Variable examples')} <span>{tokens.length}</span></h3><small>{t('أدخل أمثلة غير حساسة للمراجعة والمعاينة.','Use non-sensitive examples for review and preview.')}</small><div className={studio.sampleGrid}>
        {tokens.map((token, index) => (
          <label className={studio.sampleRow} key={token}>
            <bdi>{'{{' + token + '}}'}</bdi>
            <FieldInput
              required aria-label={t('مثال المتغير','Variable example')+' '+token} placeholder={t('قيمة تجريبية','Sample value')}
              maxLength={500}
              value={samples[index] || ''}
              onChange={(event) => {
                const next = [...samples];
                next[index] = event.target.value;
                setExamples(next.join('\n'));
              }}
            />
          </label>
        ))}</div></section>}
    </>
  );
  const headerFields = (
    <>
      <label className="field">
        {t('نوع الترويسة', 'Header type')}
        <FieldSelect
          value={format}
          onChange={(e) => {
            setFormat(e.target.value);
            setHeaderSample('');
            setFilePreview(undefined);
            setUploadError('');
          }}
        >
          <option value="NONE">{t('بدون ترويسة', 'No header')}</option>
          <option value="TEXT">{t('نص', 'Text')}</option>
          <option value="IMAGE" disabled={!uploadMedia && format !== 'IMAGE'}>
            {t('صورة', 'Image')}
          </option>
          <option value="VIDEO" disabled={!uploadMedia && format !== 'VIDEO'}>
            {t('فيديو', 'Video')}
          </option>
          <option value="DOCUMENT" disabled={!uploadMedia && format !== 'DOCUMENT'}>
            {t('مستند', 'Document')}
          </option>
        </FieldSelect>
      </label>
      {format === 'TEXT' && (
        <label className="field">
          {t('نص الترويسة', 'Header text')}
          <FieldInput
            value={headerText}
            onChange={(e) => setHeaderText(e.target.value)}
            maxLength={60}
            required
          />
        </label>
      )}
      {format === 'TEXT' && headerText.includes('{{1}}') && (
        <label className="field">
          {t('مثال متغير الترويسة', 'Header variable example')}
          <FieldInput
            value={headerSample}
            onChange={(e) => setHeaderSample(e.target.value)}
            maxLength={500}
            required
          />
        </label>
      )}
      {format !== 'NONE' && format !== 'TEXT' && (
        <>
          {uploadMedia && (
            <label className="field">
              {t('رفع عينة الوسائط إلى Meta', 'Upload a media sample to Meta')}
              <input
                type="file"
                accept={
                  {
                    IMAGE: 'image/jpeg,image/png',
                    VIDEO: 'video/mp4',
                    DOCUMENT: 'application/pdf',
                  }[format]
                }
                required={!headerSample}
                onChange={async (e) => {
                  const input = e.currentTarget;
                  const file = input.files?.[0];
                  if (!file) return;
                  setUploading(true);
                  setUploadError('');
                  try {
                    setHeaderSample(await uploadMedia(file, format));
                    setFilePreview(URL.createObjectURL(file));
                  } catch {
                    input.value = '';
                    setUploadError(
                      t(
                        'تعذّر رفع العينة إلى Meta. تحقق من نوع الملف وحجمه وصلاحيات الربط.',
                        'Meta upload failed. Check the file type, size and connection permissions.',
                      ),
                    );
                  } finally {
                    setUploading(false);
                  }
                }}
              />
            </label>
          )}
          {uploading && <p role="status">{t('جارٍ رفع العينة…', 'Uploading sample…')}</p>}
          {headerSample && (
            <p role="status">{t('عينة الوسائط جاهزة.', 'Media sample is ready.')}</p>
          )}
          {uploadError && <p role="alert">{uploadError}</p>}
        </>
      )}
      {!uploadMedia && (
        <p id={mediaHintId} className="muted">
          {t(
            'رفع عينة جديدة يتطلب اتصال Meta مفعّلًا لتلك القناة.',
            'A new sample requires an enabled Meta connection for this channel.',
          )}
        </p>
      )}
    </>
  );
  const footerField = (
    <>
      <label className="field">
        {t('تذييل اختياري', 'Optional footer')}
        <FieldInput value={footer} onChange={(e) => setFooter(e.target.value)} maxLength={60} />
      </label>
    </>
  );
  const buttonFields = (
    <>
      <fieldset className="stack">
        <legend>{t('الأزرار', 'Buttons')}</legend>
        <p className="muted">
          {t(
            'يمكن الجمع بين الردود السريعة والروابط والاتصال. تُجمع الردود السريعة معًا عند تعديل الأزرار. رابط متغير ينتهي بـ {{1}} يحتاج مثال رابط كامل.',
            'Combine quick replies with URL and phone actions. Editing button types groups quick replies together. A dynamic URL ending in {{1}} needs a complete sample URL.',
          )}
        </p>
        {buttons.map((b, i) => (
          <div className={studio.buttonEditor} key={i}>
            <label className="field">
              {t('نوع الزر', 'Button type')} {i + 1}
              <FieldSelect
                value={b.type}
                onChange={(e) =>
                  setButtons(
                    groupButtons(buttons.map((x, n) =>
                      n === i
                        ? {
                            type: e.target.value,
                            text: x.text,
                            ...(e.target.value === 'URL'
                              ? { url: '' }
                              : e.target.value === 'PHONE_NUMBER'
                                ? { phone_number: '' }
                                : {}),
                          }
                        : x,
                    )),
                  )
                }
              >
                <option value="MPM">{t('قائمة منتجات واتساب', 'WhatsApp product list')}</option>
                <option value="CATALOG">{t('كتالوج واتساب', 'WhatsApp catalog')}</option>
                <option value="QUICK_REPLY">{t('رد سريع', 'Quick reply')}</option>
                <option value="URL" disabled={buttons.filter((x,n)=>n!==i&&x.type==='URL').length>=2}>{t('رابط', 'URL')}</option>
                <option value="PHONE_NUMBER" disabled={buttons.some((x,n)=>n!==i&&x.type==='PHONE_NUMBER')}>{t('اتصال', 'Phone')}</option>
              </FieldSelect>
            </label>
            <label className="field">
              {t('عنوان الزر', 'Button label')} {i + 1}
              <FieldInput
                value={b.text}
                onChange={(e) => update(i, { text: e.target.value })}
                maxLength={25}
                required
              />
            </label>
            {b.type === 'URL' && (
              <>
                <label className="field">
                  {t('رابط الزر', 'Button URL')} {i + 1}
                  <FieldInput
                    value={b.url || ''}
                    onChange={(e) => {
                      const url = e.target.value;
                      update(i, { url, ...(!url.includes('{{1}}') ? { example: undefined } : {}) });
                    }}
                    maxLength={2000}
                    dir="ltr"
                    required
                  />
                </label>
                {b.url?.includes('{{1}}') && (
                  <label className="field">
                    {t('مثال رابط كامل', 'Complete sample URL')} {i + 1}
                    <FieldInput
                      type="url"
                      value={b.example?.[0] || ''}
                      onChange={(e) => update(i, { example: [e.target.value] })}
                      maxLength={2000}
                      dir="ltr"
                      required
                    />
                  </label>
                )}
              </>
            )}
            {b.type === 'PHONE_NUMBER' && (
              <label className="field">
                {t('رقم دولي', 'International phone')} {i + 1}
                <FieldInput
                  value={b.phone_number || ''}
                  onChange={(e) => update(i, { phone_number: e.target.value })}
                  pattern="\+[0-9]{6,15}"
                  dir="ltr"
                  required
                />
              </label>
            )}
            <Button
              type="button"
              
              onClick={() => setButtons(buttons.filter((_, n) => n !== i))}
            >
              <NavIcon name="trash"/>{t('حذف الزر', 'Remove button')} {i + 1}
            </Button>
          </div>
        ))}
        <Button
          type="button"
          
          disabled={buttons.length>=10}
          onClick={()=>setButtons(groupButtons([...buttons,{type:'QUICK_REPLY',text:''}]))}
        >
          <NavIcon name="plus"/>{t('إضافة زر', 'Add button')} · {buttons.length}/10
        </Button>
      </fieldset>
    </>
  );
  const mediaCards = mediaFormat && <fieldset className="stack">
    <legend>{t('بطاقات الشرائح', 'Carousel cards')}</legend>
    {cards.map((card, index) => <div key={index} className="card stack">
      <strong>{t('بطاقة', 'Card')} {index + 1}</strong>
      <label className="field">
        {t('عينة البطاقة لمراجعة Meta', 'Card sample for Meta review')}
        <input type="file" disabled={!uploadMedia} accept={mediaFormat === 'IMAGE' ? 'image/jpeg,image/png' : 'video/mp4'}
          onChange={async event => {
            const input = event.currentTarget;
            const file = input.files?.[0];
            if (!file || !uploadMedia) return;
            setUploading(true);
            setUploadError('');
            try {
              patchCard(index, { handle: await uploadMedia(file, mediaFormat) });
            } catch {
              input.value = '';
              setUploadError(t('تعذّر رفع عينة البطاقة.', 'Could not upload the card sample.'));
            } finally {
              setUploading(false);
            }
          }} />
      </label>
      {card.handle && <small role="status">{t('العينة جاهزة.', 'Sample ready.')}</small>}
      <label className="field">{t('نص البطاقة', 'Card text')}
        <FieldInput required maxLength={160} value={card.body} onChange={event => patchCard(index, { body: event.target.value })} />
      </label>
      <label className="field">{t('عنوان زر البطاقة', 'Card button label')}
        <FieldInput required maxLength={25} value={card.label} onChange={event => patchCard(index, { label: event.target.value })} />
      </label>
      <label className="field">{t('رابط زر البطاقة', 'Card button URL')}
        <FieldInput dir="ltr" type="url" required maxLength={2000} value={card.url} onChange={event => patchCard(index, { url: event.target.value })} />
      </label>
      <Button type="button"  disabled={cards.length <= 2}
        onClick={() => setCards(current => current.filter((_, i) => i !== index))}>
        {t('حذف البطاقة', 'Remove card')}
      </Button>
    </div>)}
    <Button type="button"  disabled={cards.length >= 10}
      onClick={() => setCards(current => [...current, blankCard()])}>{t('إضافة بطاقة', 'Add card')}</Button>
    {!uploadMedia && <p className="notice">{t('ربط Meta مطلوب لرفع عينات جديدة.', 'A Meta connection is required to upload new samples.')}</p>}
    {uploading && <p role="status">{t('جارٍ رفع العينة…', 'Uploading sample…')}</p>}
    {uploadError && <p role="alert">{uploadError}</p>}
  </fieldset>;
  const preview = (expanded: boolean) => (
    <section className={studio.chatPreview} aria-label={t('معاينة القالب', 'Template preview')}>
      <header className={studio.previewHeading}>
        <span><NavIcon name="whatsapp" /></span>
        <div>
          <h2>{t('معاينة واتساب', 'WhatsApp preview')}</h2>
          <small>{t('بيانات تجريبية', 'Sample data')}</small>
        </div>
        {!expanded && <Button type="button"  onClick={() => setPreviewOpen(true)}>
          {t('تكبير المعاينة', 'Enlarge preview')}
        </Button>}
      </header>
      <div className={studio.chatBubble} dir="auto">
        {authentication ? <>
          <p>{verificationText}</p>
          {securityRecommendation && <small>{language === 'ar' ? 'حفاظًا على أمانك، لا تشارك هذا الرمز.' : 'For your security, do not share this code.'}</small>}
          {expiration && <p><small>{language === 'ar' ? `تنتهي صلاحية الرمز بعد ${expiration} دقيقة.` : `This code expires in ${expiration} minutes.`}</small></p>}
          <span className={studio.chatButton}><NavIcon name="copy" />{copyCodeText}</span>
        </> : <>
        {!isCarousel && format === 'TEXT' && (
          <strong>{headerText.replace('{{1}}', () => headerSample || '{{1}}')}</strong>
        )}
        {!isCarousel && format !== 'NONE' && format !== 'TEXT' && (
          <div className={studio.mediaTile}>
            {filePreview && format === 'IMAGE' && (
              <img src={filePreview} alt={t('عينة الترويسة', 'Header sample')} />
            )}
            {filePreview && format === 'VIDEO' && <video controls src={filePreview} />}
            {
              {
                IMAGE: t('صورة', 'Image'),
                VIDEO: t('فيديو', 'Video'),
                DOCUMENT: t('مستند', 'Document'),
              }[format]
            }
          </div>
        )}
        <p>
          {body.replace(
            /\{\{(\d+)\}\}/g,
            (token, index) => samples[Number(index) - 1]?.trim() || token,
          ) || t('معاينة النص هتظهر هنا.', 'Your message preview will appear here.')}
        </p>
        {isCarousel && <div className={studio.carouselPreview} role="group" aria-label={t('بطاقات الشرائح', 'Carousel cards')}>
          {productCarousel && [1, 2].map(index => <div className={studio.mediaTile} key={index}>
            {t('بطاقة منتج من الكتالوج', 'Catalog product card')} {index}
          </div>)}
          {mediaFormat && cards.map((card, index) => <div className={studio.mediaTile} key={index}>
            <small>{mediaFormat === 'IMAGE' ? t('صورة', 'Image') : t('فيديو', 'Video')} {index + 1}</small>
            <p>{card.body}</p>
            {card.label && <span className={studio.chatButton}>{card.label}</span>}
          </div>)}
        </div>}
        {!isCarousel && footer && <small>{footer}</small>}
        {!isCarousel && buttons.map((button, i) => (
          <span className={studio.chatButton} key={i}>
            <NavIcon name={button.type==='URL'?'globe':button.type==='PHONE_NUMBER'?'phone':'chat'}/>{button.text || t('زر', 'Button')}
          </span>
        ))}
        </>}
      </div>
    </section>
  );
  return (
    <>
    <form
      className={studio.draft}
      onInvalidCapture={(e) => {
        if (e.target instanceof HTMLElement) {
          const details = e.target.closest('details');
          if (details) details.open = true;
        }
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || uploading) return;
        if(step>=1){const issue=validateDesign();if(issue){setDesignError(issue);setOptionsOpen(true);setStep(1);return;}}
        setDesignError('');
        if (step < 2) {
          setStep(step + 1);
          return;
        }
        const review = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'review';
        const persist = review && saveAndReview ? saveAndReview : save;
        if (authentication) {
          await persist({
            name, language, category,
            authentication: {
              securityRecommendation,
              ...(expiration ? { expirationMinutes: Number(expiration) } : {}),
            },
          });
          return;
        }
        if (isCarousel) {
          await persist({
            name, language, category, body,
            examples: tokens.map((_, index) => samples[index]?.trim() || ''),
            ...(mediaFormat ? { mediaCarousel: { format: mediaFormat, cards } } : { productCarousel: true }),
          });
          return;
        }
        await persist({
          name,
          language,
          category,
          body,
          examples: tokens.map((_, index) => samples[index]?.trim() || ''),
          ...(format !== 'NONE'
            ? {
                header: {
                  type: 'HEADER',
                  format,
                  ...(format === 'TEXT'
                    ? {
                        text: headerText,
                        ...(headerText.includes('{{1}}')
                          ? { example: { header_text: [headerSample] } }
                          : {}),
                      }
                    : { example: { header_handle: [headerSample] } }),
                },
              }
            : {}),
          ...(footer ? { footer } : {}),
          buttons,
        });
      }}
    >
      <fieldset disabled={busy || uploading} className={studio.draftLayout}>
        <h1><NavIcon name={initial?'edit':'plus'}/>
          {initial
            ? t('تعديل مسودة القالب', 'Edit template draft')
            : t('قالب واتساب جديد', 'New WhatsApp template')}
        </h1>
        <ol className={studio.wizardSteps}>
          {steps.map((label, index) => (
            <li key={label} aria-current={step === index ? 'step' : undefined}>
              {index < step ? (
                <button type="button" onClick={() => setStep(index)}>
                  <NavIcon name="circleCheck"/>{label}
                </button>
              ) : (
                <span><bdi>{index+1}</bdi>{label}</span>
              )}
            </li>
          ))}
        </ol>
        <div className={studio.draftWorkspace}>
          <div className={studio.draftInput}>
            <h2>{steps[step]}</h2>
            {step === 0 && basicFields}
            {step === 1 && (
              <>
                {authentication ? <section className={studio.samplePanel}>
                  <h3><NavIcon name="shield" />{t('رمز تحقق وزر نسخ', 'Verification code and copy button')}</h3>
                  <p>{t('يحدد واتساب نص الرسالة حسب لغة القالب.', 'WhatsApp supplies the message text in the template language.')}</p>
                  <label className="row">
                    <input type="checkbox" checked={securityRecommendation} onChange={event => setSecurityRecommendation(event.target.checked)} />
                    {t('إظهار تنبيه عدم مشاركة الرمز', 'Show the security recommendation')}
                  </label>
                  <label className="field">
                    {t('مدة صلاحية الرمز المعروضة بالدقائق', 'Displayed code expiration in minutes')}
                    <FieldInput type="number" min={1} max={90} step={1} value={expiration} onChange={event => setExpiration(event.target.value)} />
                  </label>
                </section> : contentFields}
                {designError&&<p className={studio.validation} role="alert"><NavIcon name="flag"/>{designError}</p>}
                {productCarousel && <p className="notice">{t(
                  'يعرض القالب بطاقتين في المعاينة. اختَر منتجات الكتالوج عند الإرسال.',
                  'The draft previews two cards. Set the catalog products when sending.',
                )}</p>}
                {mediaCards}
                {!authentication && !isCarousel && <details
                  className={studio.draftOptions}
                  open={optionsOpen} onToggle={e=>setOptionsOpen(e.currentTarget.open)}
                >
                  <summary><NavIcon name="settings"/>{t('ترويسة وتذييل وأزرار', 'Header, footer and buttons')}</summary>
                  <div className="stack">
                    {headerFields}
                    {footerField}
                    {buttonFields}
                  </div>
                </details>}
              </>
            )}
            {step === 2 && (
              <section className={studio.reviewPanel}><h3><NavIcon name="shield"/>{t('مراجعة بيانات القالب','Review template details')}</h3><dl>{[[t('اسم القالب','Template name'),name],[t('اللغة','Language'),language],[t('التصنيف','Category'),authentication ? t('مصادقة','Authentication') : category==='UTILITY'?t('خدمي','Utility'):t('تسويقي','Marketing')],[t('المتغيرات','Variables'),String(authentication ? 1 : tokens.length)],[t('الأزرار','Buttons'),String(authentication ? 1 : productCarousel ? 2 : mediaFormat ? cards.length : buttons.length)],[t('الترويسة','Header'),mediaFormat || (authentication || productCarousel || format==='NONE'?t('بدون','None'):format)]].map(([label,value])=><div key={label}><dt>{label}</dt><dd><bdi>{value}</bdi></dd></div>)}</dl><p className={studio.reviewHint}><NavIcon name="circleCheck"/>{t('حفظ المسودة لا يرسل رسالة إلى العملاء. تقديم القالب للموافقة يتطلب تأكيدًا منفصلًا ومراجعة Meta.','Saving a draft does not message customers. Submission requires separate confirmation and Meta review.')}</p><Button type="button"  onClick={()=>setStep(1)}><NavIcon name="edit"/>{t('تعديل الرسالة','Edit message')}</Button></section>
            )}
          </div>
          <aside className={studio.draftPreview}>{preview(false)}</aside>
        </div>
        <div className={studio.draftActions}>
          <div className="flex flex-wrap gap-2">
            {step > 0 && (
              <Button type="button"  onClick={() => setStep(step - 1)}>
                <NavIcon name="chevron"/>{t('السابق', 'Back')}
              </Button>
            )}
            {step < 2 ? (
              <Button variant="primary">{t('التالي', 'Next')}<NavIcon name="chevron"/></Button>
            ) : (
              <>
                <Button variant="primary">
                  <NavIcon name="check"/>{busy ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ المسودة', 'Save draft')}
                </Button>
                {saveAndReview && (
                  <Button type="submit" name="intent" value="review" >
                    <NavIcon name="delivery"/>{t('حفظ ثم مراجعة التقديم', 'Save and review submission')}
                  </Button>
                )}
              </>
            )}
            {cancel && (
              <Button type="button"  onClick={cancel}>
                {t('إلغاء', 'Cancel')}
              </Button>
            )}
          </div>
        </div>
      </fieldset>
    </form>
    <Dialog
      open={previewOpen}
      onClose={() => setPreviewOpen(false)}
      title={t('معاينة القالب', 'Template preview')}
      className={studio.previewDialog}
    >
      {previewOpen && preview(true)}
    </Dialog>
    </>
  );
}
