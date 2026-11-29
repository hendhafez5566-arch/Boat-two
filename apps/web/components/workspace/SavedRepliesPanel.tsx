'use client';
import { useRef, useState } from 'react';
import { api } from '../../lib/api';
import { useData } from '../business/useData';
import { download } from '../business/csv';
import { useLocale } from '../product/locale';
import { NavIcon } from '../product/NavIcon';
import { Button, Dialog, EmptyState, Feedback } from '../product/ProductUI';
import styles from './templates-center.module.css';

export type SavedReply = { id: string; shortcut: string; title: string; content: string };
const blank = { shortcut: '', title: '', content: '' };
export function SavedRepliesPanel() {
  const { t, language } = useLocale();
  const rows = useData<SavedReply[]>('/canned-replies', []);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('recent');
  const [draft, setDraft] = useState<typeof blank | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<SavedReply | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const original = useRef(blank);
  const filtered = rows.data.filter(r => [r.shortcut,r.title,r.content].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  if (sort !== 'recent') {
    const field = sort === 'shortcut' ? 'shortcut' : 'title';
    filtered.sort((a, b) => a[field].localeCompare(b[field], language, { numeric: true }));
  }
  function open(row?: SavedReply, copy = false) {
    setError(''); setNotice(''); setEditing(copy ? null : row?.id ?? null);
    const next = row ? { shortcut: copy ? '' : row.shortcut, title: row.title, content: row.content } : { ...blank };
    original.current = next;
    setDraft(next);
  }
  async function importReply(file: File) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      if (file.size > 64 * 1024) throw new Error('File too large');
      const value: unknown = JSON.parse(await file.text());
      if (!value || typeof value !== 'object') throw new Error('Invalid file');
      const { type, version, shortcut, title, content } = value as Record<string, unknown>;
      if (type !== 'bot-two-saved-reply' || version !== 1
        || typeof shortcut !== 'string' || !/^[\p{L}\p{N}_-]{1,30}$/u.test(shortcut)
        || typeof title !== 'string' || !title.trim() || title.length > 80
        || typeof content !== 'string' || !content.trim() || content.length > 4000) {
        throw new Error('Invalid reply');
      }
      setEditing(null);
      setDraft({ shortcut, title, content });
      original.current = blank;
    } catch {
      setError(t('تعذّر استيراد الملف. اختر ملف JSON لرد محفوظ من Bot Two بحجم لا يزيد عن ٦٤ كيلوبايت.',
        'Import failed. Choose a Bot Two saved reply JSON file up to 64 KB.'));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function exportReply({ shortcut, title, content }: SavedReply) {
    download('bot-two-saved-reply.json', JSON.stringify({
      type: 'bot-two-saved-reply', version: 1, shortcut, title, content,
    }, null, 2), 'application/json;charset=utf-8');
  }

  function close() {
    if (lock.current) return;
    const dirty = draft && (
      draft.shortcut !== original.current.shortcut
      || draft.title !== original.current.title
      || draft.content !== original.current.content
    );
    if (dirty && !window.confirm(t('إغلاق محرر الرد؟ لن تُحفظ التعديلات غير المحفوظة.','Close the reply editor? Unsaved changes will be lost.'))) return;
    setDraft(null); setError('');
  }
  async function mutate() {
    if(lock.current || (!draft && !removing)) return;
    lock.current = true; setBusy(true); setError(''); setNotice('');
    try {
      if(removing) {
        await api('/canned-replies/'+removing.id,{method:'DELETE'});
        setRemoving(null); setNotice(t('تم حذف الرد.','Reply deleted.'));
      } else if(draft) {
        await api('/canned-replies'+(editing?'/'+editing:''),{method:editing?'PATCH':'POST',body:JSON.stringify({shortcut:draft.shortcut.trim(),title:draft.title.trim(),content:draft.content.trim()})});
        setDraft(null); setNotice(t('تم حفظ الرد.','Reply saved.'));
      }
      await rows.reload();
    } catch(e) { setError((e as Error).message); }
    finally { lock.current=false; setBusy(false); }
  }
  return <section className="card stack">
    <header className={styles.heading}><div><h2><NavIcon name="chat"/> {t('الردود السريعة وقوالب النص','Quick replies and text templates')}</h2><p>{t('رسائل محفوظة مشتركة مع صندوق الوارد والحملات النصية. لا تستبدل موافقة واتساب أو شروط الإرسال الخاصة بالقناة.','Saved messages shared with the inbox and text campaigns. They do not replace WhatsApp approval or channel delivery requirements.')}</p></div><div className={styles.actions}>
      <Button variant="primary" disabled={busy} onClick={() => open()}><NavIcon name="plus" />{t('رد جديد', 'New reply')}</Button>
      <label className={styles.replyImport}>
        <span>{t('استيراد رد JSON', 'Import JSON reply')}</span>
        <input type="file" accept=".json,application/json" disabled={busy} onChange={e => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (file) void importReply(file);
        }} />
      </label>
    </div></header>
    {notice && <Feedback>{notice}</Feedback>}
    {error && !draft && !removing && <Feedback error>{error}</Feedback>}
    {rows.error && <Feedback error>{rows.error} <Button onClick={()=>void rows.reload()}>{t('إعادة المحاولة','Retry')}</Button></Feedback>}
    <div className={styles.filters}>
      <label className="field">{t('البحث في الردود', 'Search replies')}
        <input type="search" value={query} onChange={e => setQuery(e.target.value)} />
      </label>
      <label className="field">{t('الترتيب', 'Sort')}
        <select value={sort} onChange={e => setSort(e.target.value)}>
          <option value="recent">{t('الترتيب الافتراضي', 'Default order')}</option>
          <option value="title">{t('العنوان', 'Title')}</option>
          <option value="shortcut">{t('الاختصار', 'Shortcut')}</option>
        </select>
      </label>
    </div>
    {rows.loading ? <p role="status">{t('جارٍ التحميل…','Loading…')}</p> : !rows.error && !filtered.length ? <EmptyState icon="chat" title={t('لا توجد ردود مطابقة','No matching replies')} /> : <div className={styles.replyGrid}>{filtered.map(row=><article key={row.id} className={styles.reply}>
      <h3>{row.title}</h3><small dir="ltr">/{row.shortcut}</small><p dir="auto">{row.content}</p>
      <div className={styles.actions}><Button onClick={() => exportReply(row)}><NavIcon name="download" />{t('تصدير', 'Export')}</Button><Button disabled={busy} onClick={()=>open(row)}><NavIcon name="edit"/>{t('تعديل','Edit')}</Button><Button disabled={busy} onClick={()=>open(row,true)}><NavIcon name="copy"/>{t('نسخ','Duplicate')}</Button><Button variant="danger" disabled={busy} onClick={()=>{setError('');setRemoving(row)}}><NavIcon name="trash"/>{t('حذف','Delete')}</Button></div>
    </article>)}</div>}
    <Dialog open={!!draft} title={editing?t('تعديل الرد','Edit reply'):t('رد جديد','New reply')} onClose={close} className={styles.replyDialog}>
      {draft && <form className="stack" onSubmit={e=>{e.preventDefault();void mutate()}}>
        {error&&<Feedback error>{error}</Feedback>}
        <label className="field">{t('الاختصار بدون /','Shortcut without /')}<input required maxLength={30} value={draft.shortcut} onChange={e=>setDraft({...draft,shortcut:e.target.value})}/></label>
        <label className="field">{t('العنوان','Title')}<input required maxLength={80} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
        <label className="field">{t('نص الرسالة','Message text')}<textarea dir="auto" required maxLength={4000} rows={6} value={draft.content} onChange={e=>setDraft({...draft,content:e.target.value})}/></label>
        <small>{draft.content.length}/4000</small><div className={styles.preview}><strong>{t('معاينة النص','Text preview')}</strong><p dir="auto">{draft.content||t('اكتب الرسالة أولًا','Enter a message first')}</p></div>
        <div className={styles.actions}><Button type="submit" variant="primary" busy={busy} disabled={!/^[\p{L}\p{N}_-]{1,30}$/u.test(draft.shortcut.trim())||!draft.title.trim()||!draft.content.trim()}>{t('حفظ','Save')}</Button><Button type="button" disabled={busy} onClick={close}>{t('إلغاء','Cancel')}</Button></div>
      </form>}
    </Dialog>
    <Dialog open={!!removing} title={t('حذف الرد','Delete reply')} onClose={()=>{if(!lock.current){setRemoving(null);setError('')}}}>
      {removing&&<div className="stack"><p>{t('حذف الرد المحفوظ نهائيًا؟','Permanently delete this saved reply?')} <bdi>{removing.title}</bdi></p>{error&&<Feedback error>{error}</Feedback>}<div className={styles.actions}><Button variant="danger" busy={busy} onClick={()=>void mutate()}>{t('حذف','Delete')}</Button><Button disabled={busy} onClick={()=>{setRemoving(null);setError('')}}>{t('إلغاء','Cancel')}</Button></div></div>}
    </Dialog>
  </section>;
}
