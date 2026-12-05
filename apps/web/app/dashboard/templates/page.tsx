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
import { Button, ConfirmDialog, FieldSelect, Feedback, LoadingState, WorkspaceHeading } from '../../../components/product/ProductUI';

type Channel = { id: string; name: string; type: string; status: string };
type Destination = {section:'whatsapp'|'text';selected:string;view:'manage'|'analytics'};
export default function TemplatesCenter() {
  const { t } = useLocale();
  const channels = useData<Channel[]>('/channels', []);
  const [section,setSection]=useState<'whatsapp'|'text'>('whatsapp');
  const [view,setView]=useState<'manage'|'analytics'>('manage');
  const [selected,setSelected]=useState('');
  const [editorDirty, setEditorDirty] = useState(false);
  const [pending,setPending]=useState<Destination|null>(null);
  const whatsapp=channels.data.filter(c=>c.type==='whatsapp');
  const active=whatsapp.find(c=>c.id===selected);
  function apply(next:Destination){
    setEditorDirty(false);
    setSection(next.section);setSelected(next.selected);setView(next.view);
  }
  function navigate(next:Destination){
    if(next.section===section&&next.selected===selected&&next.view===view)return;
    if(editorDirty)setPending(next);
    else apply(next);
  }
  return <main className={styles.center}>
    <div className={styles.centerHeading}>
      <WorkspaceHeading title={t('مركز القوالب','Templates Center')} />
      <nav className={styles.sectionSwitch} aria-label={t('أقسام القوالب','Template sections')}>
        <Button type="button" aria-pressed={section==='whatsapp'} onClick={()=>{if(section!=='whatsapp')navigate({section:'whatsapp',selected:'',view:'manage'});}}><NavIcon name="whatsapp"/>{t('قوالب واتساب','WhatsApp templates')}</Button>
        <Button type="button" aria-pressed={section==='text'} onClick={()=>{if(section!=='text')navigate({section:'text',selected:'',view:'manage'});}}><NavIcon name="chat"/>{t('النصوص والردود السريعة','Text & quick replies')}</Button>
      </nav>
    </div>
    {section==='text'?<SavedRepliesPanel/>:<>
      <div className={styles.accountToolbar}>
        <div className={styles.accountControl}>
          <NavIcon name="whatsapp"/>
          <label htmlFor="template-account">{t('الحساب','Account')}</label>
          <FieldSelect id="template-account" value={active?.id??''} disabled={channels.loading||!!channels.error} onChange={e=>navigate({section:'whatsapp',selected:e.target.value,view:'manage'})}>
            <option value="">{channels.loading?t('جارٍ التحميل…','Loading…'):t('اختر حساب واتساب','Select WhatsApp account')}</option>
            {whatsapp.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
          </FieldSelect>
        </div>
        {active&&<nav className={styles.viewSwitch} aria-label={t('عرض الحساب','Account view')}>
          <Button type="button" aria-pressed={view==='manage'} onClick={()=>navigate({section:'whatsapp',selected:active.id,view:'manage'})}><NavIcon name="templates"/>{t('إدارة القوالب','Manage templates')}</Button>
          <Button type="button" aria-pressed={view==='analytics'} onClick={()=>navigate({section:'whatsapp',selected:active.id,view:'analytics'})}><NavIcon name="reports"/>{t('الإحصائيات','Analytics')}</Button>
        </nav>}
        {!channels.loading&&!channels.error&&!whatsapp.length&&<Link className="btn btn-primary" href="/dashboard/channels/connect/whatsapp">{t('ربط واتساب','Connect WhatsApp')}</Link>}
      </div>
      {channels.error?<Feedback error>{channels.error} <Button type="button" onClick={()=>void channels.reload()}>{t('إعادة المحاولة','Retry')}</Button></Feedback>:channels.loading&&!active?<LoadingState>{t('جارٍ تحميل الحسابات…','Loading accounts…')}</LoadingState>:!whatsapp.length?<Feedback>{t('لا توجد حسابات واتساب. اربط حسابًا لإدارة قوالبه.','No WhatsApp accounts. Connect an account to manage its templates.')}</Feedback>:!active?<p className={styles.accountHint}>{t('اختر الحساب لعرض قوالبه وإحصائياته.','Select an account to view its templates and analytics.')}</p>:null}
      {active&&(view==='manage'?<TemplatesPanel key={active.id} params={{id:active.id}} embedded onEditorDirtyChange={setEditorDirty}/>:<TemplateAnalytics key={active.id} channelId={active.id}/>)}
    </>}
    {pending&&<ConfirmDialog open title={t('تغيير العرض','Change view')} confirmLabel={t('متابعة','Continue')} onClose={()=>setPending(null)} onConfirm={()=>{const next=pending;setPending(null);apply(next);}}>
      {t('قد تفقد التعديلات غير المحفوظة عند تغيير العرض.','Changing views may discard unsaved changes.')}
    </ConfirmDialog>}
  </main>;
}
