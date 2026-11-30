'use client';
import { Button, LoadingState, SearchInput } from '../../../../../components/product/ProductUI';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { api } from '../../../../../lib/api';
import { useLocale } from '../../../../../components/product/locale';
import { channelHref } from '../../../../../lib/channel-context';
import styles from './input-report.module.css';
import { NavIcon } from '../../../../../components/product/NavIcon';

type InputFlowReport = {
  flow: { id: string; name: string; status: string };
  fields: { key: string; label: string; kind: string; saveToSystem?: string }[];
  records: {
    id: string;
    status: string;
    createdAt: string;
    updatedAt: string;
    contactId: string;
    contactName: string | null;
    answers: Record<string, unknown>;
  }[];
  total:number;
  statuses:string[];
  truncated: boolean;
};

function valueText(value: unknown) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export default function InputFlowReportPage() {
  const params = useParams<{ id: string }>();
  const { t, language } = useLocale();
  const searchParams = useSearchParams();
  const channelId = searchParams.get('channelId');
  const [report, setReport] = useState<InputFlowReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt,setAttempt]=useState(0);
  const [query,setQuery]=useState('');
  const [status,setStatus]=useState('');
  const [page,setPage]=useState(1);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api<InputFlowReport>(`/flows/${params.id}/input-report/index?`+new URLSearchParams({q:query,status,page:String(page),limit:'50'}))
      .then((result) => {
        if (active) setReport(result);
      })
      .catch((reason) => {
        if (active) setError((reason as Error).message || t('تعذر تحميل التقرير.', 'Report could not be loaded.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [params.id, t, attempt,query,status,page]);

  const back = channelHref('/dashboard/flows?section=entry_points', channelId ?? '');
  const dateText = (value: string) =>
    new Date(value).toLocaleString(language === 'ar' ? 'ar-EG' : 'en-GB');

  const filtered=report?.records??[];
  const pages=Math.max(1,Math.ceil((report?.total??0)/50));
  const current=page;
  useEffect(()=>{if(report&&page>pages)setPage(pages);},[report,page,pages]);
  const statusText=(value:string)=>value==='waiting'?t('بانتظار الإجابة','Waiting for reply'):value==='handed_off'?t('تم التسليم لموظف','Handed off'):value==='expired'?t('انتهت المهلة','Expired'):value==='completed'?t('مكتمل','Completed'):value;
  return (
    <main className={styles.page} dir={language === 'ar' ? 'rtl' : 'ltr'}>
      <header className={styles.header}>
        <div>
          <Link href={back}>{t('تدفقات إدخال المستخدم', 'User Input Flows')}</Link>
          <h1>{report?.flow.name ?? t('تقرير إجابات التدفق', 'Input Flow Report')}</h1>
          <p>{t('الإجابات المسجلة في جلسات هذا التدفق وحقول CRM المرتبطة بها.', 'Answers recorded by this flow and their linked CRM fields.')}</p>
        </div>
        <Link className={styles.backButton} href={back}>
          {t('العودة إلى القائمة', 'Back to flows')}
        </Link>
      </header>

      {loading && <LoadingState>{t('جارٍ تحميل الإجابات…', 'Loading responses…')}</LoadingState>}
      {error && <p role="alert" className={styles.error}>{error} <Button  disabled={loading} onClick={()=>setAttempt(n=>n+1)}><NavIcon name="refresh" />{t('إعادة المحاولة','Retry')}</Button></p>}
      {report && (
        <section className={styles.report} aria-label={t('تقرير إجابات التدفق', 'Flow response report')}>
          <div className={styles.summary}>
            <span>{t('عدد الإجابات', 'Responses')}</span>
            <strong>{report.total}</strong>
            <span>{t('حقول محفوظة في CRM', 'Fields saved to CRM')}</span>
            <strong>{report.fields.length}</strong>
          </div>
          <div className="workbench-toolbar"><label className="field">{t('بحث في جميع الإجابات','Search all responses')}<SearchInput value={query} onChange={e=>{setQuery(e.target.value);setPage(1);}} /></label><label className="field">{t('الحالة','Status')}<select value={status} onChange={e=>{setStatus(e.target.value);setPage(1);}}><option value="">{t('كل الحالات','All statuses')}</option>{report.statuses.map(value=><option key={value} value={value}>{statusText(value)}</option>)}</select></label><Button  onClick={()=>{setQuery('');setStatus('');setPage(1);}}>{t('مسح الفلاتر','Clear filters')}</Button></div>
          <div className={styles.tableWrap} tabIndex={0} role="region" aria-label={t('الإجابات','Responses')}>
            <table>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">{t('العميل', 'Contact')}</th>
                  {report.fields.map((field) => <th scope="col" key={field.key}>{field.label}</th>)}
                  <th scope="col">{t('الحالة', 'Status')}</th>
                  <th scope="col">{t('آخر تحديث', 'Updated')}</th>
                </tr>
              </thead>
              <tbody>
                {!loading&&!error&&filtered.map((record, index) => (
                  <tr key={record.id}>
                    <td>{(current-1)*50+index + 1}</td>
                    <td>
                      <span>{record.contactName || t('عميل', 'Contact')}</span>
                      <small>{record.contactId}</small>
                    </td>
                    {report.fields.map((field) => (
                      <td key={field.key}>{valueText(record.answers[field.key])}</td>
                    ))}
                    <td>{
                      record.status === 'waiting'
                        ? t('بانتظار الإجابة', 'Waiting for reply')
                        : record.status === 'handed_off'
                          ? t('تم التسليم لموظف', 'Handed off')
                          : record.status === 'expired'
                            ? t('انتهت المهلة', 'Expired')
                            : record.status === 'completed'
                              ? t('مكتمل', 'Completed')
                              : record.status
                    }</td>
                    <td>{dateText(record.updatedAt)}</td>
                  </tr>
                ))}
                {!loading&&!error&&!filtered.length && (
                  <tr><td colSpan={report.fields.length + 4} className={styles.empty}>
                    {(query||status)?t('لا توجد إجابات مطابقة للفلاتر.','No responses match these filters.'):t('لم تُسجل إجابات لهذا التدفق بعد.', 'No responses have been recorded for this flow yet.')}
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="workbench-toolbar"><small>{filtered.length?t('النتائج','Results')+' '+((current-1)*50+1)+'–'+Math.min(current*50,report.total)+' / '+report.total:t('لا نتائج','No results')}</small><div className="form-actions"><Button  disabled={loading||current===1} onClick={()=>setPage(current-1)}>{t('السابق','Previous')}</Button><Button  disabled={loading||current>=pages} onClick={()=>setPage(current+1)}>{t('التالي','Next')}</Button></div></div>
        </section>
      )}
    </main>
  );
}
