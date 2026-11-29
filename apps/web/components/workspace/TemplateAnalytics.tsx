'use client';
import { useState } from 'react';
import { useData } from '../business/useData';
import { download, exportCsv } from '../business/csv';
import { useLocale } from '../product/locale';
import { NavIcon } from '../product/NavIcon';
import { Button, EmptyState, Feedback } from '../product/ProductUI';
import styles from './templates-center.module.css';
type Usage={name:string;language:string;total:number;queued:number;sent:number;delivered:number;read:number;failed:number};
const keys=['total','queued','sent','delivered','read','failed'] as const;
export function TemplateAnalytics({channelId}:{channelId:string}){
  const {t}=useLocale();
  const [days,setDays]=useState(30);
  const [search,setSearch]=useState('');
  const path='/channels/'+channelId+'/templates/analytics?days='+days;
  const data=useData<{days:number;rows:Usage[]}>(path,{days,rows:[]});
  const ready=!data.loading&&!data.error&&data.loadedPath===path;
  const rows=ready?data.data.rows:[];
  const names=[t('الإجمالي','Total'),t('بالانتظار','Queued'),t('أُرسلت','Sent'),t('تم التسليم','Delivered'),t('تمت القراءة','Read'),t('فشلت','Failed')];
  const filtered=rows.filter(r=>(r.name+' '+r.language).toLowerCase().includes(search.trim().toLowerCase()));
  function downloadReport() {
    const template = t('القالب', 'Template');
    const language = t('اللغة', 'Language');
    const rows = filtered.map(row => ({
      [template]: row.name,
      [language]: row.language,
      ...Object.fromEntries(keys.map((key, index) => [names[index], row[key]])),
    }));
    download(`template-performance-${days}d.csv`, exportCsv(rows, [template, language, ...names]));
  }
  return <section className="card stack">
    <header className={styles.heading}><div><h2><NavIcon name="reports"/>{t('أداء القوالب','Template performance')}</h2><p>{t('أعداد من سجلات الرسائل الصادرة الفعلية على الحساب؛ التسليم يشمل المقروء والإرسال يشمل المسلّم والمقروء.','Counts from actual outbound message records on this account; delivered includes read, and sent includes delivered and read.')}</p></div><Button disabled={data.loading} onClick={()=>void data.reload()}><NavIcon name="refresh"/>{t('تحديث','Refresh')}</Button></header>
    <div className={styles.filters}>
      <label className="field">{t('الفترة', 'Period')}
        <select value={days} onChange={e => setDays(Number(e.target.value))}>
          {[7, 30, 90].map(n => <option value={n} key={n}>{n} {t('يوم', 'days')}</option>)}
        </select>
      </label>
      <label className="field">{t('بحث القوالب', 'Search templates')}
        <input type="search" value={search} onChange={e => setSearch(e.target.value)} />
      </label>
      <div>
        <Button disabled={!filtered.length} onClick={downloadReport}>
          <NavIcon name="download" />{t('تصدير CSV', 'Export CSV')}
        </Button>
      </div>
    </div>
    {data.error&&<Feedback error>{data.error}</Feedback>}
    {data.loading&&<p role="status">{t('جارٍ تحميل الإحصائيات…','Loading analytics…')}</p>}
    {ready&&<><div className={styles.metrics}>{keys.map((key,i)=><div key={key}><small>{names[i]}</small><strong>{filtered.reduce((sum,r)=>sum+r[key],0)}</strong></div>)}</div>
    {!filtered.length?<EmptyState icon="reports" title={t('لا توجد بيانات مطابقة في هذه الفترة','No matching data in this period')}/>:<div className={styles.usageTable}><table><thead><tr><th>{t('القالب','Template')}</th>{names.map((n,i)=><th key={keys[i]}>{n}</th>)}</tr></thead><tbody>{filtered.map(r=><tr key={r.name+'|'+r.language}><th scope="row"><bdi>{r.name} · {r.language}</bdi></th>{keys.map(k=><td key={k}>{r[k]}</td>)}</tr>)}</tbody></table></div>}
    <small>{t('لا تتضمن هذه الأرقام الرسائل المرفوضة قبل التسجيل أو تكاليف Meta أو الردود؛ لا يتم تقدير بيانات غير متاحة.','These figures exclude attempts rejected before recording, Meta costs and replies; unavailable data is not estimated.')}</small></>}
  </section>;
}
