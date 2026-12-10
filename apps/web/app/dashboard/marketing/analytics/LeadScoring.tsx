'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useData } from '../../../../components/business/useData';
import { useLocale } from '../../../../components/product/locale';
import { api } from '../../../../lib/api';
import styles from '../marketing.module.css';

type Kind = 'tag' | 'present' | 'minimum' | 'lifecycle';
type Rule = { kind: Kind; key: string; points: number; value?: number };
type Policy = { revision: number; threshold: number; rules: Rule[] };
type Result = {
  id: string;
  name: string | null;
  score: number;
  qualified: boolean;
  matched: Rule[];
};
const base = '/commerce/social/lead-scoring';

export function LeadScoring() {
  const { t } = useLocale();
  const policy = useData<Policy | null>(base, null);
  const [draft, setDraft] = useState<Policy | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const results = useData<Result[]>(
    query ? base + '/contacts?' + new URLSearchParams({ q: query }) : null,
    [],
  );
  const current = draft ?? policy.data;
  const labels = {
    tag: t('وسم CRM', 'CRM tag'),
    present: t('حقل مكتمل', 'Populated field'),
    minimum: t('حد أدنى رقمي', 'Numeric minimum'),
    lifecycle: t('مرحلة العميل', 'Contact lifecycle'),
  };
  const lifecycle = {
    lead: t('عميل محتمل', 'Lead'),
    qualified: t('مؤهل', 'Qualified'),
    customer: t('عميل', 'Customer'),
    inactive: t('غير نشط', 'Inactive'),
  };

  function change(index: number, rule: Rule) {
    if (current)
      setDraft({ ...current, rules: current.rules.map((item, i) => (i === index ? rule : item)) });
  }

  return (
    <details className={styles.panel}>
      <summary>{t('تقييم العملاء المحتملين', 'Lead scoring')}</summary>
      {policy.error && (
        <p className="notice error" role="alert">
          {policy.error}
        </p>
      )}
      {policy.loading && <p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>}
      {current && !policy.error && (
        <>
          <p className="muted">
            {t(
              'استخدم وسوم CRM أو مفاتيح الحقول المخصصة أو مرحلة العميل. يُحسب التقييم عند عرض العميل.',
              'Use CRM tags, custom field keys or contact lifecycle. Scores are calculated when a contact is viewed here.',
            )}
          </p>
          <form
            className="stack"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!draft || busy) return;
              setBusy(true);
              setError('');
              try {
                await api(base, { method: 'PUT', body: JSON.stringify(draft) });
                await policy.reload();
                setDraft(null);
                if (query) await results.reload();
              } catch (failure) {
                setError((failure as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <label className="field">
              {t('الحد الأدنى لاعتبار العميل مؤهلًا', 'Minimum qualifying score')}
              <input
                type="number"
                required
                min={1}
                max={10000}
                value={current.threshold}
                onChange={(e) => setDraft({ ...current, threshold: Number(e.target.value) })}
              />
            </label>
            {current.rules.map((rule, index) => (
              <fieldset className={styles.panel} key={index}>
                <legend>
                  {t('شرط', 'Condition')} {index + 1}
                </legend>
                <div className={styles.tools}>
                  <select
                    aria-label={t('نوع الشرط', 'Condition type')}
                    value={rule.kind}
                    onChange={(e) => {
                      const kind = e.target.value as Kind;
                      change(index, {
                        kind,
                        key: kind === 'lifecycle' ? 'lead' : '',
                        points: rule.points,
                        ...(kind === 'minimum' ? { value: 0 } : {}),
                      });
                    }}
                  >
                    {Object.entries(labels).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                  {rule.kind === 'lifecycle' ? (
                    <select
                      aria-label={t('المرحلة', 'Lifecycle')}
                      value={rule.key}
                      onChange={(e) => change(index, { ...rule, key: e.target.value })}
                    >
                      {Object.entries(lifecycle).map(([key, label]) => (
                        <option value={key} key={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      required
                      maxLength={80}
                      aria-label={t('اسم الوسم أو مفتاح الحقل', 'Tag name or field key')}
                      value={rule.key}
                      onChange={(e) => change(index, { ...rule, key: e.target.value })}
                    />
                  )}
                  {rule.kind === 'minimum' && (
                    <input
                      type="number"
                      required
                      step="any"
                      aria-label={t('أقل قيمة', 'Minimum field value')}
                      value={rule.value ?? 0}
                      onChange={(e) => change(index, { ...rule, value: Number(e.target.value) })}
                    />
                  )}
                  <input
                    type="number"
                    required
                    min={1}
                    max={500}
                    aria-label={t('النقاط', 'Points')}
                    value={rule.points}
                    onChange={(e) => change(index, { ...rule, points: Number(e.target.value) })}
                  />
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      setDraft({ ...current, rules: current.rules.filter((_, i) => i !== index) })
                    }
                  >
                    {t('إزالة', 'Remove')}
                  </button>
                </div>
              </fieldset>
            ))}
            {error && (
              <p className="notice error" role="alert">
                {error}
              </p>
            )}
            <div className={styles.views}>
              <button
                type="button"
                className="btn"
                disabled={busy || current.rules.length >= 20}
                onClick={() =>
                  setDraft({
                    ...current,
                    rules: [...current.rules, { kind: 'tag', key: '', points: 10 }],
                  })
                }
              >
                {t('إضافة شرط', 'Add condition')}
              </button>
              <button className="btn btn-primary" disabled={!draft || busy}>
                {t('حفظ التقييم', 'Save scoring policy')}
              </button>
            </div>
          </form>
          <form
            className={styles.tools}
            onSubmit={(e) => {
              e.preventDefault();
              setQuery(search.trim());
            }}
          >
            <input
              type="search"
              required
              minLength={2}
              maxLength={100}
              aria-label={t('اسم العميل', 'Contact name')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button className="btn" type="submit">
              {t('عرض تقييم العميل', 'Find contact scores')}
            </button>
          </form>
          {results.error && query && (
            <p className="notice error" role="alert">
              {results.error}
            </p>
          )}
          {!results.loading &&
            query &&
            !results.error &&
            (results.data.length === 0 ? (
              <p>{t('لا توجد نتائج', 'No matching contacts')}</p>
            ) : (
              <ul className={styles.rows}>
                {results.data.map((row) => (
                  <li key={row.id} className={styles.panel}>
                    <Link href={'/dashboard/crm?contact=' + row.id}>{row.name}</Link>
                    {' · '}
                    {row.score}
                    {row.qualified ? ' · ' + t('مؤهل', 'Qualified') : ''}
                    {row.matched.length > 0 && (
                      <small>{row.matched.map((rule) => rule.key).join(' · ')}</small>
                    )}
                  </li>
                ))}
              </ul>
            ))}
        </>
      )}
    </details>
  );
}
