'use client';
import { WorkspaceHeading } from '../product/ProductUI';
import Link from 'next/link';
import styles from './ai-workspace.module.css';
import { KnowledgeRetention } from '../business/KnowledgeRetention';
import { useEffect,useRef, useState } from 'react';
import { KnowledgeJobs } from '../business/KnowledgeJobs';
import { KnowledgeSourceEditor, Source } from '../business/KnowledgeSourceEditor';
import { useData } from '../business/useData';
import { api } from '../../lib/api';
import { useLocale } from '../product/locale';
export default function Knowledge() {
  const { t, language } = useLocale();
  const displayNumber = new Intl.NumberFormat(language === 'ar' ? 'ar-EG' : 'en');
  const [tab, setTab] = useState<'text' | 'faq' | 'url' | 'file'>('text'),
    [faq, setFaq] = useState([{ question: '', answer: '' }]),
    [error, setError] = useState(''),
    [feedback, setFeedback] = useState(''),
    [busy, setBusy] = useState(false),

    [editing, setEditing] = useState<string | null>(null),
    [showArchived, setShowArchived] = useState(false),
    [query, setQuery] = useState(''),
    [createOpen, setCreateOpen] = useState(false);
  const [sourceStatus,setSourceStatus]=useState('all');
  const [reviewQuery,setReviewQuery]=useState(''),[reviewResults,setReviewResults]=useState<{id:string;title:string;status:string;excerpt:string}[]|null>(null),[reviewBusy,setReviewBusy]=useState(false),[reviewError,setReviewError]=useState('');
  const reviewLock=useRef(false);
  const [page,setPage]=useState(1),[sourceType,setSourceType]=useState('');
  const path='/ai/knowledge/index?'+new URLSearchParams({q:query,status:sourceStatus,archived:String(showArchived),page:String(page),limit:'12',...(sourceType?{type:sourceType}:{})});
  const index=useData<{items:Source[];total:number;summary:{total:number;ready:number;processing:number;running:number}}>(path,{items:[],total:0,summary:{total:0,ready:0,processing:0,running:0}});
  const workspace=useData<{role:string}>('/workspace',{role:''});
  const canManage=workspace.data.role==='owner'||workspace.data.role==='admin';
  const ready=index.loadedPath===path&&!index.error;
  const loading=!ready&&!index.error;
  const items=ready?index.data.items:[];
  const pages=Math.max(1,Math.ceil(index.data.total/12));
  const lock=useRef(false),editorState=useRef({dirty:false,busy:false});
  const [createDirty,setCreateDirty]=useState(false);
  const [menu,setMenu]=useState<string|null>(null);
  const formRef=useRef<HTMLFormElement>(null);
  const canLeave=()=>!lock.current&&!editorState.current.busy&&(!(createDirty||editorState.current.dirty)||window.confirm(t('تجاهل تغييرات المعرفة غير المحفوظة؟','Discard unsaved knowledge changes?')));
  useEffect(()=>{setPage(1);setMenu(null);},[query,sourceStatus,sourceType,showArchived]);
  useEffect(()=>{if(ready&&page>pages)setPage(pages);},[ready,page,pages]);
  useEffect(()=>{if(!feedback)return;const timer=setTimeout(()=>setFeedback(''),4000);return()=>clearTimeout(timer);},[feedback]);
  useEffect(()=>{const close=(e:MouseEvent)=>{if(!(e.target as Element)?.closest?.('[data-source-menu]'))setMenu(null);};const key=(e:KeyboardEvent)=>{if(e.key==='Escape')setMenu(null);};document.addEventListener('click',close);document.addEventListener('keydown',key);return()=>{document.removeEventListener('click',close);document.removeEventListener('keydown',key);};},[]);
  useEffect(()=>{const unload=(e:BeforeUnloadEvent)=>{if(createDirty||lock.current||editorState.current.dirty||editorState.current.busy){e.preventDefault();e.returnValue='';}};const click=(e:MouseEvent)=>{if(e.button!==0||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey)return;const a=(e.target as Element)?.closest?.('a[href]') as HTMLAnchorElement|null;if(!a||a.download||a.target==='_blank'||a.href===location.href)return;if(!canLeave()){e.preventDefault();e.stopPropagation();}};window.addEventListener('beforeunload',unload);document.addEventListener('click',click,true);return()=>{window.removeEventListener('beforeunload',unload);document.removeEventListener('click',click,true);};},[createDirty,t]);
  function switchTab(type:typeof tab){if(type===tab)return;if(!canLeave())return;formRef.current?.reset();setFaq([{question:'',answer:''}]);setCreateDirty(false);setTab(type);}
  function openEditor(id:string){if(editing===id)return;if(!canLeave())return;formRef.current?.reset();setFaq([{question:'',answer:''}]);setCreateDirty(false);setCreateOpen(false);editorState.current={dirty:false,busy:false};setEditing(id);}
  function openAddSource(type?: typeof tab) {
    if(editing){if(!canLeave())return;editorState.current={dirty:false,busy:false};setEditing(null);}
    if(type&&type!==tab){if(!canLeave())return;formRef.current?.reset();setFaq([{question:'',answer:''}]);setCreateDirty(false);setTab(type);}
    setCreateOpen(true);
    window.setTimeout(() => document.getElementById('knowledge-editor')?.scrollIntoView({
      behavior: 'smooth', block: 'start',
    }), 0);
  }
  async function load(){await index.reload();}
  useEffect(()=>{if(!index.data.summary.running)return;const timer=setTimeout(()=>void index.reload(),3000);return()=>clearTimeout(timer);},[index.data,path]);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      f = new FormData(form);
    if(lock.current||!canManage)return;
    if(tab==='file'){const file=f.get('file');if(!(file instanceof File)||!file.size||file.size>5*1024*1024||!/[.](txt|md|csv|pdf|docx)$/i.test(file.name)){setError(t('اختر ملفًا مدعومًا حتى 5MB.','Choose a supported file up to 5MB.'));return;}}
    if(tab==='faq'&&faq.some(x=>!x.question.trim()||!x.answer.trim())){setError(t('أكمل كل الأسئلة والإجابات.','Complete every question and answer.'));return;}
    lock.current=true;setBusy(true);
    setError('');
    setFeedback('');
    try {
      if (tab === 'file') await api('/ai/knowledge/upload', { method: 'POST', body: f });
      else
        await api('/ai/knowledge', {
          method: 'POST',
          body: JSON.stringify(
            tab === 'text'
              ? { type: tab, title: f.get('title'), content: f.get('content') }
              : tab === 'faq'
                ? { type: tab, title: f.get('title'), items: faq }
                : { type: tab, url: f.get('url'), title: f.get('title') || undefined },
          ),
        });
      form.reset();setCreateDirty(false);
      setFaq([{ question: '', answer: '' }]);
      setFeedback(t(
        'تم حفظ المصدر. راجع بطاقته لمعرفة حالة الفهرسة.',
        'Source saved. Check its card for indexing status.',
      ));
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current=false;setBusy(false);
    }
  }
  async function act(path: string, method = 'POST', body?: unknown) {
    if(lock.current||!canManage||editorState.current.busy)return;
    if(editing&&path.startsWith('/ai/knowledge/'+editing)&&(method==='DELETE'||path.endsWith('/archive')||path.endsWith('/reindex'))){if(!canLeave())return;setEditing(null);editorState.current={dirty:false,busy:false};}
    lock.current=true;setBusy(true);setMenu(null);
    setError('');
    setFeedback('');
    try {
      await api(path, { method, body: body ? JSON.stringify(body) : undefined });
      await load();setFeedback(t('تم تنفيذ الإجراء.','Action completed.'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current=false;setBusy(false);
    }
  }
  const statuses: Record<string, string> = {
    pending: t('في الانتظار', 'Pending'),
    processing: t('جارٍ المعالجة', 'Processing'),
    ready: t('جاهز', 'Ready'),
    failed: t('فشل', 'Failed'),
    blocked: t('بانتظار تفعيل المعالجة', 'Processing blocked'),
    canceled: t('ملغى', 'Canceled'),
  };
  const types: Record<string, string> = {
    text: t('نص', 'Text'),
    faq: t('أسئلة وأجوبة', 'FAQ'),
    url: t('صفحة ويب', 'Web page'),
    file: t('ملف', 'File'),
  };
  const filtered=items;
  return (
    <section className={"stack "+styles.knowledgeProfessional} aria-busy={busy}>
      <div className={styles.intro}>
        <div className={styles.introText}>
          <WorkspaceHeading
            title={t('قاعدة المعرفة', 'Knowledge Base')}
            description={t(
              'ضيف معلومات شركتك مرة واحدة، والمساعد يستعين بالمصادر اللي تختارها له.',
              'Add your company knowledge and choose which sources each AI assistant may use.',
            )}
          />
        </div>
        {canManage && (
          <button type="button" className="btn btn-primary" onClick={() => openAddSource()}>
            + {t('إضافة معلومات', 'Add knowledge')}
          </button>
        )}
      </div>
      {canManage&&<details className={styles.guide}><summary>{t('مراجعة النصوص بالكلمات المفتاحية','Local keyword review')}</summary><form className="stack" onSubmit={async e=>{e.preventDefault();if(reviewLock.current||!reviewQuery.trim())return;reviewLock.current=true;setReviewBusy(true);setReviewError('');setReviewResults(null);try{setReviewResults(await api('/ai/knowledge/review-keywords',{method:'POST',body:JSON.stringify({question:reviewQuery.trim()})}));}catch(e){setReviewError((e as Error).message);}finally{reviewLock.current=false;setReviewBusy(false);}}}><p className="muted">{t('بحث في النصوص المحفوظة للمراجعة الإدارية فقط، دون استدعاء مزود ذكاء اصطناعي. ليس اختبارًا للإجابات الدلالية.','Review saved text without calling an AI provider. This is not a semantic answer test.')}</p><label className="field">{t('الكلمات المفتاحية','Keywords')}<input value={reviewQuery} disabled={reviewBusy} maxLength={1000} required onChange={e=>{setReviewQuery(e.target.value);setReviewResults(null);}}/></label><button className="btn" disabled={reviewBusy||!reviewQuery.trim()}>{t('بحث محلي','Search locally')}</button>{reviewError&&<p role="alert" className="notice error">{reviewError}</p>}{reviewResults&&<div aria-live="polite">{reviewResults.length?reviewResults.map(r=><article key={r.id} className="card"><strong>{r.title}</strong><small> · {r.status}</small><p>{r.excerpt}</p></article>):<p>{t('لا توجد نتائج مطابقة','No matching text')}</p>}</div>}</form></details>}
      <details className={styles.guide} aria-label={t('كيف تعمل قاعدة المعرفة', 'How knowledge works')}><summary>{t('دليل إعداد المعرفة','Knowledge setup guide')}</summary>
        <div className={styles.guideHead}>
          <strong>{t('إزاي المساعد بيتعلم معلومات شركتك؟', 'How your assistant uses company knowledge')}</strong>
          <span>{t('3 خطوات بسيطة', 'Three simple steps')}</span>
        </div>
        <div className={styles.steps}>
          <button className={styles.step} type="button" onClick={() => openAddSource('faq')} disabled={!canManage}>
            <span className={styles.stepNumber}>1</span>
            <span><strong>{t('ضيف معلومات أو أسئلة شائعة', 'Add information or FAQs')}</strong>
              <small>{t('الأسعار والسياسات والخدمات', 'Services, policies and prices')}</small></span>
          </button>
          <div className={styles.step}>
            <span className={styles.stepNumber}>2</span>
            <span><strong>{t('انتظر حالة «جاهز»', 'Wait for “Ready”')}</strong>
              <small>{t('بعد معالجة المصدر وفهرسته', 'Once the source is processed and indexed')}</small></span>
          </div>
          <Link className={styles.step} href="/dashboard/agents">
            <span className={styles.stepNumber}>3</span>
            <span><strong>{t('اربط المصدر بالمساعد', 'Assign it to an assistant')}</strong>
              <small>{t('المعلومات مش بتتربط تلقائيًا', 'Sources are not assigned automatically')}</small></span>
          </Link>
        </div>
      </details>
      <div className={styles.stats} aria-label={t('حالة المعلومات', 'Knowledge summary')}>
        <div><strong>{ready?displayNumber.format(index.data.summary.total):loading?'…':'—'}</strong><span>{t('إجمالي المصادر', 'Total sources')}</span></div>
        <div><strong>{ready?displayNumber.format(index.data.summary.ready):loading?'…':'—'}</strong><span>{t('جاهزة للاستخدام', 'Ready to use')}</span></div>
        <div><strong>{ready?displayNumber.format(index.data.summary.processing):loading?'…':'—'}</strong><span>{t('تحت المعالجة أو الانتظار', 'Pending or processing')}</span></div>
      </div>
      <p className={styles.safetyNote} role="note">
        {t(
          'لاستخدام مصدر جاهز، اختره في إعدادات المساعد وفعّل تشغيل الذكاء الاصطناعي.',
          'To use a ready source, select it in the assistant settings and enable AI generation.',
        )}
      </p>
      {(error||index.error||workspace.error) && (
        <p role="alert" className="notice error">
          {error||index.error||workspace.error} {(index.error||workspace.error)&&<button className="btn" onClick={()=>void Promise.all([index.reload(),workspace.reload()])}>{t('إعادة المحاولة','Retry')}</button>}
        </p>
      )}
      {feedback && <p role="status" className="notice">{feedback}</p>}
      {canManage && (
        <>
          <details
            id="knowledge-editor"
            className={styles.createDetails}
            open={createOpen}
            onToggle={(event) => setCreateOpen(event.currentTarget.open)}
          >
            <summary>{t('أضف معلومات جديدة للمساعد', 'Add a knowledge source')}</summary>
            <form ref={formRef} className="stack" onSubmit={submit} onChange={()=>setCreateDirty(true)}>
              <fieldset disabled={busy} className="knowledge-fields">
              <div className="field">
                <strong>{t('اختار طريقة إضافة المعلومة', 'Choose how to add knowledge')}</strong>
                <div className={styles.typePicker} role="group" aria-label={t('نوع المصدر', 'Source type')}>
                  {Object.entries(types).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={tab === key ? styles.typeSelected : styles.typeOption}
                      aria-pressed={tab === key}
                      onClick={() => switchTab(key as typeof tab)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <small className={styles.helper}>
                  {tab === 'text'
                    ? t('مناسب لتفاصيل الخدمات والسياسات المكتوبة.', 'Best for written service details and policies.')
                    : tab === 'faq'
                      ? t('مناسب لأسئلة العملاء المتكررة وإجاباتها.', 'Best for frequently asked customer questions.')
                      : tab === 'url'
                        ? t('استورد محتوى صفحة ويب عامة.', 'Import content from a public web page.')
                        : t('ارفع ملف معلومات نصي. ملفات PDF المصوّرة غير مدعومة.', 'Upload a text-based document. Scanned PDFs are not supported.')}
                </small>
              </div>
              <label className="field">
                {t('2. عنوان واضح للمصدر', '2. Give the source a clear title')}
                <input name="title" maxLength={200} required={tab === 'text' || tab === 'faq'}
                  placeholder={t('مثال: أسئلة العمرة أو سياسة الحجز', 'e.g. Booking policy or service FAQ')} />
              </label>
              {tab === 'text' && (
                <label className="field">
                  {t('المعلومات التي يستند إليها المساعد', 'Information the assistant can use')}
                  <textarea name="content" required minLength={20} maxLength={300000} rows={6}
                    placeholder={t('اكتب تفاصيل الخدمة أو السياسة بلغة واضحة. مثال: المستندات المطلوبة، المواعيد وشروط الإلغاء.', 'Describe the service or policy clearly. For example: required documents, schedules and cancellations.')} />
                </label>
              )}
              {tab === 'url' && (
                <label className="field">
                  {t('رابط الصفحة', 'Page URL')}
                  <input name="url" type="url" maxLength={2000} required dir="ltr"
                    placeholder="https://example.com/faq" />
                </label>
              )}
              {tab === 'file' && (
                <label className="field">
                  {t(
                    'ملف حتى 5MB؛ PDF المصوّر غير مدعوم',
                    'File up to 5MB; scanned PDFs are unsupported',
                  )}
                  <input name="file" type="file" required accept=".txt,.md,.csv,.pdf,.docx" />
                </label>
              )}
              {tab === 'faq' && (
                <>
                  {faq.map((item, index) => (
                    <div className="form-grid" key={index}>
                      <label className="field">
                        {t('السؤال', 'Question')}
                        <input
                          value={item.question}
                          required
                          maxLength={500}
                          onChange={(e) =>
                            setFaq(
                              faq.map((v, i) =>
                                i === index ? { ...v, question: e.target.value } : v,
                              ),
                            )
                          }
                        />
                      </label>
                      <label className="field">
                        {t('الإجابة', 'Answer')}
                        <textarea
                          value={item.answer}
                          required
                          maxLength={2500}
                          onChange={(e) =>
                            setFaq(
                              faq.map((v, i) =>
                                i === index ? { ...v, answer: e.target.value } : v,
                              ),
                            )
                          }
                        />
                      </label>
                      <button
                        className="btn"
                        type="button"
                        disabled={faq.length <= 1}
                        onClick={() => {setFaq(faq.filter((_, i) => i !== index));setCreateDirty(true);}}
                      >
                        {t('إزالة السؤال', 'Remove question')}
                      </button>
                    </div>
                  ))}
                  <button
                    className="btn"
                    type="button"
                    disabled={faq.length >= 300}
                    onClick={() => {setFaq([...faq, { question: '', answer: '' }]);setCreateDirty(true);}}
                  >
                    {t('إضافة سؤال', 'Add question')}
                  </button>
                </>
              )}
              <button className="btn btn-primary" disabled={busy}>
                {busy
                  ? t('جارٍ الحفظ…', 'Saving…')
                  : t('حفظ المصدر', 'Save source')}
              </button>
              </fieldset>
            </form>
          </details>
        </>
      )}
      <section className={styles.sourcesSection}>
        <div className={styles.sectionHeading}>
          <div><h2>{t('معلومات الشركة', 'Company knowledge')}</h2>
            <p>{t('شوف المصادر الموجودة وحالة كل مصدر، وعدّل اللي محتاج تحديث.', 'Check each source status and update what needs changing.')}</p></div>
        </div>
        <div className="form-actions">
          <input
            type="search" maxLength={200} value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={t('بحث في المصادر', 'Search sources')}
            placeholder={t('ابحث بالعنوان', 'Search by title')}
          />
          <select value={sourceStatus} onChange={e=>setSourceStatus(e.target.value)} aria-label={t('حالة المصدر','Source status')}><option value="all">{t('كل الحالات','All statuses')}</option><option value="ready">{t('جاهز','Ready')}</option><option value="processing">{t('قيد المعالجة','Processing')}</option><option value="failed">{t('فشل','Failed')}</option></select>
          <select aria-label={t('نوع المصدر','Source type')} value={sourceType} onChange={e=>setSourceType(e.target.value)}><option value="">{t('كل الأنواع','All types')}</option>{Object.entries(types).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select>
          <button className="btn" onClick={()=>{setQuery('');setSourceStatus('all');setSourceType('');setShowArchived(false);}}>{t('مسح التصفية','Clear filters')}</button><button className="btn" disabled={index.loading||busy} onClick={()=>void load()}>{t('تحديث','Refresh')}</button>
          <label>
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            {t('إظهار المؤرشف', 'Include archived')}
          </label>
        </div>
        {ready&&index.loading&&<small role="status">{t('جارٍ تحديث المصادر…','Refreshing sources…')}</small>}
        {loading && <p role="status">{t('جارٍ تحميل المصادر…', 'Loading sources…')}</p>}
        {ready && !filtered.length && !error && (
          query.trim()||sourceStatus!=='all'||sourceType||showArchived ? <div className={styles.empty}>
            <p>{t('مافيش مصادر مطابقة للبحث.', 'No matching sources.')}</p>
            
          </div> : <div className={styles.empty}>
            <strong>{t('لسه مفيش معلومات مضافة', 'No knowledge added yet')}</strong>
            <p>{t('ابدأ بإضافة الأسئلة الشائعة أو معلومات الخدمة عشان المساعد يلاقي إجابات موثوقة.', 'Add FAQs or service details so your assistant can find reliable answers.')}</p>
            {canManage && <button className="btn btn-primary" type="button" onClick={() => openAddSource('faq')}>{t('أضف أول سؤال وجواب', 'Add your first FAQ')}</button>}
          </div>
        )}
        <div className={styles.sourceGrid}>
          {filtered.map((source) => (
            <article className={styles.sourceCard} key={source.id}>
              <div className={styles.sourceTitle}>
                <span className={styles.sourceIcon} aria-hidden="true">{source.type === 'faq' ? '?' : source.type === 'file' ? '▤' : source.type === 'url' ? '↗' : '≡'}</span>
                <div><h3>{source.title}</h3><small>{types[source.type]}</small></div>
              </div>
              <span className={source.archived_at ? styles.statusMuted : source.status === 'ready' ? styles.statusActive : source.status === 'failed' ? styles.statusError : styles.statusPending}>
                {source.archived_at ? t('مؤرشف', 'Archived') : (statuses[source.status] ?? source.status)}
              </span>
              <p className={styles.sourceMeta}>{t('إصدار', 'Revision')} {source.revision}
                {' · '}{source.chunk_count} {t('مقطع', 'chunks')}{' · '}{source.char_count} {t('حرف', 'characters')}</p>
              {source.error && <p className="notice error" role="alert">{source.error}</p>}
              {canManage && (
                <div className={styles.sourceActions}>
                  <button type="button" className="btn" disabled={busy} onClick={() => openEditor(source.id)}>
                    {t('تعديل المعلومات', 'Edit source')}
                  </button>
                  <div className={styles.sourceMore} data-source-menu><button className="btn" type="button" aria-expanded={menu===source.id} onClick={()=>setMenu(v=>v===source.id?null:source.id)}>{t('المزيد من الخيارات', 'More options')}</button>
                    {menu===source.id&&<div className={styles.sourceMoreActions}>
                      <button type="button" className="btn" disabled={busy || !!source.archived_at}
                        onClick={() => void act('/ai/knowledge/' + source.id + '/reindex')}>
                        {t('إعادة الفهرسة', 'Reindex')}
                      </button>
                      <button type="button" className="btn" disabled={busy}
                        onClick={() => {if(window.confirm(source.archived_at?t('استعادة المصدر؟','Restore source?'):t('أرشفة المصدر تستبعده من إجابات المساعد. متابعة؟','Archiving excludes this source from assistant answers. Continue?')))void act('/ai/knowledge/' + source.id + '/archive', 'PATCH', { archived: !source.archived_at });}}>
                        {source.archived_at ? t('استعادة', 'Restore') : t('أرشفة', 'Archive')}
                      </button>
                      <button type="button" className="btn" disabled={busy}
                        onClick={() => {
                          if (confirm(t('حذف المصدر والفهرس والإصدارات نهائيًا؟ الأرشفة تحفظها.', 'Permanently delete source and history? Archive keeps them.')))
                            void act('/ai/knowledge/' + source.id, 'DELETE');
                        }}>
                        {t('حذف نهائي', 'Delete permanently')}
                      </button>
                    </div>}
                  </div>
                </div>
              )}
            </article>
          ))}
        </div>
        {ready&&index.data.total>0&&<div className="form-actions"><span>{index.data.total} · {page}/{pages}</span><button className="btn" disabled={page<=1} onClick={()=>setPage(p=>p-1)}>{t('السابق','Previous')}</button><button className="btn" disabled={page>=pages} onClick={()=>setPage(p=>p+1)}>{t('التالي','Next')}</button></div>}
      </section>
      <details className={styles.advanced}>
        <summary>{t('الإدارة المتقدمة: معالجة المصادر والاحتفاظ بالبيانات', 'Advanced: processing and data retention')}</summary>
        <div className={styles.advancedBody}>
          <p className={styles.helper}>{t('دي أدوات لمتابعة المهام التقنية أو تنظيف بيانات المعالجة القديمة، مش ضرورية لإضافة المعلومات اليومية.', 'These tools manage technical processing and old job data; they are not needed for everyday knowledge updates.')}</p>
          {canManage && <KnowledgeJobs />}
          <KnowledgeRetention />
        </div>
      </details>
      {editing && canManage && (
        <KnowledgeSourceEditor key={editing} id={editing} onClose={() => {editorState.current={dirty:false,busy:false};setEditing(null);}} onSaved={load} onDraftState={(dirty,busy)=>{editorState.current={dirty,busy};}} />
      )}
    </section>
  );
}
