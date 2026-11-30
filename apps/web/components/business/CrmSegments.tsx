'use client';
import { useState } from 'react';
import Link from 'next/link';
import { api } from '../../lib/api';
import { useData } from './useData';
import { useLocale } from '../product/locale';
import { LoadingState, Button } from '../product/ProductUI';
import { statusLabel } from '../product/status';
import { NavIcon } from '../product/NavIcon';
import styles from './crm-workspace.module.css';
type Condition = {
  q?: string;
  tag?: string;
  lifecycle?: string;
  allOf?: Condition[];
  anyOf?: Condition[];
  archived?: string;
  source?: string;
};
export function CrmSegments() {
  const { t } = useLocale();
  const member = useData<{ role: string }>('/crm/workspace/members', { role: '' });
  const [segmentTab,setSegmentTab]=useState('saved');
  const [match, setMatch] = useState('allOf');
  const [rules, setRules] = useState<{ field: string; value: string }[]>([
    { field: 'tag', value: '' },
  ]);
  const [name, setName] = useState('');
  const [result, setResult] = useState<{
    total: number;
    items: { id: string; name: string }[];
  } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [resultTitle, setResultTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const list = useData<{ id: string; name: string; filters: Condition }[]>(
    '/crm/workspace/views',
    [],
  );
  const conditions = () => ({
    [match]: rules.filter((r) => r.value.trim()).map((r) => ({ [r.field]: r.value.trim() })),
  });
  async function run(save: boolean, filter?: Condition, viewName?: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    setResult(null);
    try {
      if (save) {
        await api('/crm/workspace/views', {
          method: 'POST',
          body: JSON.stringify({ name, conditions: conditions() }),
        });
        await list.reload();
        setNotice(
          t(
            'تم حفظ العرض. ستجده في العروض المحفوظة أدناه.',
            'View saved. Find it in Saved views below.',
          ),
        );
      } else {
        setResultTitle(viewName || t('الشروط الحالية', 'Current conditions'));
        setResult(
          await api('/crm/workspace/search', {
            method: 'POST',
            body: JSON.stringify({ conditions: filter || conditions(), limit: 50 }),
          }),
        );
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function conditionSummary(condition: Condition): string {
    const parts: string[] = [];
    if (condition.q) parts.push(t('بحث', 'Search') + ': ' + condition.q);
    if (condition.tag) parts.push(t('وسم', 'Label') + ': ' + condition.tag);
    if (condition.source !== undefined)
      parts.push(t('المصدر', 'Source') + ': ' + (condition.source || t('غير محدد', 'Not set')));
    if (condition.lifecycle)
      parts.push(t('المرحلة', 'Lifecycle') + ': ' + statusLabel(condition.lifecycle, t));
    if (condition.allOf?.length)
      parts.push(
        t('كل الشروط', 'All conditions') +
          ' (' +
          condition.allOf.map(conditionSummary).join(' · ') +
          ')',
      );
    if (condition.anyOf?.length)
      parts.push(
        t('أي شرط', 'Any condition') +
          ' (' +
          condition.anyOf.map(conditionSummary).join(' / ') +
          ')',
      );
    return (
      parts.join(' · ') ||
      t(
        'قواعد محفوظة تطبّق على بيانات العملاء الحالية.',
        'Saved rules applied to current customer data.',
      )
    );
  }
  return (
    <section className={styles.panel}>
      <h2>
        <NavIcon name="filter" />
        {t('الشرائح الذكية والعروض المحفوظة', 'Smart segments & saved views')}
      </h2>
      <p className={styles.hint}>
        {t(
          'ابدأ بعرض جاهز أو اجمع شروطك الخاصة. تُحفظ القواعد، وتتحدث النتائج تلقائيًا مع بياناتك.',
          'Start with a ready view or combine your own conditions. Saved rules stay current with your data.',
        )}
      </p>
      <nav className="workbench-tabs" aria-label={t('أقسام الشرائح','Segment sections')}>{[['saved',t('العروض المحفوظة','Saved views'),'list'],['build',t('إنشاء شريحة','Build segment'),'filter']].map(([key,label,icon])=><button key={key} type="button" aria-pressed={segmentTab===key} onClick={()=>setSegmentTab(key)}><NavIcon name={icon}/>{label}</button>)}</nav>
      <div className={styles.grid} hidden={segmentTab!=='saved'}>
        {[
          ['unassigned', t('دون مسؤول', 'Without an owner'), 'team'],
          ['unattended', t('دون متابعة', 'Without a follow-up'), 'userClock'],
          ['qualified', t('عملاء مؤهلون', 'Qualified leads'), 'star'],
          ['openDeals', t('أصحاب فرص مفتوحة', 'With open opportunities'), 'handshake'],
        ].map(([preset, label, icon]) => (
          <Link className={styles.card} key={preset} href={'/dashboard/crm?preset=' + preset}>
            <NavIcon name={icon} />
            <h3>{label}</h3>
            <span>{t('فتح العملاء المطابقين', 'Open matching customers')}</span>
          </Link>
        ))}
      </div>
      <fieldset
        className={`${styles.form} ${styles.segmentBuilder}`} hidden={segmentTab!=='build'}
        disabled={busy}
        onChange={() => {
          setResult(null);
          setNotice('');
        }}
      >
        <legend>{t('إنشاء شريحة مخصصة', 'Build a custom segment')}</legend>
        <p className={styles.hint}>
          {t(
            'اختر الشروط، اعرض العملاء المطابقين، ثم احفظ العرض لإعادة استخدامه.',
            'Choose conditions, preview matching customers, then save a view to reuse it.',
          )}
        </p>
        <label>
          {t('طريقة المطابقة', 'Match')}
          <select value={match} onChange={(e) => setMatch(e.target.value)}>
            <option value="allOf">{t('كل الشروط (AND)', 'All conditions (AND)')}</option>
            <option value="anyOf">{t('أي شرط (OR)', 'Any condition (OR)')}</option>
          </select>
        </label>
        {rules.map((r, i) => (
          <div key={i} className={styles.toolbar}>
            <select
              aria-label={t('حقل الشرط', 'Condition field')}
              value={r.field}
              onChange={(e) =>
                setRules((rs) =>
                  rs.map((x, n) => (n === i ? { field: e.target.value, value: '' } : x)),
                )
              }
            >
              <option value="source">{t('مصدر العميل', 'Customer source')}</option>
              <option value="tag">{t('وسم', 'Tag')}</option>
              <option value="q">
                {t('بحث الاسم أو الهاتف أو البريد', 'Name, phone or email search')}
              </option>
              <option value="lifecycle">{t('مرحلة العميل', 'Lifecycle')}</option>
            </select>
            {r.field === 'lifecycle' ? (
              <select
                value={r.value}
                aria-label={t('قيمة الشرط', 'Condition value')}
                onChange={(e) =>
                  setRules((rs) =>
                    rs.map((x, n) => (n === i ? { ...x, value: e.target.value } : x)),
                  )
                }
              >
                <option value="">—</option>
                {['lead', 'qualified', 'customer', 'inactive'].map((s) => (
                  <option key={s} value={s}>
                    {statusLabel(s, t)}
                  </option>
                ))}
              </select>
            ) : (
              <input
                aria-label={t('قيمة الشرط', 'Condition value')}
                maxLength={r.field === 'tag' ? 50 : 100}
                value={r.value}
                onChange={(e) =>
                  setRules((rs) =>
                    rs.map((x, n) => (n === i ? { ...x, value: e.target.value } : x)),
                  )
                }
              />
            )}
            <Button
              disabled={rules.length === 1}
              onClick={() => {
                setResult(null);
                setRules((rs) => rs.filter((_, n) => n !== i));
              }}
            >
              {t('إزالة شرط', 'Remove condition')}
            </Button>
          </div>
        ))}
        <div className={styles.actions}>
          <Button
            disabled={rules.length >= 10}
            onClick={() => {
              setResult(null);
              setRules([...rules, { field: 'tag', value: '' }]);
            }}
          >
            <NavIcon name="plus"/>{t('إضافة شرط', 'Add condition')}
          </Button>
          <Button busy={busy} onClick={() => void run(false)}>
            <NavIcon name="eye"/>{t('عرض النتائج', 'Show results')}
          </Button>
        </div>
        <label>
          {t('اسم العرض', 'View name')}
          <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        </label>
        {['owner', 'admin'].includes(member.data.role) && (
          <Button busy={busy} disabled={!name.trim()} onClick={() => void run(true)}>
            <NavIcon name="check" />
            {t('حفظ العرض', 'Save view')}
          </Button>
        )}
      </fieldset>
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {(error || list.error) && (
        <p role="alert" className="notice error">
          {error || list.error}
        </p>
      )}
      <section hidden={segmentTab!=='saved'} aria-label={t('العروض المحفوظة', 'Saved views')} className={styles.savedViews}>
        <h3>{t('العروض المحفوظة', 'Saved views')}</h3>
        {list.loading && <LoadingState>{t('جارٍ تحميل العروض…', 'Loading views…')}</LoadingState>}
        {!list.loading && !list.error && !list.data.length && (
          <p className={styles.hint}>
            {t(
              'لم تحفظ عروضًا بعد. احفظ شروطك لتعود إليها لاحقًا.',
              'No saved views yet. Save your conditions to return to them later.',
            )}
          </p>
        )}
        <div className={styles.grid}>
          {list.data.map((v) => (
            <article className={styles.card} key={v.id}>
              <h4>{v.name}</h4>
              <p className={styles.hint}>{conditionSummary(v.filters)}</p>
              <Button disabled={busy} onClick={() => void run(false, v.filters, v.name)}>
                {t('عرض العملاء', 'View customers') + ': ' + v.name}
              </Button>
            </article>
          ))}
        </div>
      </section>
      {result && (
        <section className={styles.savedViews} aria-label={t('نتائج الشريحة', 'Segment results')}>
          <h3>{t('النتائج', 'Results') + ': ' + resultTitle}</h3>
          <p role="status">
            {t('إجمالي العملاء المطابقين', 'Total matching customers')}: {result.total}
          </p>
          {result.total > result.items.length && (
            <p className={styles.hint}>
              {t(
                'تُعرض أول 50 نتيجة. ضيّق الشروط للوصول إلى عملاء أكثر تحديدًا.',
                'Showing the first 50 results. Refine the conditions to narrow your audience.',
              )}
            </p>
          )}
          {!result.items.length && (
            <p>{t('لا يوجد عملاء مطابقون لهذه الشروط.', 'No customers match these conditions.')}</p>
          )}
          {result.items.map((c) => (
            <p key={c.id}>
              <Link href={`/dashboard/crm?contact=${c.id}`}>{c.name}</Link>
            </p>
          ))}
        </section>
      )}
    </section>
  );
}
