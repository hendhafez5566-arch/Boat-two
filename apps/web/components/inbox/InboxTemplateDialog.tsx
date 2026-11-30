'use client';

import Link from 'next/link';
import {NavIcon} from '../product/NavIcon';
import styles from './inbox-dialogs.module.css';
import { useRef, useState } from 'react';
import { api } from '../../lib/api';
import { TemplateParameters, TemplatePreview, validTemplateValue, type ApprovedTemplate, type TemplateValue } from '../business/TemplateParameters';
import { useData } from '../business/useData';
import { Dialog } from '../product/ProductUI';
import { useLocale } from '../product/locale';

type ReplyTemplate = ApprovedTemplate & { id: string; category: string };
const bindingKey = (raw: string) => /^\{\{\s*((?:contact|company|channel)\.name|order\.(?:id|status|total|currency)|booking\.(?:id|date|time|service|timezone)|contact\.field:[a-z][a-z0-9_]{0,99})\s*\}\}$/.exec(raw.trim())?.[1];
function parameterCount(body: string) { return new Set(body.match(/\{\{\d+\}\}/g) ?? []).size; }
type ParameterPreferences = { body: string; labels: string[]; sources: string[] };
function preferenceKey(template: ReplyTemplate) { return 'bot-two.template-parameters.v1.' + template.id; }
function loadPreferences(template: ReplyTemplate): ParameterPreferences | undefined {
  if(template.category === 'AUTHENTICATION') return;
  try {
    const raw = JSON.parse(localStorage.getItem(preferenceKey(template)) ?? 'null');
    if (!raw || raw.body !== template.body || !Array.isArray(raw.labels) || !Array.isArray(raw.sources)) return;
    return {body: template.body, labels: raw.labels.slice(0,20).map((v:unknown)=>typeof v==='string'?v.slice(0,80):''), sources:raw.sources.slice(0,20).map((v:unknown)=>typeof v==='string'&&bindingKey(v)?v:'')};
  } catch { return; }
}

export function InboxTemplateDialog({
  conversationId,
  close,
  manageHref,
}: {
  conversationId: string;
  close: () => void;
  manageHref?: string;
}) {
  const { t } = useLocale();
  const path = '/conversations/' + conversationId;
  const options = useData<{
    templates: ReplyTemplate[];
    deliveryEnabled: boolean;
    optInRequired?: boolean;
    marketingPolicyRequired?: boolean;
    fields: Record<string, string | undefined>;
    customFields?: { key: string; label: string }[];
  }>(path + '/templates', {
    templates: [],
    fields: {},
    deliveryEnabled: false,
  });
  const workspace = useData<{role:string}>('/workspace', {role:''});
  const canManage = !!manageHref && !workspace.loading && !workspace.error && ['owner','admin'].includes(workspace.data.role);
  const [id, setId] = useState('');
  const [search,setSearch]=useState('');
  const [value, setValue] = useState<TemplateValue>();
  const [labels, setLabels] = useState<string[]>([]);
  const [preferenceNotice, setPreferenceNotice] = useState('');
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const selected = options.data.templates.find((item) => item.id === id);
  const marketingBlocked = selected?.category === 'MARKETING' && options.data.marketingPolicyRequired;
  const fields = options.data.fields ?? {};
  const resolvedBody = value?.bodyParams.map(raw => {
    const key = /^\{\{\s*((?:contact|company|channel)\.name|order\.(?:id|status|total|currency)|booking\.(?:id|date|time|service|timezone)|contact\.field:[a-z][a-z0-9_]{0,99})\s*\}\}$/.exec(raw.trim())?.[1];
    if (key) return fields[key]?.trim() ?? '';
    return /\{\{|\}\}/.test(raw) ? '' : raw.trim();
  }) ?? [];
  const complete = !!selected && !!value && validTemplateValue(selected, value)
    && resolvedBody.every(text => !!text && text.length <= 1024);
  async function enableMarketing() {
    if (!canManage || !marketingBlocked || lock.current || !manageHref) return;
    const channelId = /^\/dashboard\/channels\/([0-9a-f-]{36})\/templates$/i.exec(manageHref)?.[1];
    if (!channelId) { setError(t('تعذر تحديد القناة. افتح مركز التسليم.','Unable to identify channel. Open the delivery center.')); return; }
    if (!window.confirm(t('تفعيل التسويق لهذه القناة؟ تظل موافقات العملاء وسياسات واتساب مطلوبة.','Enable marketing for this channel? Customer consent and WhatsApp policies still apply.'))) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const policies = await api<{id:string;type:string;interval_ms:number;marketing_enabled:boolean}[]>('/delivery/policies');
      const policy = policies.find(p => p.id === channelId && p.type === 'whatsapp');
      if (!policy) throw new Error(t('سياسة القناة غير متاحة.','Channel policy unavailable.'));
      if (!policy.marketing_enabled) await api('/delivery/policies/' + channelId, {
        method:'PUT', body:JSON.stringify({marketingEnabled:true, intervalMs:Math.max(1000,policy.interval_ms)})
      });
      await options.reload();
    } catch(e) { setError((e as Error).message); }
    finally { lock.current=false; setBusy(false); }
  }
  async function send() {
    if (!selected || !value || !review || !complete || !options.data.deliveryEnabled || marketingBlocked || options.loading || !!options.error || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await api(path + '/messages', {
        method: 'POST',
        body: JSON.stringify({
          template: { ...value, bodyParams: value.bodyParams.map(text => text.trim()) },
        }),
      });
      close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <Dialog
      open className={styles.dialog}
      onClose={() => {
        if (!busy) close();
      }}
      title={t('قالب واتساب معتمد', 'Approved WhatsApp template')}
    >
      <div className={styles.content}><div className={styles.intro}><span className={styles.brand}><NavIcon name="whatsapp"/></span><div><strong>{t('القوالب المعتمدة لهذه القناة','Approved templates for this channel')}</strong><small>{t('اختر القالب وراجع محتواه قبل الإرسال.','Choose a template and review its contents before sending.')}</small></div></div>
        {!options.loading&&!options.error&&!options.data.deliveryEnabled&&<div className={styles.warning} role="status"><NavIcon name="flag"/><div><strong>{t('وضع المعاينة فقط','Preview only')}</strong><p>{options.data.optInRequired
          ? t('سجّل موافقة العميل على استقبال رسائل واتساب قبل إرسال قالب.', 'Record the customer’s WhatsApp opt-in before sending a template.')
          : t('إرسال القوالب غير متاح لهذه المحادثة في بيئة المعاينة.', 'Template delivery is unavailable for this conversation in the preview environment.')}</p></div></div>}
        {options.loading && <p role="status">{t('جارٍ تحميل القوالب…', 'Loading templates…')}</p>}
        {options.error && <p role="alert">{options.error}</p>}
        {!options.loading && !options.error && !options.data.templates.length && (
          <p>
            {t(
              'لا توجد قوالب مدعومة ومعتمدة لهذه القناة.',
              'No supported approved templates for this channel.',
            )}
          </p>
        )}
        {!!options.data.templates.length && (
          <>
            {options.data.templates.length>5&&<label className="field">{t('بحث القوالب','Search templates')}<input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder={t('اسم القالب أو محتواه…','Template name or content…')} disabled={busy}/></label>}
            <label className="field">
              {t('اختيار القالب', 'Choose template')}
              <select
                value={id}
                disabled={busy}
                onChange={(event) => {
                  setId(event.target.value);
                  const template = options.data.templates.find(item => item.id === event.target.value);
                  const preferences = template ? loadPreferences(template) : undefined;
                  setLabels(preferences?.labels ?? []);
                  setPreferenceNotice('');
                  setValue(template ? { name: template.name, language: template.language, bodyParams: Array.from({length:parameterCount(template.body)},(_,index)=>{
                    const source=preferences?.sources[index]??'';
                    const key=bindingKey(source);
                    return key && fields[key]?.trim() ? source : '';
                  }) } : undefined);
                  setReview(false);
                }}
              >
                <option value="">{t('اختر قالبًا', 'Select a template')}</option>
                {options.data.templates.filter(item=>item.id===id||[item.name,item.body,item.language].join(' ').toLowerCase().includes(search.trim().toLowerCase())).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {item.language}
                  </option>
                ))}
              </select>
            </label>
            {selected && value && (
              <>
                <fieldset disabled={busy} className={styles.templateFields}>
                  <TemplateParameters definition={selected} value={value} bindings conversationFields={fields}
                    conversationCustomFields={options.data.customFields} parameterLabels={labels}
                    onChange={next => { setValue(next); setReview(false); }} />
                </fieldset>
                {selected.category !== 'AUTHENTICATION' && parameterCount(selected.body)>0 && <details>
                  <summary>{t('تخصيص أسماء المتغيرات وحفظ الربط على هذا الجهاز','Customize variable names and save binding on this device')}</summary>
                  <div className="stack">
                    <small>{t('يحفظ أسماء الحقول ومصادرها فقط؛ لا يحفظ قيم العملاء. الإعداد خاص بهذا المتصفح.','Only labels and data sources are saved, not customer values. This setting is local to this browser.')}</small>
                    {Array.from({length:parameterCount(selected.body)},(_,index)=><label className="field" key={index}>{t('اسم المتغير','Variable name')} {index+1}
                      <input maxLength={80} disabled={busy} value={labels[index]??''} onChange={e=>{setLabels(prev=>Array.from({length:parameterCount(selected.body)},(_,i)=>i===index?e.target.value:prev[i]??''));setPreferenceNotice('');}}/>
                    </label>)}
                    <button type="button" className="btn" disabled={busy} onClick={()=>{
                      try{
                        const preferences:ParameterPreferences={body:selected.body,labels:Array.from({length:parameterCount(selected.body)},(_,i)=>labels[i]?.trim()??''),sources:value.bodyParams.map(raw=>bindingKey(raw)?raw:'')};
                        localStorage.setItem(preferenceKey(selected),JSON.stringify(preferences));
                        setPreferenceNotice(t('تم حفظ إعدادات المتغيرات على هذا الجهاز.','Variable settings saved on this device.'));
                      }catch{setPreferenceNotice(t('تعذر الحفظ في المتصفح.','Could not save in this browser.'));}
                    }}>{t('حفظ الإعدادات','Save settings')}</button>
                    <button type="button" className="btn" disabled={busy} onClick={()=>{try{localStorage.removeItem(preferenceKey(selected));setLabels([]);setPreferenceNotice(t('تم حذف الإعدادات المحفوظة.','Saved settings cleared.'));}catch{setPreferenceNotice(t('تعذر حذف الإعدادات.','Could not clear settings.'));}}}>{t('حذف الإعدادات المحفوظة','Clear saved settings')}</button>
                    {preferenceNotice&&<p role="status">{preferenceNotice}</p>}
                  </div>
                </details>}
                {resolvedBody.some((text, index) => !text && !!value.bodyParams[index]?.trim()) && (
                  <p role="status">{t('قيمة أحد الحقول غير متاحة لهذه المحادثة.', 'A field value is unavailable for this conversation.')}</p>
                )}
                <div className={styles.preview} aria-label={t('معاينة الرسالة', 'Message preview')}>
                  <header><NavIcon name="whatsapp"/>{t('معاينة الرسالة','Message preview')}</header>
                  <div className={styles.bubble}>
                    <TemplatePreview definition={selected} value={{ ...value, bodyParams: resolvedBody }} />
                  </div>
                </div>
              </>
            )}
            {marketingBlocked && <div className={styles.warning}><p role="status">{t(
              'القالب معتمد. فعّل التسويق في سياسة إرسال هذه القناة لإرساله.',
              'This template is approved. Enable marketing in this channel’s delivery policy to send it.',
            )}</p>{canManage ? <div className="form-actions"><button type="button" className="btn btn-primary" disabled={busy || options.loading} onClick={()=>void enableMarketing()}>{busy?t('جارٍ الحفظ…','Saving…'):t('تفعيل التسويق لهذه القناة','Enable marketing for this channel')}</button><Link className="btn" href="/dashboard/delivery">{t('سياسات الإرسال','Delivery policies')}</Link></div> : !workspace.loading && <small>{t('اطلب من مدير الحساب تفعيل التسويق.','Ask an account administrator to enable marketing.')}</small>}</div>}
            {options.data.deliveryEnabled && !options.loading && !options.error && !marketingBlocked &&
              (review ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || !complete}
                  onClick={() => void send()}
                >
                  <NavIcon name="delivery"/>{busy?t('جارٍ الإرسال…','Sending…'):t('تأكيد إرسال القالب', 'Confirm template send')}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!complete}
                  onClick={() => setReview(true)}
                >
                  <NavIcon name="eye"/>{t('مراجعة الإرسال للعميل', 'Review customer delivery')}
                </button>
              ))}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      <footer className={styles.footer}>{manageHref&&<Link className="btn" href={manageHref}><NavIcon name="settings"/>{t('إدارة قوالب واتساب','Manage WhatsApp templates')}</Link>}<button type="button" className="btn" disabled={busy} onClick={close}><NavIcon name="close"/>{t('إغلاق','Close')}</button></footer>
    </Dialog>
  );
}
