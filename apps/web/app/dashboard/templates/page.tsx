'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useData } from '../../../components/business/useData';
import { useLocale } from '../../../components/product/locale';
import { NavIcon } from '../../../components/product/NavIcon';
import TemplatesPanel from '../../../components/workspace/TemplatesPanel';

import { TemplateAnalytics } from '../../../components/workspace/TemplateAnalytics';
import { SavedRepliesPanel } from '../../../components/workspace/SavedRepliesPanel';
import styles from '../../../components/workspace/templates-center.module.css';
import { WorkspaceHeading } from '../../../components/product/ProductUI';

type Channel = { id: string; name: string; type: string; status: string };
export default function TemplatesCenter() {
  const { t } = useLocale();
  const channels = useData<Channel[]>('/channels', []);
  const [section, setSection] = useState<'whatsapp'|'text'>('whatsapp');
  const [view,setView]=useState<'manage'|'analytics'>('manage');
  const [selected, setSelected] = useState('');
  const [query, setQuery] = useState('');
  const active = channels.data.find(c => c.id === selected && c.type === 'whatsapp');
  const whatsapp = channels.data.filter(c => c.type === 'whatsapp');
  const visible = whatsapp.filter(c => c.name.toLowerCase().includes(query.trim().toLowerCase()));
  function switchSection(next:'whatsapp'|'text') {
    if(next===section)return;
    if(active&&!window.confirm(t('تغيير القسم؟ قد تفقد التعديلات غير المحفوظة.','Change section? Unsaved changes may be lost.')))return;
    setSelected('');setView('manage');setSection(next);
  }
  return <main className="stack">
    <WorkspaceHeading title={t('مركز القوالب','Templates Center')} description={t('إدارة القوالب الرسمية والنصوص المحفوظة من مكان واحد.','Manage official templates and saved texts in one place.')} />
    <nav className={styles.tabs} aria-label={t('أقسام القوالب','Template sections')}>
      <button type="button" className="btn" aria-pressed={section==='whatsapp'} onClick={()=>switchSection('whatsapp')}><NavIcon name="whatsapp"/>{t('قوالب واتساب','WhatsApp templates')}</button>
      <button type="button" className="btn" aria-pressed={section==='text'} onClick={()=>switchSection('text')}><NavIcon name="chat"/>{t('قوالب النص والردود السريعة','Text templates and quick replies')}</button>
    </nav>
    {section==='text'?<SavedRepliesPanel/>:<>
    <section className="card stack">
      <h2>{t('حسابات واتساب','WhatsApp accounts')}</h2>
      {active ? <div><button type="button" className="btn" onClick={() => { if (window.confirm(t('العودة إلى الحسابات؟ قد تفقد التعديلات غير المحفوظة.','Return to accounts? Unsaved changes may be lost.'))) setSelected(''); }}>{t('العودة إلى الحسابات','Back to accounts')}</button> <strong>{active.name}</strong></div> :
        channels.loading ? <p role="status">{t('جارٍ تحميل الحسابات…','Loading accounts…')}</p> :
        channels.error ? <div role="alert">{channels.error} <button className="btn" onClick={() => void channels.reload()}>{t('إعادة المحاولة','Retry')}</button></div> :
        !whatsapp.length ? <div><p>{t('لا توجد حسابات واتساب. اربط حسابًا لإدارة قوالبه.','No WhatsApp accounts. Connect an account to manage its templates.')}</p><Link className="btn" href="/dashboard/channels/connect/whatsapp">{t('ربط واتساب','Connect WhatsApp')}</Link></div> :
        <><label className="field">{t('بحث الحسابات','Search accounts')}<input type="search" value={query} onChange={e => setQuery(e.target.value)} /></label>
        <div className={styles.accountGrid}>{visible.map(c => <button key={c.id} type="button" className="btn" onClick={() => {setView('manage');setSelected(c.id)}}><NavIcon name="whatsapp"/> {c.name}</button>)}</div>
        {!visible.length && <p>{t('لا توجد نتائج مطابقة','No matching accounts')}</p>}</>}
    </section>
    {active && <><nav className={styles.tabs} aria-label={t('عرض الحساب','Account view')}><button type="button" className="btn" aria-pressed={view==='manage'} onClick={()=>setView('manage')}><NavIcon name="templates"/>{t('إدارة القوالب','Manage templates')}</button><button type="button" className="btn" aria-pressed={view==='analytics'} onClick={()=>{if(view==='analytics'||window.confirm(t('عرض التقارير؟ قد تفقد تعديلات غير محفوظة.','View reports? Unsaved changes may be lost.')))setView('analytics')}}><NavIcon name="reports"/>{t('الإحصائيات','Analytics')}</button></nav>{view==='manage'?<TemplatesPanel key={active.id} params={{id:active.id}} embedded />:<TemplateAnalytics key={active.id} channelId={active.id}/>}</>}
    </>}
  </main>;
}
