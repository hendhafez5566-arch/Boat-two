'use client';
import Link from 'next/link';
import styles from '../../../../components/workspace/settings-hub.module.css';
import {useRef,useState} from 'react';
import {api,apiBlob} from '../../../../lib/api';
import {useLocale} from '../../../../components/product/locale';
import {useData} from '../../../../components/business/useData';
import {useTransientNotice} from '../../../../components/product/useTransientNotice';
import {NavIcon} from '../../../../components/product/NavIcon';
import { Button, LoadingState, SearchInput, WorkspaceHeading, ConfirmDialog } from '../../../../components/product/ProductUI';
type Attachment={name:string;original_name:string;mime:string;size:number;deleted_at:string|null;revoked_at:string|null;created_at:string};
export default function Attachments(){
 const {t,language}=useLocale();
 const workspace=useData<{role:string}>('/workspace',{role:''});
 const manager=!workspace.error&&['owner','admin'].includes(workspace.data.role);
 const [query,setQuery]=useState(''),[state,setState]=useState('all'),[size,setSize]=useState(25),[cursors,setCursors]=useState<string[]>([]);
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 const lock=useRef(false),input=useRef<HTMLInputElement>(null);
 const [confirmation,setConfirmation]=useState<{file:Attachment;action:'delete'|'revoke'|'restore'}|null>(null);
 const params=new URLSearchParams({q:query,state,limit:String(size)});if(cursors.length)params.set('after',cursors[cursors.length-1]);
 const path=manager?'/uploads?'+params:null;
 const list=useData<{items:Attachment[];total:number;nextAfter:string|null}>(path,{items:[],total:0,nextAfter:null});
 const ready=manager&&list.loadedPath===path&&!list.loading&&!list.error;
 const items=ready?list.data.items:[];
 useTransientNotice(notice,()=>setNotice(''));
 async function mutate(work:()=>Promise<unknown>,success:string){
  if(lock.current)return;lock.current=true;setBusy(true);setError('');setNotice('');
  try{await work();setNotice(success);if(cursors.length)setCursors([]);else await list.reload();}
  catch(cause){const e=cause as Error & {details?:{code?:string}};setError(e.details?.code==='ATTACHMENT_IN_USE'?t('المرفق مرتبط ببيانات محفوظة. يمكنك إيقاف رابطه بدل حذفه.','This attachment is referenced by saved data. You can revoke its link instead.'):e.message);}
  finally{lock.current=false;setBusy(false);}
 }
 function change(file:Attachment,action:'delete'|'revoke'|'restore',confirmed=false){
  if(lock.current||!manager||!ready)return;
  if(!confirmed){setConfirmation({file,action});return;}

  void mutate(()=>api('/uploads/'+file.name+(action==='delete'?'':'/'+action),{method:action==='delete'?'DELETE':'POST',...(action==='revoke'?{body:JSON.stringify({confirm:true})}:{})}),t('تم تحديث المرفق.','Attachment updated.'));
 }
 async function download(file:Attachment){if(lock.current)return;lock.current=true;setBusy(true);setError('');try{const blob=await apiBlob('/uploads/'+file.name+'/content'),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=file.original_name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(cause){setError((cause as Error).message);}finally{lock.current=false;setBusy(false);}}
 const back=<Link className="btn" href="/dashboard/settings">{t('رجوع للإعدادات','Back to settings')}</Link>;
 return <main className={`stack ${styles.workbench}`} data-workbench="attachments">
 {confirmation&&<ConfirmDialog open danger={confirmation.action!=='restore'} title={confirmation.action==='delete'?t('حذف المرفق','Delete attachment'):confirmation.action==='revoke'?t('إيقاف الرابط','Revoke link'):t('استعادة المرفق','Restore attachment')} confirmLabel={t('تأكيد الإجراء','Confirm action')} onClose={()=>setConfirmation(null)} onConfirm={()=>{const selected=confirmation;setConfirmation(null);if(items.some(file=>file.name===selected.file.name&&file.deleted_at===selected.file.deleted_at&&file.revoked_at===selected.file.revoked_at))change(selected.file,selected.action,true);}}>
 <strong>{confirmation.file.original_name}</strong><p>{confirmation.action==='revoke'?t('ستتوقف طلبات التنزيل العامة الجديدة حتى استعادة الرابط.','New public downloads stop until the link is restored.'):confirmation.action==='delete'?t('يمكن استعادة المرفق المحذوف لاحقًا.','The deleted attachment can be restored later.'):t('سيصبح رابط المرفق متاحًا مجددًا.','The attachment link will be available again.')}</p></ConfirmDialog>}
 <WorkspaceHeading title={t('إدارة المرفقات','Attachment management')} description={t('إدارة مشاركة الملفات واستعادتها.','Manage file sharing and recovery.')} actions={<>{back}{manager&&<Button variant="primary" disabled={busy} onClick={()=>input.current?.click()}><NavIcon name="plus"/>{t('رفع مرفق','Upload attachment')}</Button>}</>}/>
 {workspace.loading?<p role="status">{t('جارٍ التحقق من الصلاحيات…','Checking access…')}</p>:workspace.error?<p role="alert" className="notice error">{workspace.error} <Button  onClick={()=>void workspace.reload()}>{t('إعادة المحاولة','Retry')}</Button></p>:!manager?<p role="alert" className="notice error">{t('تحتاج صلاحية مالك أو مدير لإدارة المرفقات.','Owner or manager access is required to manage attachments.')}</p>:<>
 <input ref={input} type="file" hidden disabled={busy} aria-label={t('رفع مرفق','Upload attachment')} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;if(file.size>10*1024*1024){setError(t('الحد الأقصى للملف 10 ميجابايت.','Maximum file size is 10 MB.'));return;}const form=new FormData();form.append('file',file);void mutate(()=>api('/uploads',{method:'POST',body:form}),t('تم رفع المرفق.','Attachment uploaded.'));}}/>
 <p className="notice">{t('الحذف قابل للاسترجاع. المرفقات المرتبطة ببيانات محفوظة محمية من الحذف، وإيقاف الرابط لا يسترجع النسخ المنزلة سابقًا.','Deletion is recoverable. Referenced files cannot be deleted, and revoking a link cannot recall previously downloaded copies.')}</p>
 {(error||list.error)&&<p className="notice error" role="alert">{error||list.error} {list.error&&<Button  onClick={()=>void list.reload()}>{t('إعادة المحاولة','Retry')}</Button>}</p>}{notice&&<p className="notice" role="status">{notice}</p>}
 <section className="card stack">
 <div className="workbench-toolbar"><SearchInput maxLength={200} disabled={busy} value={query} onChange={e=>{setQuery(e.target.value);setCursors([]);}} placeholder={t('بحث في جميع المرفقات','Search all attachments')} aria-label={t('بحث المرفقات','Search attachments')}/><select disabled={busy} value={state} onChange={e=>{setState(e.target.value);setCursors([]);}} aria-label={t('حالة الملف','File status')}><option value="all">{t('كل الحالات','All states')}</option><option value="active">{t('نشط','Active')}</option><option value="revoked">{t('موقوف','Revoked')}</option><option value="deleted">{t('محذوف','Deleted')}</option></select><Button  disabled={busy} onClick={()=>{setQuery('');setState('all');setCursors([]);}}>{t('مسح الفلاتر','Clear filters')}</Button><Button  disabled={busy||list.loading} onClick={()=>void list.reload()}>{t('تحديث','Refresh')}</Button></div>
 {!ready&&!list.error&&<LoadingState>{t('جارٍ التحميل…','Loading…')}</LoadingState>}
 {ready&&!items.length&&<p className="empty">{t('لا توجد مرفقات مطابقة.','No matching attachments.')}</p>}
 <div className="table-wrap"><table className="product-table"><thead><tr><th>{t('الملف','File')}</th><th>{t('الحجم','Size')}</th><th>{t('التاريخ','Date')}</th><th>{t('الحالة','Status')}</th><th>{t('الإجراءات','Actions')}</th></tr></thead><tbody>{items.map(file=><tr key={file.name} aria-label={file.original_name}><td style={{overflowWrap:'anywhere'}}><strong>{file.original_name}</strong><div className="muted"><bdi>{file.mime}</bdi></div></td><td>{Math.ceil(file.size/1024)} KB</td><td>{new Date(file.created_at).toLocaleDateString(language)}</td><td><span className="workbench-state" data-active={!file.deleted_at&&!file.revoked_at}>{file.deleted_at?t('محذوف قابل للاسترجاع','Recoverably deleted'):file.revoked_at?t('الرابط موقوف','Link revoked'):t('نشط','Active')}</span></td><td><div className="form-actions"><Button  disabled={busy||!!file.deleted_at} onClick={()=>void download(file)}><NavIcon name="export"/>{t('تنزيل مصرح','Authorized download')}</Button>{file.deleted_at||file.revoked_at?<Button  disabled={busy} onClick={()=>change(file,'restore')}><NavIcon name="undo"/>{t('استعادة وإتاحة الرابط','Restore and enable link')}</Button>:<><Button  disabled={busy} onClick={()=>change(file,'revoke')}><NavIcon name="blocked"/>{t('إيقاف الرابط','Revoke link')}</Button><Button variant="danger" disabled={busy} onClick={()=>change(file,'delete')}><NavIcon name="trash"/>{t('حذف غير المستخدم','Delete unused')}</Button></>}</div></td></tr>)}</tbody></table></div>
 <div className="form-actions"><label>{t('عدد الصفوف','Rows per page')} <select disabled={busy} value={size} onChange={e=>{setSize(Number(e.target.value));setCursors([]);}}>{[10,25,50,100].map(n=><option key={n}>{n}</option>)}</select></label><span aria-live="polite">{ready?list.data.total:'…'} {t('نتيجة','results')}</span><Button  disabled={busy||!ready||!cursors.length} onClick={()=>setCursors(c=>c.slice(0,-1))}>{t('السابق','Previous')}</Button><span>{cursors.length+1}</span><Button  disabled={busy||!ready||!list.data.nextAfter} onClick={()=>{if(list.data.nextAfter)setCursors(c=>[...c,list.data.nextAfter!]);}}>{t('التالي','Next')}</Button></div>
 </section></>}
 </main>;
}
