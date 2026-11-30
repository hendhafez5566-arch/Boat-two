'use client';
import { useRef, useState } from 'react';
import { useData } from '../business/useData';
import { api } from '../../lib/api';
import { useLocale } from './locale';

type CatalogStatus = { id: string; verifiedAt: string; synced?: number; skipped?: number; lastPublishedAt?: string };

export function MetaCatalogSettings({ channelId }: { channelId: string }) {
  const { t } = useLocale();
  const path = '/commerce/meta-catalog/' + channelId;
  const status = useData<CatalogStatus | null>(path, null);
  const [catalog, setCatalog] = useState('');
  const [sku, setSku] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const lock = useRef(false);

  async function run(action: string, data?: unknown) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(path + '/' + action, { method: 'POST', ...(data ? { body: JSON.stringify(data) } : {}) });
      await status.reload();
      setNotice(t('تم تحديث الكتالوج.', 'Catalog updated.'));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return <section className="card stack" aria-busy={busy}>
    <h3>{t('كتالوج Meta الاختياري', 'Optional Meta catalog')}</h3>
    <p>{t('اربط الكتالوج بحساب واتساب أولًا في مدير التجارة، ثم تحقّق من المعرّف هنا.', 'Connect the catalog to WhatsApp in Commerce Manager, then verify its ID here.')}</p>
    <a href="https://business.facebook.com/commerce/" target="_blank" rel="noreferrer">{t('مدير تجارة Meta', 'Meta Commerce Manager')}</a>
    {status.loading && <p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>}
    {status.error && <p role="alert">{status.error}</p>}
    {error && <p role="alert" className="notice error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {status.data ? <div className="stack">
      <p>{t('مرتبط ومتحقق منه', 'Linked and verified')} · <bdi>{status.data.id}</bdi></p>
      {status.data.synced !== undefined && <p>{t('آخر استيراد', 'Last import')} · {status.data.synced} {t('مطابق', 'matched')} · {status.data.skipped} {t('تم تخطيه', 'skipped')}</p>}
      {status.data.lastPublishedAt && <p>{t('آخر نشر منتج', 'Last product publication')} · <bdi>{new Date(status.data.lastPublishedAt).toLocaleString()}</bdi></p>}
      <div className="form-actions">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => {
          if (window.confirm(t('استيراد المنتجات وتحديث الحقول الأساسية للمنتجات المرتبطة؟', 'Import products and refresh basic details of linked products?'))) void run('import');
        }}>{t('استيراد منتجات Meta', 'Import Meta products')}</button>
        <button type="button" className="btn" disabled={busy} onClick={() => {
          if (window.confirm(t('فصل المرجع من القناة داخل المنصة؟', 'Remove the catalog reference from this channel?'))) void run('link', { id: null });
        }}>{t('فصل المرجع', 'Remove reference')}</button>
      </div>
      <label className="field">{t('رمز المنتج الداخلي SKU', 'Internal product SKU')}
        <input maxLength={80} value={sku} onChange={event => setSku(event.target.value)} />
      </label>
      <button type="button" className="btn" disabled={busy || !sku.trim()} onClick={() => {
        if (window.confirm(t('إرسال بيانات المنتج إلى كتالوج Meta؟', 'Publish product details to the Meta catalog?'))) void run('publish-product', { sku: sku.trim() });
      }}>{t('نشر المنتج أو تحديثه في Meta', 'Publish or update product in Meta')}</button>
    </div> : !status.loading && <div className="stack">
      <p>{t('لا يوجد كتالوج Meta مرتبط.', 'No Meta catalog linked.')}</p>
      <label className="field">{t('معرّف الكتالوج', 'Catalog ID')}
        <input dir="ltr" inputMode="numeric" maxLength={30} value={catalog} onChange={event => setCatalog(event.target.value)} />
      </label>
      <button type="button" className="btn btn-primary" disabled={busy || !/^\d{1,30}$/.test(catalog)}
        onClick={() => void run('link', { id: catalog })}>{t('تحقق واربط', 'Verify and link')}</button>
    </div>}
  </section>;
}
