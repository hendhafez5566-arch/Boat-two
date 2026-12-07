'use client';

import { useRef, useState } from 'react';
import { useData } from '../../../../components/business/useData';
import { useLocale } from '../../../../components/product/locale';
import { Dialog } from '../../../../components/product/ProductUI';
import { api } from '../../../../lib/api';
import { MetaAds } from './MetaAds';
import styles from '../marketing.module.css';

const base = '/commerce/social/ad-drafts';
type Row = {
  id: string;
  name: string;
  body: string;
  creative_url: string | null;
  facebook_channel_id: string | null;
  whatsapp_channel_id: string | null;
  flow_id: string | null;
  country: string;
  audience: string;
  currency: string;
  total_budget_minor: number;
  start_date: string;
  end_date: string;
};
type Choice = { id: string; name: string; type: string; is_component?: boolean };
const blank = {
  name: '',
  body: '',
  creativeUrl: '',
  facebookChannelId: '',
  whatsappChannelId: '',
  flowId: '',
  country: 'EG',
  audience: '',
  currency: 'EGP',
  budget: '',
  startDate: '',
  endDate: '',
};

export default function PaidAds() {
  const { t, language } = useLocale();
  const rows = useData<Row[]>(base, []);
  const channels = useData<Choice[]>('/channels', []);
  const flows = useData<Choice[]>('/flows', []);
  const [editor, setEditor] = useState<{ id?: string; form: typeof blank } | null>(null);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const lock = useRef(false);
  const form = editor?.form;
  const titles = [
    t('الهدف والحساب', 'Objective and account'),
    t('محتوى الإعلان', 'Ad creative'),
    t('الجمهور والموقع', 'Audience and location'),
    t('الميزانية والمدة', 'Budget and dates'),
    t('اختيار التدفق', 'Select a flow'),
    t('المراجعة', 'Review'),
  ];
  const patch = (fields: Partial<typeof blank>) =>
    setEditor((current) => current && { ...current, form: { ...current.form, ...fields } });
  const money = (minor: number, currency: string) =>
    new Intl.NumberFormat(language, { style: 'currency', currency }).format(minor / 100);
  const nameOf = (id: string) =>
    [...channels.data, ...flows.data].find((item) => item.id === id)?.name;
  function open(row?: Row) {
    setEditor(
      row
        ? {
            id: row.id,
            form: {
              name: row.name,
              body: row.body,
              creativeUrl: row.creative_url ?? '',
              facebookChannelId: row.facebook_channel_id ?? '',
              whatsappChannelId: row.whatsapp_channel_id ?? '',
              flowId: row.flow_id ?? '',
              country: row.country,
              audience: row.audience,
              currency: row.currency,
              budget: (row.total_budget_minor / 100).toFixed(2),
              startDate: row.start_date,
              endDate: row.end_date,
            },
          }
        : { form: blank },
    );
    setStep(0);
    setError('');
  }
  async function save() {
    if (!editor || lock.current) return;
    const { budget, creativeUrl, facebookChannelId, whatsappChannelId, flowId, ...values } =
      editor.form;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await api(base + (editor.id ? '/' + editor.id : ''), {
        method: editor.id ? 'PATCH' : 'POST',
        body: JSON.stringify({
          ...values,
          totalBudgetMinor: Math.round(Number(budget) * 100),
          ...(creativeUrl && { creativeUrl }),
          ...(facebookChannelId && { facebookChannelId }),
          ...(whatsappChannelId && { whatsappChannelId }),
          ...(flowId && { flowId }),
        }),
      });
      setEditor(null);
      await rows.reload();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const visible = rows.data.filter((row) =>
    row.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const accountOptions = (type: string) =>
    channels.data
      .filter((channel) => channel.type === type)
      .map((channel) => (
        <option value={channel.id} key={channel.id}>
          {channel.name}
        </option>
      ));
  return (
    <main className={styles.page}>
      <header className={styles.heading}>
        <div className="page-heading">
          <h1>{t('الإعلانات الممولة', 'Paid Ads')}</h1>
          <p>{t('مسودات إعلانات فتح محادثة واتساب.', 'Click-to-WhatsApp ad drafts.')}</p>
        </div>
        <button
          className="btn btn-primary"
          disabled={rows.loading || !!rows.error}
          onClick={() => open()}
        >
          {t('إنشاء مسودة', 'Create draft')}
        </button>
      </header>
      <p className="notice" role="status">
        {t(
          'المسودات تُحفظ داخل Bot Two. إرسال مسودة جديدة إلى Meta غير متاح حاليًا.',
          'Drafts are saved in Bot Two. Submitting new drafts to Meta is currently unavailable.',
        )}
      </p>
      <section className={styles.panel}>
        <div className={styles.tools}>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('ابحث في المسودات', 'Search drafts')}
            aria-label={t('البحث في المسودات', 'Search drafts')}
          />
        </div>
        {rows.error ? (
          <div className="notice error" role="alert">
            {rows.error}{' '}
            <button className="btn" onClick={() => void rows.reload()}>
              {t('إعادة المحاولة', 'Retry')}
            </button>
          </div>
        ) : rows.loading ? (
          <p role="status">{t('جارٍ تحميل المسودات…', 'Loading drafts…')}</p>
        ) : visible.length === 0 ? (
          <p className="muted">{t('لا توجد مسودات مطابقة.', 'No matching drafts.')}</p>
        ) : (
          <ul className={styles.rows}>
            {visible.map((row) => (
              <li className={styles.panel} key={row.id}>
                <div className={styles.heading}>
                  <div>
                    <strong>{row.name}</strong>
                    <small>
                      {row.country} · {money(row.total_budget_minor, row.currency)} ·{' '}
                      {row.start_date} – {row.end_date}
                    </small>
                  </div>
                  <button className="btn" onClick={() => open(row)}>
                    {t('تعديل المسودة', 'Edit draft')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <Dialog
        open={!!editor}
        title={titles[step]}
        onClose={() => {
          if (!busy) setEditor(null);
        }}
      >
        {form && (
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              if (step === 3) {
                const values = new FormData(event.currentTarget);
                const startDate = String(values.get('startDate') ?? '');
                const endDate = String(values.get('endDate') ?? '');
                if (!startDate || !endDate || startDate > endDate) {
                  setError(
                    t(
                      'اختر تاريخ بداية ونهاية بالترتيب الصحيح.',
                      'Choose a start and end date in the correct order.',
                    ),
                  );
                  return;
                }
                patch({ startDate, endDate });
              }
              setError('');
              if (step < 5) setStep(step + 1);
              else void save();
            }}
          >
            {error && (
              <p className="notice error" role="alert">
                {error}
              </p>
            )}
            {step === 0 && (
              <>
                <p className="notice">
                  {t('الهدف: فتح محادثة واتساب', 'Objective: open a WhatsApp conversation')}
                </p>
                <label className="field">
                  {t('اسم الإعلان', 'Ad name')}
                  <input
                    required
                    maxLength={120}
                    value={form.name}
                    onChange={(event) => patch({ name: event.target.value })}
                  />
                </label>
                {channels.error && (
                  <p className="notice error" role="alert">
                    {t('تعذر تحميل القنوات.', 'Could not load channels.')}
                  </p>
                )}
                <label className="field">
                  {t('صفحة فيسبوك', 'Facebook Page')}
                  <select
                    value={form.facebookChannelId}
                    onChange={(event) => patch({ facebookChannelId: event.target.value })}
                  >
                    <option value="">{t('اختياري للمسودة', 'Optional for draft')}</option>
                    {accountOptions('facebook')}
                  </select>
                </label>
                <label className="field">
                  {t('قناة واتساب', 'WhatsApp channel')}
                  <select
                    value={form.whatsappChannelId}
                    onChange={(event) => patch({ whatsappChannelId: event.target.value })}
                  >
                    <option value="">{t('اختياري للمسودة', 'Optional for draft')}</option>
                    {accountOptions('whatsapp')}
                  </select>
                </label>
              </>
            )}
            {step === 1 && (
              <>
                <label className="field">
                  {t('نص الإعلان', 'Ad copy')}
                  <textarea
                    rows={4}
                    required
                    maxLength={2000}
                    value={form.body}
                    onChange={(event) => patch({ body: event.target.value })}
                  />
                </label>
                <label className="field">
                  {t('رابط الصورة أو الفيديو', 'Image or video URL')}
                  <input
                    type="url"
                    placeholder="https://"
                    dir="ltr"
                    maxLength={2048}
                    value={form.creativeUrl}
                    onChange={(event) => patch({ creativeUrl: event.target.value })}
                  />
                </label>
              </>
            )}
            {step === 2 && (
              <>
                <label className="field">
                  {t('رمز الدولة من حرفين', 'Two-letter country code')}
                  <input
                    required
                    pattern="[A-Z]{2}"
                    maxLength={2}
                    dir="ltr"
                    value={form.country}
                    onChange={(event) => patch({ country: event.target.value.toUpperCase() })}
                  />
                </label>
                <label className="field">
                  {t('وصف الجمهور المقصود', 'Intended audience')}
                  <textarea
                    rows={3}
                    maxLength={1000}
                    value={form.audience}
                    onChange={(event) => patch({ audience: event.target.value })}
                  />
                </label>
              </>
            )}
            {step === 3 && (
              <>
                <label className="field">
                  {t('إجمالي الميزانية المقترحة', 'Proposed total budget')}
                  <input
                    type="number"
                    required
                    min="0.01"
                    max="10000000"
                    step="0.01"
                    value={form.budget}
                    onChange={(event) => patch({ budget: event.target.value })}
                  />
                </label>
                <label className="field">
                  {t('العملة', 'Currency')}
                  <select
                    value={form.currency}
                    onChange={(event) => patch({ currency: event.target.value })}
                  >
                    {['EGP', 'USD', 'EUR', 'AED', 'SAR'].map((currency) => (
                      <option key={currency}>{currency}</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  {t('بداية الإعلان', 'Start date')}
                  <input type="date" required name="startDate" defaultValue={form.startDate} />
                </label>
                <label className="field">
                  {t('نهاية الإعلان', 'End date')}
                  <input type="date" required name="endDate" defaultValue={form.endDate} />
                </label>
              </>
            )}
            {step === 4 && (
              <label className="field">
                {t('التدفق المقترح للمحادثة', 'Intended conversation flow')}
                <select
                  value={form.flowId}
                  onChange={(event) => patch({ flowId: event.target.value })}
                >
                  <option value="">{t('اختياري للمسودة', 'Optional for draft')}</option>
                  {flows.data
                    .filter((flow) => !flow.is_component)
                    .map((flow) => (
                      <option value={flow.id} key={flow.id}>
                        {flow.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {step === 5 && (
              <section className={styles.panel}>
                <strong>{form.name}</strong>
                <p dir="auto">{form.body}</p>
                <p>
                  {form.country} · {money(Math.round(Number(form.budget) * 100), form.currency)} ·{' '}
                  {form.startDate} – {form.endDate}
                </p>
                {form.audience && <p dir="auto">{form.audience}</p>}
                <p>
                  {[form.facebookChannelId, form.whatsappChannelId, form.flowId]
                    .map(nameOf)
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <p className="muted">
                  {t(
                    'حفظ هذه المسودة لا يرسل الإعلان ولا يخصم أي مبلغ.',
                    'Saving this draft does not submit the ad or charge money.',
                  )}
                </p>
              </section>
            )}
            <footer className={styles.views}>
              {step > 0 && (
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => setStep(step - 1)}
                >
                  {t('رجوع', 'Back')}
                </button>
              )}
              <button className="btn btn-primary" disabled={busy}>
                {step === 5 ? t('حفظ المسودة', 'Save draft') : t('التالي', 'Continue')}
              </button>
            </footer>
          </form>
        )}
      </Dialog>
      <MetaAds />
    </main>
  );
}
