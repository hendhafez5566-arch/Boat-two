'use client';
import { AutomationTemplateAction } from './AutomationTemplateAction';
import type { TemplateValue } from './TemplateParameters';
import { DisclosureSummary } from '../product/DisclosureSummary';

import { automationLabel } from './automation-labels';
import { statusLabel } from '../product/status';
import { WorkflowCanvas } from './WorkflowCanvas';
import { useEffect,useRef, useState } from 'react';
import { api } from '../../lib/api';
import { useData } from './useData';
import { useLocale } from '../product/locale';
type Conditions = {
  source?: string;
  channelId?: string;
  departmentId?: string;
  dealStage?: string;
  dealStatus?: string;
  q?: string;
  tag?: string;
  lifecycle?: string;
  ownerId?: string;
  archived?: string;
  allOf?: Conditions[];
  anyOf?: Conditions[];
};
type Action = {
  type: string;
  channelId?: string;
  template?: TemplateValue;
  userId?: string;
  key?: string;
  linkDeal?: boolean;
  pipelineId?: string;
  stage?: string;
  valueCents?: number;
  currency?: string;
  tag?: string;
  text?: string;
  title?: string;
  value?: string;
  delayMinutes?: number;
  url?: string;
  body?: string;
  secretId?: string;
  headers?: Record<string, string>;
  conditions?: Conditions;
  then?: Action[];
  otherwise?: Action[];
  actions?: Action[];
};
type Rule = {
  id: string;
  name: string;
  trigger: string;
  enabled: boolean;
  conditions: Conditions;
  actions: Action[];
  revision: number;
  canvas_positions: Record<string, { x: number; y: number }>;
};
function ConditionsForm({
  value,
  change,
  depth = 0,
}: {
  value: Conditions;
  change: (value: Conditions) => void;
  depth?: number;
}) {
  const { t } = useLocale();
  return (
    <div className="condition-group stack">
      <div className="form-grid">
        {(
          [
            'q',
            'tag',
            'lifecycle',
            'ownerId',
            'source',
            'channelId',
            'departmentId',
            'dealStage',
            'dealStatus',
          ] as const
        ).map((key) => (
          <label key={key}>
            {
              {
                q: t('بحث', 'Search'),
                source: t('المصدر', 'Source'),
                channelId: t('معرف القناة', 'Channel ID'),
                departmentId: t('معرف القسم', 'Department ID'),
                dealStage: t('مرحلة الصفقة', 'Deal stage'),
                dealStatus: t('حالة الصفقة', 'Deal status'),
                tag: t('وسم', 'Tag'),
                lifecycle: t('مرحلة العميل', 'Lifecycle'),
                ownerId: t('معرّف المسؤول', 'Owner ID'),
              }[key]
            }
            <input
              value={value[key] ?? ''}
              onChange={(e) => {
                const next = { ...value };
                if (e.target.value) next[key] = e.target.value;
                else delete next[key];
                change(next);
              }}
            />
          </label>
        ))}
      </div>
      {(['allOf', 'anyOf'] as const).map((group) => (
        <fieldset key={group}>
          <legend>
            {group === 'allOf'
              ? t('كل الشروط (AND)', 'All conditions (AND)')
              : t('أي شرط (OR)', 'Any condition (OR)')}
          </legend>
          {(value[group] ?? []).map((clause, index) => (
            <details key={index} className="condition-clause">
              <DisclosureSummary>
                {t('مجموعة', 'Group')} {index + 1} · {group === 'allOf' ? 'AND' : 'OR'}
              </DisclosureSummary>
              <ConditionsForm
                value={clause}
                depth={depth + 1}
                change={(next) =>
                  change({
                    ...value,
                    [group]: (value[group] ?? []).map((v, i) => (i === index ? next : v)),
                  })
                }
              />
              <button
                type="button"
                className="btn"
                onClick={() =>
                  change({ ...value, [group]: (value[group] ?? []).filter((_, i) => i !== index) })
                }
              >
                {t('إزالة المجموعة', 'Remove group')}
              </button>
            </details>
          ))}
          {depth < 4 && (
            <button
              type="button"
              className="btn"
              disabled={(value[group]?.length ?? 0) >= 10}
              onClick={() => change({ ...value, [group]: [...(value[group] ?? []), {}] })}
            >
              {t('إضافة مجموعة', 'Add group')} {group === 'allOf' ? 'AND' : 'OR'}
            </button>
          )}
        </fieldset>
      ))}
    </div>
  );
}
function Steps({
  value,
  change,
  secrets,
  depth = 0,
  path = 'root',
}: {
  value: Action[];
  change: (value: Action[]) => void;
  secrets: { id: string; name: string }[];
  depth?: number;
  path?: string;
}) {
  const { t } = useLocale();
  const pipelines = useData<{ id: string; name: string; stages: string[] }[]>('/crm/pipelines', []);
  const members = useData<{ members: { user_id: string; full_name: string }[] }>(
    '/crm/workspace/members',
    { members: [] },
  );
  const customFields = useData<{ key: string; label: string; type: string }[]>('/crm/fields', []);
  const patch = (index: number, patch: Partial<Action>) =>
    change(value.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return (
    <div className="space-y-3">
      {value.map((action, index) => (
        <article
          tabIndex={-1}
          data-step-path={`${path}.${index}`}
          key={index}
          className="automation-step-card rounded-xl border-2 border-indigo-100 p-4 space-y-3"
        >
          <strong>
            {index + 1}. {automationLabel(action.type, t)}
          </strong>
          <select
            aria-label={t('نوع الإجراء', 'Action type')}
            value={action.type}
            onChange={(e) =>
              change(
                value.map((row, i) =>
                  i === index
                    ? e.target.value === 'branch'
                      ? {
                          type: 'branch',
                          conditions: {},
                          then: [{ type: 'note', text: '' }],
                          otherwise: [],
                        }
                      : e.target.value === 'delay'
                        ? { type: 'delay', delayMinutes: 60, actions: [{ type: 'note', text: '' }] }
                        : { type: e.target.value }
                    : row,
                ),
              )
            }
          >
            {(depth >= 4
              ? [
                  'note',
                  'tag',
                  'task',
                  'lifecycle',
                  'deal',
                  'assign',
                  'notify',
                  'field',
                  'moveDeal',
                  'whatsapp_template',
                ]
              : [
                  'note',
                  'tag',
                  'task',
                  'lifecycle',
                  'branch',
                  'delay',
                  'http',
                  'deal',
                  'assign',
                  'notify',
                  'field',
                  'moveDeal',
                  'whatsapp_template',
                ]
            ).map((type) => (
              <option key={type} value={type}>
                {automationLabel(type, t)}
              </option>
            ))}
          </select>
          {action.type === 'whatsapp_template' && <AutomationTemplateAction channelId={action.channelId}
            template={action.template} change={(update) => patch(index, update)} />}
          {['deal', 'moveDeal'].includes(action.type) && (
            <div className="form-grid">
              <label>
                {t('العنوان', 'Title')}
                <input
                  required
                  maxLength={200}
                  value={action.title || ''}
                  onChange={(e) => patch(index, { title: e.target.value })}
                />
              </label>
              <label>
                {t('خط المبيعات', 'Pipeline')}
                <select
                  required
                  value={action.pipelineId || ''}
                  onChange={(e) =>
                    patch(index, {
                      pipelineId: e.target.value,
                      stage: pipelines.data.find((p) => p.id === e.target.value)?.stages[0] || '',
                    })
                  }
                >
                  <option value="">—</option>
                  {pipelines.data.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('المرحلة', 'Stage')}
                <select
                  required
                  value={action.stage || ''}
                  onChange={(e) => patch(index, { stage: e.target.value })}
                >
                  {pipelines.data
                    .find((p) => p.id === action.pipelineId)
                    ?.stages.map((stage) => (
                      <option key={stage}>{stage}</option>
                    ))}
                </select>
              </label>
              <label>
                {t('القيمة', 'Value')}
                <input
                  type="number"
                  min={0}
                  max={1000000000}
                  step="0.01"
                  value={(action.valueCents || 0) / 100}
                  onChange={(e) =>
                    patch(index, { valueCents: Math.round(Number(e.target.value) * 100) })
                  }
                />
              </label>
              <label>
                {t('العملة', 'Currency')}
                <input
                  required
                  pattern="[A-Z]{3}"
                  maxLength={3}
                  value={action.currency || 'USD'}
                  onChange={(e) => patch(index, { currency: e.target.value.toUpperCase() })}
                />
              </label>
              {pipelines.error && <p role="alert">{pipelines.error}</p>}
            </div>
          )}
          {['note', 'tag', 'task', 'lifecycle', 'notify'].includes(action.type) && (
            <label className="field">
              {t('التفاصيل', 'Details')}
              <input
                required
                value={action.text ?? action.tag ?? action.title ?? action.value ?? ''}
                onChange={(e) =>
                  patch(index, {
                    [action.type === 'note'
                      ? 'text'
                      : action.type === 'tag'
                        ? 'tag'
                        : ['task', 'notify'].includes(action.type)
                          ? 'title'
                          : 'value']: e.target.value,
                  })
                }
              />
            </label>
          )}
          {['task', 'delay'].includes(action.type) && (
            <label className="field">
              {t('الدقائق', 'Minutes')}
              <input
                type="number"
                min={action.type === 'delay' ? 1 : 0}
                max={525600}
                value={action.delayMinutes ?? 0}
                onChange={(e) => patch(index, { delayMinutes: Number(e.target.value) })}
              />
            </label>
          )}
          {action.type === 'task' && (
            <label>
              <input
                type="checkbox"
                checked={!!action.linkDeal}
                onChange={(e) => patch(index, { linkDeal: e.target.checked })}
              />
              {t('ربط بصفقة الحدث', 'Link to event deal')}
            </label>
          )}
          {action.type === 'assign' && (
            <label>
              {t('الموظف', 'Employee')}
              <select
                required
                value={action.userId || ''}
                onChange={(e) => patch(index, { userId: e.target.value })}
              >
                <option value="">{t('اختر موظفًا', 'Select employee')}</option>
                {members.data.members.map((m) => (
                  <option value={m.user_id} key={m.user_id}>
                    {m.full_name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {action.type === 'field' && (
            <>
              <label>
                {t('الحقل', 'Field')}
                <select
                  value={action.key || ''}
                  required
                  onChange={(e) => patch(index, { key: e.target.value })}
                >
                  <option value="">{t('اختر حقلًا', 'Select field')}</option>
                  {customFields.data.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('القيمة', 'Value')}
                <input
                  required
                  value={String(action.value ?? '')}
                  onChange={(e) => {
                    const f = customFields.data.find((x) => x.key === action.key);
                    patch(index, {
                      value: (f?.type === 'number'
                        ? Number(e.target.value)
                        : f?.type === 'boolean'
                          ? e.target.value === 'true'
                          : e.target.value) as string,
                    });
                  }}
                />
              </label>
            </>
          )}
          {action.type === 'http' && (
            <>
              <label className="field">
                HTTPS URL
                <input
                  type="url"
                  required
                  value={action.url || ''}
                  onChange={(e) => patch(index, { url: e.target.value })}
                />
              </label>
              <label className="field">
                {t('المحتوى دون أسرار', 'Body without secrets')}
                <textarea
                  value={action.body || ''}
                  onChange={(e) => patch(index, { body: e.target.value })}
                />
              </label>
              <label className="field">
                {t('سر مصادقة مقيّد بنطاق', 'Host-bound authentication secret')}
                <select
                  value={action.secretId || ''}
                  onChange={(e) => {
                    const next = { ...action };
                    if (e.target.value) next.secretId = e.target.value;
                    else delete next.secretId;
                    change(value.map((row, i) => (i === index ? next : row)));
                  }}
                >
                  <option value="">{t('دون سر', 'No secret')}</option>
                  {secrets.map((secret) => (
                    <option key={secret.id} value={secret.id}>
                      {secret.name}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          {action.type === 'http' && (
            <fieldset className="form-grid">
              <legend>{t('ترويسات غير سرية مسموحة', 'Allowed non-secret headers')}</legend>
              {['Accept', 'Content-Language', 'X-Request-Source', 'X-Correlation-Id'].map(
                (name) => (
                  <label className="field" key={name}>
                    {name}
                    <input
                      maxLength={200}
                      value={action.headers?.[name] ?? ''}
                      onChange={(e) => {
                        const headers = { ...action.headers };
                        if (e.target.value) headers[name] = e.target.value;
                        else delete headers[name];
                        patch(index, { headers });
                      }}
                    />
                  </label>
                ),
              )}
            </fieldset>
          )}
          {action.type === 'branch' && (
            <>
              <ConditionsForm
                value={action.conditions || {}}
                change={(conditions) => patch(index, { conditions })}
              />
              <h4>{t('مسار نعم', 'Yes path')}</h4>
              <Steps
                value={action.then || []}
                change={(then) => patch(index, { then })}
                secrets={secrets}
                depth={depth + 1}
                path={`${path}.${index}.then`}
              />
              <h4>{t('مسار لا', 'No path')}</h4>
              <Steps
                value={action.otherwise || []}
                change={(otherwise) => patch(index, { otherwise })}
                secrets={secrets}
                depth={depth + 1}
                path={`${path}.${index}.otherwise`}
              />
            </>
          )}
          {action.type === 'delay' && (
            <Steps
              value={action.actions || []}
              change={(actions) => patch(index, { actions })}
              secrets={secrets}
              depth={depth + 1}
              path={`${path}.${index}.actions`}
            />
          )}
          <div className="flex gap-2">
            <button
              className="btn"
              type="button"
              disabled={index === 0}
              onClick={() => {
                const next = [...value];
                [next[index - 1], next[index]] = [next[index], next[index - 1]];
                change(next);
              }}
            >
              {t('للأعلى', 'Move up')}
            </button>
            <button
              className="btn"
              type="button"
              onClick={() => change(value.filter((_, i) => i !== index))}
            >
              {t('حذف الخطوة', 'Remove step')}
            </button>
          </div>
        </article>
      ))}
      <button
        className="btn"
        type="button"
        disabled={value.length >= 10}
        onClick={() => change([...value, { type: 'note', text: '' }])}
      >
        {t('إضافة خطوة', 'Add step')}
      </button>
    </div>
  );
}
export function SavedAutomationEditor({ initialRuleId = '',onDraftState }: { initialRuleId?: string;onDraftState?:(dirty:boolean,busy:boolean)=>void }) {
  const { t } = useLocale();
  const [search,setSearch]=useState('');
  const rulesPath='/automations/index?'+new URLSearchParams({q:search,limit:'100'});
  const [failurePage,setFailurePage]=useState(1),[failureQuery,setFailureQuery]=useState(''),[failureStatus,setFailureStatus]=useState('');
  const failurePath='/automations/failures/index?'+new URLSearchParams({q:failureQuery,status:failureStatus,page:String(failurePage)});
  const rules=useData<{items:Rule[];total:number}>(rulesPath,{items:[],total:0}),
    secrets = useData<
      {
        id: string;
        name: string;
        enabled: boolean;
        version: number;
        allowed_hosts: string[];
        auth_type: string;
        header_name: string | null;
      }[]
    >('/integrations/secrets', []),
    failures = useData<{items:
      {
        id: string;
        name: string;
        error: string;
        attempts: number;
        event_status: string;
        resolved_at: string | null;
        rule_id: string;
        contact_id: string;
        event_id: string;
        action_path: string | null;
        action_type: string | null;
        rule_revision: number | null;
      }[];total:number}    >(failurePath, {items:[],total:0});
  const [rule, setRule] = useState<Rule | null>(null),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  const lock=useRef(false);
  const opened=useRef('');
  const [snapshot,setSnapshot]=useState('');
  const dirty=!!rule&&JSON.stringify(rule)!==snapshot;
  const canReplace=()=>!lock.current&&(!dirty||window.confirm(t('تجاهل التعديلات غير المحفوظة؟','Discard unsaved changes?')));
  useEffect(()=>{onDraftState?.(dirty,busy);},[dirty,busy,onDraftState]);
  useEffect(()=>{if(!message)return;const timer=setTimeout(()=>setMessage(''),4000);return()=>clearTimeout(timer);},[message]);
  useEffect(()=>{if(!initialRuleId||opened.current===initialRuleId)return;let active=true;api<Rule>('/automations/'+initialRuleId+'/detail').then(target=>{if(active){opened.current=initialRuleId;setRule(target);setSnapshot(JSON.stringify(target));}}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[initialRuleId]);
  const [versions, setVersions] = useState<
    { revision: number; snapshot: Partial<Rule>; created_at: string }[]
  >([]);
  const [history, setHistory] = useState<string[]>([]),
    [future, setFuture] = useState<string[]>([]);
  function edit(next: Rule) {
    if (rule) setHistory([...history.slice(-39), JSON.stringify(rule)]);
    setFuture([]);
    setRule(next);
  }
  async function act(fn: () => Promise<unknown>) {
    if(lock.current)return;
    lock.current=true;setBusy(true);
    setError('');
    setMessage('');
    try {
      await fn();
      await rules.reload();
      await secrets.reload();
      await failures.reload();
      setMessage(t('تم حفظ التغيير.', 'Change saved.'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current=false;setBusy(false);
    }
  }
  return (
    <section className="card stack">
      <h2>{t('تحرير المسارات المحفوظة والتكاملات', 'Edit saved sequences and integrations')}</h2>
      {(error || rules.error || secrets.error || failures.error) && (
        <p role="alert" className="notice error">
          {error || rules.error || secrets.error || failures.error} {(rules.error||secrets.error||failures.error)&&<button className="btn" disabled={busy} onClick={()=>void Promise.all([rules.reload(),secrets.reload(),failures.reload()])}>{t('إعادة المحاولة','Retry')}</button>}
        </p>
      )}
      {message && <p className="notice" role="status">{message}</p>}
      {dirty&&<p role="status" className="notice">{t('تغييرات غير محفوظة','Unsaved changes')}</p>}
      <input type="search" aria-label={t('بحث القواعد المحفوظة','Search saved rules')} maxLength={100} value={search} onChange={e=>setSearch(e.target.value)}/>
      <label className="field">
        {t('افتح قاعدة محفوظة', 'Open a saved rule')}
        <select
          disabled={busy||rules.loading||!!rules.error||rules.loadedPath!==rulesPath} aria-label={t('افتح قاعدة محفوظة','Open a saved rule')}
          value={rule?.id || ''}
          onChange={(e) => {
            if(!canReplace())return;
            const selected=rules.data.items.find((row) => row.id === e.target.value) || (rule?.id===e.target.value?rule:null);setRule(selected);setSnapshot(selected?JSON.stringify(selected):'');
            setHistory([]);
            setFuture([]);
            setVersions([]);
          }}
        >
          <option value="">{t('اختر قاعدة', 'Choose a rule')}</option>
          {rule&&!rules.data.items.some(row=>row.id===rule.id)&&<option value={rule.id}>{rule.name}</option>}
          {rules.data.items.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </select>
      </label>
      {rules.data.total>100&&<small>{t('ضيّق البحث للوصول إلى القواعد الأخرى.','Refine the search to find more rules.')}</small>}
      <button className="btn" disabled={busy||rules.loading} onClick={() => rules.reload()}>
        {t('تحديث القائمة', 'Refresh list')}
      </button>
      {rule && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if(!dirty||!rule.name.trim())return;
            if(rule.enabled&&!window.confirm(t('حفظ قاعدة مفعلة سيؤثر على التنفيذ التالي. هل تريد المتابعة؟','Saving an enabled rule changes future execution. Continue?')))return;
            void act(async () => {
              const saved = await api<Rule>('/automations/' + rule.id, {
                method: 'PATCH',
                body: JSON.stringify({
                  ...rule,
                  expectedRevision: rule.revision,
                  canvasPositions: rule.canvas_positions,
                }),
              });
              setRule(saved);setSnapshot(JSON.stringify(saved));
              setHistory([]);
              setFuture([]);
            });
          }}
        >
          <fieldset disabled={busy} style={{border:0,padding:0,margin:0,minWidth:0,display:'grid',gap:12}}>
          <label className="field">
            {t('الاسم', 'Name')}
            <input
              required maxLength={120}
              value={rule.name}
              onChange={(e) => edit({ ...rule, name: e.target.value })}
            />
          </label>
          <label>
            {t('المحفّز', 'Trigger')}
            <select
              value={rule.trigger}
              onChange={(e) => edit({ ...rule, trigger: e.target.value })}
            >
              {[
                'crm.contacts.insert',
                'crm.contacts.update',
                'crm.crm_deals.insert',
                'crm.crm_deals.update',
                'crm.crm_tasks.insert',
                'crm.crm_tasks.update',
                'automation.scheduled',
                'crm.task.overdue',
                'crm.conversation.created',
                'crm.conversation.taken',
                'crm.bot.answer',
                'crm.tag.added',
                'crm.lifecycle.changed',
                'crm.deal.stage_changed',
                'crm.deal.closed',
              ].map((value) => (
                <option key={value} value={value}>
                  {automationLabel(value, t)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={rule.enabled}
              onChange={(e) => edit({ ...rule, enabled: e.target.checked })}
            />{' '}
            {t('مفعّل', 'Enabled')}
          </label>
          <div className="form-actions">
            <span className="badge">
              {t('إصدار', 'Revision')} {rule.revision}
            </span>
            <button
              type="button"
              className="btn"
              disabled={!history.length}
              onClick={() => {
                setFuture([JSON.stringify(rule), ...future]);
                setRule(JSON.parse(history[history.length - 1]));
                setHistory(history.slice(0, -1));
              }}
            >
              {t('تراجع', 'Undo')}
            </button>
            <button
              type="button"
              className="btn"
              disabled={!future.length}
              onClick={() => {
                setHistory([...history, JSON.stringify(rule)]);
                setRule(JSON.parse(future[0]));
                setFuture(future.slice(1));
              }}
            >
              {t('إعادة', 'Redo')}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() =>
                void api<typeof versions>('/automations/' + rule.id + '/versions')
                  .then(setVersions)
                  .catch((e) => setError(e.message))
              }
            >
              {t('الإصدارات المحفوظة', 'Saved versions')}
            </button>
          </div>
          {versions.length > 0 && (
            <div className="version-list">
              {versions.map((v) => (
                <button
                  type="button"
                  className="btn"
                  key={v.revision}
                  onClick={() => {
                    if(!canReplace())return;
                    edit({ ...rule, ...v.snapshot, enabled: false, revision: rule.revision });
                    setMessage(
                      t(
                        'حُمّل الإصدار كمسودة معطلة. راجع ثم احفظ إصدارًا جديدًا.',
                        'Version loaded as a disabled draft. Review and save a new revision.',
                      ),
                    );
                  }}
                >
                  {t('تحميل', 'Load')} v{v.revision}
                </button>
              ))}
            </div>
          )}
          <WorkflowCanvas
            actions={rule.actions}
            positions={rule.canvas_positions ?? {}}
            onLayout={(canvas_positions) => setRule({ ...rule, canvas_positions })}
          />
          <ConditionsForm
            value={rule.conditions}
            change={(conditions) => edit({ ...rule, conditions })}
          />
          <Steps
            value={rule.actions}
            change={(actions) => edit({ ...rule, actions })}
            secrets={secrets.data.filter((secret) => secret.enabled)}
          />
          <button className="btn btn-primary" disabled={busy||!dirty}>
            {t('حفظ المسار', 'Save sequence')}
          </button>
          </fieldset>
        </form>
      )}
      <details>
        <DisclosureSummary>
          {t('إدارة أسرار التكاملات', 'Manage integration secrets')}
        </DisclosureSummary>
        <form
          className="stack p-3"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget,
              f = new FormData(form);
            void act(async () => {
              await api('/integrations/secrets', {
                method: 'POST',
                body: JSON.stringify({
                  name: f.get('name'),
                  value: f.get('value'),
                  authType: f.get('authType'),
                  headerName: f.get('headerName'),
                  allowedHosts: String(f.get('hosts'))
                    .split(',')
                    .map((host) => host.trim())
                    .filter(Boolean),
                }),
              });
              form.reset();
            });
          }}
        >
          <input
            aria-label={t('اسم السر', 'Secret name')}
            name="name"
            placeholder={t('اسم السر', 'Secret name')}
            required
          />
          <input
            aria-label={t('قيمة السر', 'Secret value')}
            name="value"
            type="password"
            autoComplete="off"
            placeholder={t('القيمة', 'Value')}
            required
          />
          <label className="field">
            {t('طريقة المصادقة', 'Authentication method')}
            <select name="authType" defaultValue="bearer">
              <option value="bearer">Bearer</option>
              <option value="basic">Basic (username:password)</option>
              <option value="header">API key header</option>
              <option value="hmac_sha256">HMAC-SHA256</option>
            </select>
          </label>
          <label className="field">
            {t('ترويسة مفتاح API فقط', 'API key header only')}
            <select name="headerName">
              <option value="X-API-Key">X-API-Key</option>
              <option value="X-Auth-Token">X-Auth-Token</option>
              <option value="Api-Key">Api-Key</option>
            </select>
          </label>
          <p className="muted">
            {t(
              'HMAC يوقّع timestamp.body ويرسل X-Boat-Timestamp وX-Boat-Signature. لا تضع الأسرار في جسم الطلب أو الترويسات الثابتة.',
              'HMAC signs timestamp.body and sends X-Boat-Timestamp and X-Boat-Signature. Keep secrets out of request bodies and static headers.',
            )}
          </p>
          <input
            aria-label={t('المضيفون المسموحون', 'Allowed hosts')}
            name="hosts"
            placeholder="api.example.com"
            required
          />
          <button className="btn" disabled={busy}>
            {t('حفظ مشفّر', 'Save encrypted')}
          </button>
        </form>
        {secrets.data.map((secret) => (
          <div key={secret.id} className="border rounded p-3">
            <p>
              {secret.name} · {secret.auth_type}
              {secret.header_name ? ' / ' + secret.header_name : ''} · v{secret.version} ·{' '}
              {secret.allowed_hosts.join(', ')}
            </p>
            <form
              className="form-actions"
              onSubmit={(e) => {
                e.preventDefault();
                const form=e.currentTarget;const f = new FormData(form);
                if(!window.confirm(t('تدوير السر قد يؤثر على التكاملات. متابعة؟','Rotating this secret may affect integrations. Continue?')))return;
                void act(async () => {
                  await api('/integrations/secrets/' + secret.id, {
                    method: 'PATCH',
                    body: JSON.stringify({ value: f.get('value') }),
                  });form.reset();
                });
              }}
            >
              <input
                required
                type="password"
                name="value"
                autoComplete="off"
                aria-label={t('قيمة بديلة', 'Replacement secret')}
              />
              <button className="btn" disabled={busy}>
                {t('تدوير السر', 'Rotate secret')}
              </button>
              <button
                className="btn"
                type="button"
                disabled={busy}
                onClick={() =>
                  void act(() =>
                    api('/integrations/secrets/' + secret.id, {
                      method: 'PATCH',
                      body: JSON.stringify({ enabled: !secret.enabled }),
                    }),
                  )
                }
              >
                {secret.enabled ? t('إيقاف', 'Disable') : t('تفعيل', 'Enable')}
              </button>
            </form>
          </div>
        ))}
      </details>
      <h3>{t('الأخطاء والاستعادة', 'Failures and recovery')}</h3>
      <div className="form-actions"><input type="search" aria-label={t('بحث الأخطاء','Search failures')} value={failureQuery} maxLength={200} onChange={e=>{setFailureQuery(e.target.value);setFailurePage(1);}}/><select aria-label={t('حالة التنفيذ','Execution status')} value={failureStatus} onChange={e=>{setFailureStatus(e.target.value);setFailurePage(1);}}><option value="">{t('كل الحالات','All statuses')}</option>{['pending','processing','completed','failed'].map(v=><option key={v} value={v}>{v}</option>)}</select></div>
      <button className="btn" onClick={() => failures.reload()}>
        {t('تحديث الأخطاء', 'Refresh failures')}
      </button>
      {failures.loading&&<p role="status">{t('جارٍ التحميل…','Loading…')}</p>}
      {!failures.loading&&!failures.error&&failures.loadedPath===failurePath&&!failures.data.items.length && <p>{t('لا توجد أخطاء مسجلة.', 'No recorded failures.')}</p>}
      {!failures.loading&&!failures.error&&failures.loadedPath===failurePath&&failures.data.items.map((failure) => (
        <article key={failure.id} className="border rounded p-3">
          <strong>
            {failure.name} · {failure.attempts}
          </strong>
          <p>{failure.error}</p>
          <details>
            <DisclosureSummary>{t('سياق التنفيذ', 'Execution context')}</DisclosureSummary>
            <dl className="stack mt-3">
              <div>
                <dt>{t('إصدار القاعدة عند الفشل', 'Failed rule revision')}</dt>
                <dd>
                  {failure.rule_revision ??
                    t('غير مسجل للسجل القديم', 'Not recorded for legacy failures')}
                </dd>
              </div>
              <div>
                <dt>{t('مسار الإجراء', 'Action path')}</dt>
                <dd>
                  <code dir="ltr">{failure.action_path || '—'}</code> ·{' '}
                  {failure.action_type ? automationLabel(failure.action_type, t) : '—'}
                </dd>
              </div>
              <div>
                <dt>{t('معرّف الحدث', 'Event ID')}</dt>
                <dd className="break-all" dir="ltr">
                  {failure.event_id}
                </dd>
              </div>
              <div>
                <dt>{t('معرّف العميل', 'Contact ID')}</dt>
                <dd className="break-all" dir="ltr">
                  {failure.contact_id}
                </dd>
              </div>
            </dl>
          </details>
          <button
            className="btn"
            disabled={busy||!failure.rule_id}
            onClick={async () => {
              if(!canReplace())return;
              let current:Rule;try{current=await api<Rule>('/automations/'+failure.rule_id+'/detail');}catch(e){setError((e as Error).message);return;}
              setRule(current);setSnapshot(JSON.stringify(current));
              setHistory([]);
              setFuture([]);
              setVersions([]);
              setMessage(
                t(
                  'فُتحت القاعدة الحالية. قارن إصدار الفشل بالإصدارات المحفوظة قبل التعديل أو إعادة المحاولة.',
                  'Current rule opened. Compare the failed revision with saved versions before editing or retrying.',
                ),
              );
              if (current.revision === failure.rule_revision && failure.action_path)
                setTimeout(() => {
                  const step = Array.from(
                    document.querySelectorAll<HTMLElement>('[data-step-path]'),
                  ).find((node) => node.dataset.stepPath === failure.action_path);
                  step?.scrollIntoView({ block: 'center' });
                  step?.focus();
                }, 100);
            }}
          >
            {t('فتح القاعدة للمراجعة', 'Open rule for review')}
          </button>
          <p>
            {failure.resolved_at
              ? t('تمت الاستعادة', 'Recovered')
              : statusLabel(failure.event_status, t)}
          </p>
          {!failure.resolved_at && failure.event_status === 'failed' && (
            <button
              className="btn"
              disabled={busy}
              onClick={() => {if(window.confirm(t('تأكيد إعادة محاولة التنفيذ المسجل؟','Retry this recorded execution?')))void act(()=>api('/automations/failures/'+failure.id+'/retry',{method:'POST'}));}}
            >
              {t('إعادة محاولة آمنة', 'Retry safely')}
            </button>
          )}
        </article>
      ))}
      <div className="form-actions"><small>{failures.data.total} · {failurePage}/{Math.max(1,Math.ceil(failures.data.total/20))}</small><button className="btn" disabled={failures.loading||failurePage<=1} onClick={()=>setFailurePage(n=>n-1)}>{t('السابق','Previous')}</button><button className="btn" disabled={failures.loading||failurePage*20>=failures.data.total} onClick={()=>setFailurePage(n=>n+1)}>{t('التالي','Next')}</button></div>
    </section>
  );
}
