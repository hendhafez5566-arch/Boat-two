'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useData } from '../../../components/business/useData';
import { useLocale } from '../../../components/product/locale';
import { NavIcon } from '../../../components/product/NavIcon';
import TemplatesPanel from '../../../components/workspace/TemplatesPanel';

type Channel = { id: string; name: string; type: string; status: string };
export default function TemplatesCenter() {
  const { t } = useLocale();
  const channels = useData<Channel[]>('/channels', []);
  const [selected, setSelected] = useState('');
  const [query, setQuery] = useState('');
  const active = channels.data.find(c => c.id === selected && c.type === 'whatsapp');
  const whatsapp = channels.data.filter(c => c.type === 'whatsapp');
  const visible = whatsapp.filter(c => c.name.toLowerCase().includes(query.trim().toLowerCase()));
  return <main className="stack">
    <section className="card stack">
      <h1><NavIcon name="templates"/> {t('مركز القوالب','Templates Center')}</h1>
      <p>{t('إدارة قوالب واتساب الرسمية حسب الحساب المتصل.','Manage official WhatsApp templates by connected account.')}</p>
      {active ? <div><button type="button" className="btn" onClick={() => { if (window.confirm(t('العودة إلى الحسابات؟ قد تفقد التعديلات غير المحفوظة.','Return to accounts? Unsaved changes may be lost.'))) setSelected(''); }}>{t('العودة إلى الحسابات','Back to accounts')}</button> <strong>{active.name}</strong></div> :
        channels.loading ? <p role="status">{t('جارٍ تحميل الحسابات…','Loading accounts…')}</p> :
        channels.error ? <div role="alert">{channels.error} <button className="btn" onClick={() => void channels.reload()}>{t('إعادة المحاولة','Retry')}</button></div> :
        !whatsapp.length ? <div><p>{t('لا توجد حسابات واتساب. اربط حسابًا لإدارة قوالبه.','No WhatsApp accounts. Connect an account to manage its templates.')}</p><Link className="btn" href="/dashboard/channels/connect/whatsapp">{t('ربط واتساب','Connect WhatsApp')}</Link></div> :
        <><label className="field">{t('بحث الحسابات','Search accounts')}<input type="search" value={query} onChange={e => setQuery(e.target.value)} /></label>
        <div className="stack">{visible.map(c => <button key={c.id} type="button" className="btn" onClick={() => setSelected(c.id)}><NavIcon name="whatsapp"/> {c.name}</button>)}</div>
        {!visible.length && <p>{t('لا توجد نتائج مطابقة','No matching accounts')}</p>}</>}
    </section>
    {active && <TemplatesPanel key={active.id} params={{id:active.id}} embedded />}
  </main>;
}
