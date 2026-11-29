'use client';
import { useState } from 'react';
import { useData } from './useData';
import { useLocale } from '../product/locale';
import { NavIcon } from '../product/NavIcon';
import type { SavedReply } from '../workspace/SavedRepliesPanel';
export function SavedTextPicker({onSelect,disabled=false}:{onSelect:(text:string)=>void|boolean;disabled?:boolean}) {
  const {t}=useLocale();
  const [open,setOpen]=useState(false);
  const [query,setQuery]=useState('');
  const data=useData<SavedReply[]>(open?'/canned-replies':null,[]);
  const rows=data.data.filter(r=>!/\{\{|\}\}/.test(r.content)&&[r.title,r.shortcut,r.content].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="stack">
    <button type="button" className="btn" disabled={disabled} aria-expanded={open} onClick={()=>setOpen(v=>!v)}><NavIcon name="templates"/>{t('اختيار نص محفوظ','Choose saved text')}</button>
    {open&&<div className="card stack"><label className="field">{t('البحث','Search')}<input type="search" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      <small>{t('تُعرض النصوص الثابتة فقط؛ المتغيرات تحتاج محرك تخصيص معتمد.','Only literal text is shown; variables require a supported personalization engine.')}</small>
      {data.error?<p role="alert">{data.error} <button type="button" className="btn" onClick={()=>void data.reload()}>{t('إعادة المحاولة','Retry')}</button></p>:data.loading||data.loadedPath!=='/canned-replies'?<p role="status">{t('جارٍ التحميل…','Loading…')}</p>:rows.length?rows.map(r=><button type="button" className="btn" key={r.id} disabled={disabled} onClick={()=>{if(onSelect(r.content)!==false)setOpen(false)}}>{r.title} · /{r.shortcut}</button>):<p>{t('لا توجد نصوص ثابتة مطابقة.','No matching literal text.')}</p>}
    </div>}
  </div>;
}
