const labels: Record<string, [string, string]> = {
  owner: ['مالك الشركة','Owner'], admin: ['مسؤول','Admin'], agent: ['موظف','Agent'],
  lead: ['عميل محتمل', 'Lead'],
  qualified: ['مؤهل', 'Qualified'],
  customer: ['عميل', 'Customer'],
  inactive: ['غير نشط', 'Inactive'],
  active: ['نشط', 'Active'],
  open: ['مفتوح', 'Open'],
  closed: ['مغلق', 'Closed'],
  uploading: ['جارٍ الرفع', 'Uploading'],
  pending: ['بالانتظار', 'Pending'],
  running: ['قيد التشغيل', 'Running'],
  completed: ['مكتمل', 'Completed'],
  done: ['منجز', 'Done'],
  failed: ['فشل', 'Failed'],
  canceled: ['ملغى', 'Canceled'],
  cancelled: ['ملغى', 'Canceled'],
  draft: ['مسودة', 'Draft'],
  published: ['منشور', 'Published'],
  scheduled: ['مجدول', 'Scheduled'],
  queued: ['في الطابور', 'Queued'],
  sending: ['جارٍ الإرسال', 'Sending'],
  sent: ['أُرسل', 'Sent'],
  delivered: ['تم التسليم', 'Delivered'],
  read: ['مقروء', 'Read'],
  accepted: ['قبله المزود', 'Provider accepted'],
  bounced: ['مرتد', 'Bounced'],
  blocked: ['محظور', 'Blocked'],
  ambiguous: ['نتيجة غامضة', 'Ambiguous'],
  uncertain: ['غير مؤكد', 'Uncertain'],
  reserved: ['محجوز', 'Reserved'],
  started: ['بدأ التنفيذ', 'Started'],
  settled: ['سُوّي الاستخدام', 'Settled'],
  released: ['أُفرج عنه', 'Released'],
  ready: ['جاهز', 'Ready'],
  processing: ['قيد المعالجة', 'Processing'],
  indexing: ['قيد الفهرسة', 'Indexing'],
  archived: ['مؤرشف', 'Archived'],
  verified: ['موثّق', 'Verified'],
  unverified: ['غير موثّق', 'Unverified'],
  won: ['ناجحة', 'Won'],
  lost: ['خاسرة', 'Lost'],
  opted_in: ['موافق', 'Opted in'],
  opted_out: ['منسحب', 'Opted out'],
  trialing: ['فترة تجريبية', 'Trial'],
  past_due: ['متأخر السداد', 'Past due'],
  unpaid: ['غير مدفوع', 'Unpaid'],
  paused: ['متوقف مؤقتًا', 'Paused'],
  skipped: ['تم تجاوزه', 'Skipped'],
  rejected: ['مرفوض', 'Rejected'],
  approved: ['معتمد', 'Approved'],
  APPROVED: ['معتمد', 'Approved'],
  PENDING: ['قيد المراجعة', 'Under review'],
  REJECTED: ['مرفوض', 'Rejected'],
  DRAFT: ['مسودة', 'Draft'],
  expired: ['منتهي', 'Expired'],
  enabled: ['مفعّل', 'Enabled'],
  disabled: ['معطّل', 'Disabled'],
  retired: ['متقاعد', 'Retired'],
};
export function statusLabel(
  status: string | null | undefined,
  t: (ar: string, en: string) => string,
) {
  const pair = status ? labels[status] : null;
  return pair ? t(...pair) : status || '—';
}


/** Semantic tones are presentation only; domain state labels remain unchanged. */
export function statusTone(status: string | null | undefined): 'success' | 'warning' | 'info' | 'danger' | 'neutral' {
  const key = status?.toLowerCase() ?? '';
  if (['active','approved','confirmed','completed','done','delivered','read','sent','accepted','ready','verified','enabled','published','won','opted_in','paid','settled'].includes(key)) return 'success';
  if (['pending','scheduled','queued','reserved','past_due','unpaid','documents_required','uncertain','ambiguous','paused','trialing'].includes(key)) return 'warning';
  if (['running','processing','indexing','uploading','started','in_progress','preparing','shipped'].includes(key)) return 'info';
  if (['failed','rejected','blocked','bounced','lost','cancelled','canceled','expired'].includes(key)) return 'danger';
  return 'neutral';
}
