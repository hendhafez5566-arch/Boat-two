'use client';
import { catchUpMessages } from '../../../lib/inbox-catchup';
import { InboxQuoteDialog } from '../../../components/inbox/InboxQuoteDialog';
import { InboxTemplateDialog } from '../../../components/inbox/InboxTemplateDialog';
import { InboxConversationMenu } from '../../../components/inbox/InboxConversationMenu';
import { InboxFilters, EMPTY_INBOX_FILTERS } from '../../../components/inbox/InboxFilters';
import { InboxFollowupDialog } from '../../../components/inbox/InboxFollowupDialog';
import { InboxContactDialog } from '../../../components/inbox/InboxContactDialog';
import { InboxCustomerPanel } from '../../../components/inbox/InboxCustomerPanel';
import styles from './inbox.module.css';
import { useChannelContext } from '../../../components/product/useChannelContext';
/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ConversationDrafts, sameConversationDraft } from '../../../lib/conversation-drafts';
import { useLocale } from '../../../components/product/locale';
import { Dialog } from '../../../components/product/ProductUI';
import { NavIcon } from '../../../components/product/NavIcon';
import MessageBubble from '../../../components/inbox/MessageBubble';
import { api, getSession } from '../../../lib/api';
import { useSubscriptionUsage, useWorkspaceRealtime } from '../../../components/business/SubscriptionUsageProvider';

type Tab =
  | 'active'
  | 'mine'
  | 'unassigned'
  | 'unread'
  | 'bot'
  | 'closed'
  | 'important'
  | 'archived'
  | 'blocked';
const TABS: [Tab, string, string][] = [
  ['active', 'الكل', 'active'],
  ['mine', 'لي', 'mine'],
  ['unassigned', 'غير معيّنة', 'unassigned'],
  ['unread', 'غير مقروءة', 'unread'],
  ['bot', 'عند البوت', 'bot'],
  ['important', 'مهمة', 'important'],
  ['archived', 'مؤرشفة', 'archived'],
  ['blocked', 'محظورة', 'blocked'],
  ['closed', 'محلولة', 'closed'],
];
const TAB_QUERY: Record<Tab, string> = {
  active: 'status=active',
  mine: 'status=active&assignee=me',
  unassigned: 'status=active&assignee=unassigned',
  unread: 'status=active&unread=true',
  bot: 'status=active&handledBy=bot',
  closed: 'status=closed',
  important: 'view=important',
  archived: 'view=archived',
  blocked: 'view=blocked',
};
const CH: Record<string, string> = {
  telegram: 'Telegram',
  web: 'Web',
  whatsapp: 'WhatsApp',
  facebook: 'Facebook',
  instagram: 'Instagram',
};
const preview = (c: any) =>
  c ? (c.reply?.title ?? c.text ?? (c.media ? `[${c.media.kind}]` : c.location ? '📍' : '')) : '';

export default function Inbox() {
  const { t, language } = useLocale();
  const [quoteConversation, setQuoteConversation] = useState<string | null>(null);
  const [templateConversation, setTemplateConversation] = useState<string | null>(null);
  const [needsReply, setNeedsReply] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [showContext, setShowContext] = useState(false);
  const [followupOpen, setFollowupOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<'name' | 'email' | null>(null);
  const [notesVersion, setNotesVersion] = useState(0);
  const [profileRefresh, setProfileRefresh] = useState(0);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('active');
  useEffect(() => {
    const routeParams = new URLSearchParams(window.location.search);
    setNeedsReply(routeParams.get('needsReply') === 'true');
    if (routeParams.get('assignee'))
      setFilters((f) => ({ ...f, assignee: routeParams.get('assignee') || '' }));
    const restoreTab = () => {
      const value = new URLSearchParams(window.location.search).get('tab');
      setTab(
        value && Object.prototype.hasOwnProperty.call(TAB_QUERY, value) ? (value as Tab) : 'active',
      );
    };
    restoreTab();
    window.addEventListener('popstate', restoreTab);
    return () => window.removeEventListener('popstate', restoreTab);
  }, []);
  function selectTab(next: Tab) {
    const url = new URL(window.location.href);
    if (next === 'active') url.searchParams.delete('tab');
    else url.searchParams.set('tab', next);
    if (url.href !== window.location.href) {
      window.history.pushState(window.history.state, '', url);
    }
    setTab(next);
  }
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState(EMPTY_INBOX_FILTERS);
  const [infoOpen, setInfoOpen] = useState(false);
  const [messageSearch, setMessageSearch] = useState('');
  const [searchMessages, setSearchMessages] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [olderLoading, setOlderLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const skipBottom = useRef(false);
  const threadScroll = useRef<HTMLDivElement>(null);
  const [channelId, setChannelId] = useChannelContext();
  const [items, setItems] = useState<any[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [workspaceRole, setWorkspaceRole] = useState('agent');
  const [counts, setCounts] = useState<any>({});
  const [selId, setSelId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [msgs, setMsgs] = useState<any[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [team, setTeam] = useState<any[]>([]);
  const [channels, setChannels] = useState<any[]>([]);
  const [canned, setCanned] = useState<any[]>([]);
  const [me, setMe] = useState<string>('');
  const [text, setText] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const emojiHost = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!emojiOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (!emojiHost.current?.contains(event.target as Node)) setEmojiOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setEmojiOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', key);
    };
  }, [emojiOpen]);
  const [internal, setInternal] = useState(false);
  const [attach, setAttach] = useState<any>(null);
  const drafts = useRef(new ConversationDrafts());
  const composerState = useRef({ text, internal, attach });
  composerState.current = { text, internal, attach };
  const sendLock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [acting, setActing] = useState(false);
  // A ref locks immediately; React state alone can batch two rapid clicks.
  const actingRef = useRef(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 4000);
    return () => clearTimeout(timer);
  }, [notice]);
  const [error, setError] = useState('');
  const snapshot=useSubscriptionUsage();
  const [syncError,setSyncError]=useState(false),[listError,setListError]=useState(false),[countsError,setCountsError]=useState(false),[metadataErrors,setMetadataErrors]=useState<string[]>([]);
  const metadataGeneration=useRef(0),listGeneration=useRef(0),openGeneration=useRef(0),moreLock=useRef(false);
  const syncNow=useRef<()=>void>(()=>{});
  const [offline,setOffline]=useState(false);
  useEffect(()=>{const update=()=>setOffline(!navigator.onLine);update();window.addEventListener('online',update);window.addEventListener('offline',update);return()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update);};},[]);
  const loadMetadata=useCallback(async()=>{
    const request=++metadataGeneration.current;
    const results=await Promise.allSettled([
      api<{role:string}>('/workspace'),
      api<{user:{id:string}}>('/auth/me'),
      api<{members:any[]}>('/team'),
      api<any[]>('/channels'),
      api<any[]>('/canned-replies'),
    ] as const);
    if(request!==metadataGeneration.current)return;
    const [workspace,profile,roster,availableChannels,replies]=results;
    setWorkspaceRole(workspace.status==='fulfilled'?workspace.value.role:'agent');
    setMe(profile.status==='fulfilled'?profile.value.user.id:'');
    if(roster.status==='fulfilled')setTeam(roster.value.members);
    if(availableChannels.status==='fulfilled')setChannels(availableChannels.value);
    if(replies.status==='fulfilled')setCanned(replies.value);
    setMetadataErrors(results.flatMap((r,i)=>r.status==='rejected'?[['workspace','profile','team','channels','replies'][i]]:[]));
  },[]);

  const [notifPerm, setNotifPerm] = useState<string>('granted');

  const queryParams = new URLSearchParams(TAB_QUERY[tab]);
  if (needsReply) queryParams.set('needsReply', 'true');
  if (q.trim()) queryParams.set('q', q.trim());
  if (channelId) queryParams.set('channelId', channelId);
  for (const key of ['tag', 'sequenceId', 'assignee', 'handledBy', 'orderBy'] as const)
    if (filters[key]) queryParams.set(key, filters[key]);
  if (filters.from) queryParams.set('from', filters.from + 'T00:00:00.000Z');
  if (filters.to) queryParams.set('to', filters.to + 'T23:59:59.999Z');
  const queryKey = queryParams.toString();
  const currentQuery = useRef(queryKey);
  currentQuery.current = queryKey;
  const [listLoading, setListLoading] = useState(true);
  const selRef = useRef<string | null>(null);
  const msgsRef = useRef<any[]>([]);
  const bottom = useRef<HTMLDivElement>(null);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (internal) composerInput.current?.focus();
  }, [internal]);
  selRef.current = selId;
  msgsRef.current = msgs;

  const names = useMemo(
    () => Object.fromEntries(team.map((m) => [m.user_id, m.full_name || m.email])),
    [team],
  );
  const nameOf = useCallback((id?: string) => (id ? (names[id] ?? 'موظف') : 'النظام'), [names]);
  const myAvailability = team.find((m) => m.user_id === me)?.available ?? true;

  const loadList = useCallback(async () => {
    const qs = queryKey,request=++listGeneration.current;
    setListLoading(true);
    try {
      const r = await api<any>(`/conversations?${qs}`);
      if (currentQuery.current !== qs||request!==listGeneration.current) return;
      setListError(false);
      setItems(r.items);
      setNextBefore(r.nextCursor);
    } catch {
      if (currentQuery.current === qs&&request===listGeneration.current){setListError(true);}
    } finally {
      if (currentQuery.current === qs&&request===listGeneration.current) setListLoading(false);
    }
  }, [queryKey]);
  const countsGeneration = useRef(0);
  const countsChannel = useRef(channelId);
  countsChannel.current = channelId;
  const loadCounts = useCallback(async () => {
    const request = ++countsGeneration.current;
    try {
      const counts = await api(
        '/conversations/counts' + (channelId ? '?channelId=' + channelId : ''),
      );
      if (request === countsGeneration.current && countsChannel.current === channelId){setCounts(counts);setCountsError(false);}
    } catch {
      if(request===countsGeneration.current&&countsChannel.current===channelId)setCountsError(true);
    }
  }, [channelId]);

  useEffect(() => {
    if (!getSession()) {
      window.location.href = '/login';
      return;
    }
    void loadMetadata();
    const requested = new URLSearchParams(window.location.search).get('conversation');
    if (requested) setTimeout(() => open(requested), 0);
    if (typeof Notification !== 'undefined') setNotifPerm(Notification.permission);
    const retryMetadata=()=>{void loadMetadata();};window.addEventListener('online',retryMetadata);
    return()=>{window.removeEventListener('online',retryMetadata);++metadataGeneration.current;};
  }, []);

  useEffect(() => {
    const t = setTimeout(loadList, q ? 300 : 0);
    return () => clearTimeout(t);
  }, [loadList, q]);
  useEffect(() => {
    loadCounts();
  }, [loadCounts]);
  useEffect(() => {
    if (skipBottom.current) {
      skipBottom.current = false;
      return;
    }
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [msgs.length, selId]);

  const open = useCallback(async (id: string) => {
    const request=++openGeneration.current;
    if (selRef.current) drafts.current.write(selRef.current, composerState.current);
    const draft = drafts.current.read(id);
    selRef.current = id;
    setDetail(null);
    setDetailLoading(true);
    setFollowupOpen(false);
    setEditingContact(null);
    setEmojiOpen(false);
    setMessageSearch('');
    setMsgs([]);
    setSelId(id);
    setError('');
    setNotice('');
    setText(draft.text);
    setAttach(draft.attach);
    setInternal(draft.internal);
    try {
      const [d, m] = await Promise.all([
        api<any>(`/conversations/${id}`),
        api<any>(`/conversations/${id}/messages?limit=50`),
      ]);
      if (selRef.current !== id||request!==openGeneration.current) return;
      setDetail(d);
      setMsgs(m.items);
      setHasMore(m.hasMore);
      if (d.unread_count > 0) api(`/conversations/${id}/read`, { method: 'POST' }).catch(() => {});
    } catch (e: any) {
      if (selRef.current === id&&request===openGeneration.current) setError(e.message);
    } finally {
      if (selRef.current === id&&request===openGeneration.current) setDetailLoading(false);
    }
  }, []);

  async function moreConversations() {
    if (!nextBefore || listLoading || moreLock.current) return;
    moreLock.current=true;setLoadingMore(true);
    const request=listGeneration.current;
    const qs = `${queryKey}&cursor=${encodeURIComponent(nextBefore)}`;
    try {
      const r = await api<any>(`/conversations?${qs}`);
      if (currentQuery.current !== qs.split('&cursor=')[0]||request!==listGeneration.current) return;
      setItems((cur) => [...cur, ...r.items.filter((x: any) => !cur.some((y) => y.id === x.id))]);
      setNextBefore(r.nextCursor);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      moreLock.current=false;setLoadingMore(false);
    }
  }
  // Reconcile missed SSE events after reconnects and while a tab is visible.
  useEffect(() => {
    let syncing = false,disposed=false;
    async function sync() {
      if (syncing || disposed || document.hidden) return;
      syncing = true;
      try {
        const requests = [loadList(), loadCounts()];
        const id = selRef.current,threadRequest=openGeneration.current;
        if (id) {
          const last = msgsRef.current.reduce((n, x) => Math.max(n, Number(x.seq) || 0), 0);
          requests.push(
            catchUpMessages<any>(last, after => api(`/conversations/${id}/messages?afterSeq=${after}&limit=200`))
              .then((items) => {
                if (!disposed&&selRef.current === id&&threadRequest===openGeneration.current)
                  setMsgs((cur) => [...cur, ...items.filter((x: any) => !cur.some((y) => y.id === x.id))]);
              }),
            api<any>(`/conversations/${id}`).then((detail) => {
              if (!disposed&&selRef.current === id&&threadRequest===openGeneration.current) setDetail(detail);
            }),
          );
        }
        const results=await Promise.allSettled(requests);if(!disposed)setSyncError(results.some(r=>r.status==='rejected'));
      } finally {
        syncing = false;
      }
    }
    syncNow.current=()=>void sync();
    const interval = setInterval(sync, 15000);
    window.addEventListener('online',sync);window.addEventListener('focus',sync);
    return () => {disposed=true;syncNow.current=()=>{};clearInterval(interval);window.removeEventListener('online',sync);window.removeEventListener('focus',sync);};
  }, [loadList, loadCounts]);

  const loadOlder = async () => {
    if (!selId || !msgs.length || olderLoading) return;
    const id = selId;
    const before = msgs[0].seq;
    setOlderLoading(true);
    try {
      const m = await api<any>(`/conversations/${id}/messages?beforeSeq=${before}&limit=50`);
      if (selRef.current !== id) return;
      const height = threadScroll.current?.scrollHeight || 0;
      const older = m.items.filter((x: any) => !msgsRef.current.some((y) => y.id === x.id));
      if (older.length) {
        skipBottom.current = true;
        setMsgs((cur) => [...older, ...cur]);
      }
      setHasMore(m.hasMore);
      requestAnimationFrame(() => {
        if (threadScroll.current && selRef.current === id)
          threadScroll.current.scrollTop += threadScroll.current.scrollHeight - height;
      });
    } catch (e) {
      if (selRef.current === id) setError((e as Error).message);
    } finally {
      setOlderLoading(false);
    }
  };

  // تحديثات لحظية
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(()=>()=>{if(timer.current)clearTimeout(timer.current);++listGeneration.current;++openGeneration.current;},[]);
  const refreshSoon = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      loadList();
      loadCounts();
    }, 400);
  }, [loadList, loadCounts]);

  useWorkspaceRealtime(async (e) => {
    const cur = selRef.current;
    if (e.type === 'message') {
      const m = e.message;
      if (e.conversationId === cur) {
        if (m.isInternal && m.type === 'note') setNotesVersion((value) => value + 1);
        setMsgs((list) =>
          list.some((x) => x.id === m.id)
            ? list
            : [
                ...list,
                {
                  ...m,
                  sender_type: m.senderType,
                  sender_user_id: m.senderUserId,
                  is_internal: m.isInternal,
                  created_at: m.createdAt,
                },
              ],
        );
        if (m.direction === 'in')
          api(`/conversations/${cur}/read`, { method: 'POST' }).catch(() => {});
      }
      if (
        m.direction === 'in' &&
        (document.hidden || e.conversationId !== cur) &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        new Notification('رسالة جديدة', {
          body: preview(m.content) || 'رسالة جديدة',
          tag: e.conversationId,
        });
      }
      refreshSoon();
    } else if (e.type === 'note_changed' && e.conversationId === cur) {
      if (e.source === 'contact') setProfileRefresh((value) => value + 1);
      else {
        setNotesVersion((value) => value + 1);
        updateThreadNote(e.noteId, e.text);
      }
    } else if (e.type === 'message_status') {
      if (e.conversationId === cur)
        setMsgs((list) =>
          list.map((x) =>
            x.id === e.messageId ? { ...x, status: e.status, error: e.error ?? x.error } : x,
          ),
        );
    } else if (e.type === 'conversation') {
      refreshSoon();
      if (e.conversationId === cur) {
        api<any>(`/conversations/${cur}`)
          .then((updated) => {
            if (selRef.current === cur) setDetail(updated);
          })
          .catch(() => {});
        const last = msgsRef.current.reduce((n, x) => Math.max(n, Number(x.seq) || 0), 0);
        catchUpMessages<any>(last, after => api(`/conversations/${cur}/messages?afterSeq=${after}&limit=200`)).then(items => ({ items }))
          .then((r) => {
            if (selRef.current === cur)
              setMsgs((list) => [
                ...list,
                ...r.items.filter((x: any) => !list.some((y) => y.id === x.id)),
              ]);
          })
          .catch(() => {});
      }
    }
  });

  const act = async (path: string, method = 'POST', body?: any, okMsg?: string) => {
    if (actingRef.current) return false;
    actingRef.current = true;
    const actionConversationId = selRef.current;
    setActing(true);
    setError('');
    setNotice('');
    let ok = false;
    try {
      await api(path, { method, body: body ? JSON.stringify(body) : undefined });
      ok = true;
      const stateChange = path.match(/^\/conversations\/([^/]+)(?:\/(read|unread))?$/);
      if (stateChange && (body?.important !== undefined || stateChange[2])) {
        const id = stateChange[1];
        setItems((rows) => rows.map((item) => item.id !== id ? item : {
          ...item,
          ...(body?.important !== undefined ? { important: body.important } : {}),
          ...(stateChange[2] === 'read' ? { unread_count: 0 } : {}),
          ...(stateChange[2] === 'unread' ? { unread_count: Math.max(1, Number(item.unread_count) || 0) } : {}),
        }));
        if (selRef.current === id) setDetail((old: any) => old ? {
          ...old,
          ...(body?.important !== undefined ? { important: body.important } : {}),
          ...(stateChange[2] === 'read' ? { unread_count: 0 } : {}),
          ...(stateChange[2] === 'unread' ? { unread_count: Math.max(1, Number(old.unread_count) || 0) } : {}),
        } : old);
      }
      if (okMsg && selRef.current === actionConversationId) setNotice(okMsg);
    } catch (e: any) {
      if (selRef.current === actionConversationId) setError(e.message);
    } finally {
      actingRef.current = false;
      setActing(false);
    }
    refreshSoon();
    if (actionConversationId && selRef.current === actionConversationId)
      api<any>(`/conversations/${actionConversationId}`)
        .then((updated) => {
          if (selRef.current === actionConversationId) setDetail(updated);
        })
        .catch(() => {});
    return ok;
  };

  async function upload(file: File) {
    const uploadingId = selRef.current;
    setError('');
    setUploading(true);
    const f = new FormData();
    f.append('file', file);
    try {
      const result = await api<any>('/uploads', { method: 'POST', body: f });
      if (selRef.current === uploadingId) setAttach(result);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setUploading(false);
    }
  }

  async function send() {
    if (
      !selId ||
      sendLock.current ||
      busy ||
      uploading ||
      (!internal &&
        (detail?.blocked ||
          (detail?.channel_type === 'whatsapp' &&
            (!detail?.whatsapp_window_expires_at ||
              new Date(detail.whatsapp_window_expires_at) <= new Date()))))
    )
      return;
    if(offline){setError(t('اتصل بالإنترنت قبل الإرسال','Connect to the internet before sending'));return;}
    const sendingId = selId;
    const sentDraft = { ...composerState.current };
    const draftText = text.trim();
    // Internal notes require non-empty text, even when a reply attachment was selected earlier.
    if (!draftText && (internal || !attach)) return;
    sendLock.current = true;
    setBusy(true);
    setError('');
    try {
      if (internal)
        await api(`/conversations/${selId}/notes`, {
          method: 'POST',
          body: JSON.stringify({ text: draftText }),
        });
      else if (attach)
        await api(`/conversations/${selId}/messages`, {
          method: 'POST',
          body: JSON.stringify({
            media: {
              kind: attach.kind,
              url: attach.url,
              filename: attach.filename,
              ...(draftText ? { caption: draftText } : {}),
            },
          }),
        });
      else
        await api(`/conversations/${selId}/messages`, {
          method: 'POST',
          body: JSON.stringify({ text: draftText }),
        });
      drafts.current.clearSent(sendingId, sentDraft);
      if (selRef.current === sendingId && sameConversationDraft(composerState.current, sentDraft)) {
        setText('');
        setAttach(null);
      }
    } catch (e: any) {
      if (selRef.current === sendingId) setError(e.details?.code === 'CONVERSATION_OWNED' ? t('المحادثة مسندة لموظف آخر. اطلب إعادة توزيعها قبل الرد.', 'This conversation belongs to another teammate. Request reassignment before replying.') : e.details?.message ?? e.message);
    } finally {
      sendLock.current = false;
      setBusy(false);
    }
  }

  const windowExpired =
    detail?.channel_type === 'whatsapp' &&
    (!detail?.whatsapp_window_expires_at ||
      new Date(detail.whatsapp_window_expires_at) <= new Date());
  const replyUnavailable = windowExpired || Boolean(detail?.blocked);
  const suggestions =
    text.startsWith('/') && !internal && !replyUnavailable
      ? canned
          .filter(
            (c) =>
              c.shortcut.startsWith(text.slice(1).toLowerCase()) || c.title.includes(text.slice(1)),
          )
          .slice(0, 6)
      : [];
  const fill = (c: any) =>
    setText(c.content.replace(/\{\{\s*(contact\.)?name\s*\}\}/g, detail?.contact_name ?? ''));
  const title = (c: any) => c.contact_name || c.contact_phone || t('زائر', 'Visitor');

  function updateThreadNote(id: string, text?: string) {
    setMsgs((list) =>
      text === undefined
        ? list.filter((note) => note.id !== id)
        : list.map((note) =>
            note.id === id ? { ...note, content: { ...note.content, text } } : note,
          ),
    );
  }

  const customerPanel = detail && selId && (
    <InboxCustomerPanel
      key={detail.id}
      detail={detail}
      notesVersion={notesVersion}
      team={team}
      acting={acting}
      canManage={workspaceRole !== 'agent'}
      act={act}
      refreshToken={profileRefresh}
      onFollowup={() => setFollowupOpen(true)}
      onEditEmail={() => setEditingContact('email')}
      onNoteChanged={(source, id, text) => {
        if (selRef.current !== detail.id) return;
        if (source === 'contact') setProfileRefresh((value) => value + 1);
        else {
          setNotesVersion((value) => value + 1);
          if (id) updateThreadNote(id, text);
        }
      }}
      onRefresh={async () => {
        const id = selRef.current;
        if (id) {
          const d = await api(`/conversations/${id}`);
          if (selRef.current === id) setDetail(d);
        }
      }}
      onError={setError}
    />
  );

  const messageQuery = messageSearch.trim().toLocaleLowerCase();
  const visibleMessages = messageQuery
    ? msgs.filter((message) => preview(message.content).toLocaleLowerCase().includes(messageQuery))
    : msgs;

  return (
    <div className={`premium-inbox ${styles.inbox} ${selId ? styles.threadActive : ''}`}>
      <nav className={styles.rail} aria-label={t('تصفية المحادثات', 'Filter conversations')}>
        <button
          type="button"
          aria-label={t('القائمة', 'Menu')}
          title={t('القائمة', 'Menu')}
          onClick={() => window.dispatchEvent(new Event('boat:toggle-navigation'))}
        >
          <NavIcon name="menu" />
        </button>
        <div className={styles.railTabs}>
          {(
            ['mine', 'active', 'important', 'unread', 'archived', 'blocked', 'closed'] as Tab[]
          ).map((key) => {
            const definition = TABS.find(([value]) => value === key)!;
            const label =
              language === 'ar'
                ? definition[1]
                : {
                    mine: 'Mine',
                    active: 'All',
                    important: 'Important',
                    unread: 'Unread',
                    archived: 'Archived',
                    blocked: 'Blocked',
                    closed: 'Resolved',
                    unassigned: 'Unassigned',
                    bot: 'With bot',
                  }[key];
            return (
              <button
                type="button"
                key={key}
                aria-pressed={tab === key}
                aria-label={label}
                title={`${label}${typeof counts[definition[2]] === 'number' ? ` (${counts[definition[2]]})` : ''}`}
                onClick={() => selectTab(key)}
              >
                <NavIcon
                  name={
                    {
                      mine: 'user',
                      active: 'chat',
                      important: 'star',
                      unread: 'unread',
                      archived: 'archive',
                      blocked: 'blocked',
                      closed: 'check',
                      unassigned: 'team',
                      bot: 'agents',
                    }[key]
                  }
                />
              </button>
            );
          })}
        </div>
        {['owner','admin'].includes(workspaceRole)&&<Link
          href="/dashboard/inbox/settings"
          aria-label={t('الإعدادات', 'Settings')}
          title={t('الإعدادات', 'Settings')}
        >
          <NavIcon name="settings" />
        </Link>}
      </nav>
      <div className={styles.body}>
        {(offline||syncError||listError||countsError||metadataErrors.length>0||snapshot?.connected===false)&&<div role="status" className="notice" style={{padding:'6px 10px',fontSize:12}}>
          {offline?t('لا يوجد اتصال بالإنترنت. احتفظ بالمسودة وحاول بعد عودة الاتصال.','Offline. Keep your draft and retry when connected.'):syncError||listError||countsError?t('قد تكون المحادثات أو العدادات غير محدثة.','Conversations or counters may be out of date.'):metadataErrors.length?t('تعذر تحميل بعض بيانات صندوق الوارد.','Some inbox data could not be loaded.'):t('الاتصال اللحظي غير متاح؛ يجري التحديث الدوري.','Live connection unavailable; periodic refresh is active.')}
          {!offline&&<button type="button" className="btn" onClick={()=>{void loadMetadata();syncNow.current();}}>{t('إعادة المحاولة','Retry sync')}</button>}
        </div>}
        {error && (
          <p role="alert" className="bg-red-50 px-4 py-2 text-red-700">
            {error}
          </p>
        )}
        <div className="flex min-h-0 flex-1">
          {/* ---------- القائمة ---------- */}
          <aside
            className={`${selId ? 'hidden lg:flex' : 'flex'} inbox-list w-full flex-col border-l bg-white lg:w-80`}
          >
            <h1 className={styles.listTitle}><NavIcon name="chat"/>{t('المحادثات', 'Conversations')}</h1>
            <div className="inbox-quick-filters" aria-label={t('قائمة العمل','Work queue')}>
              {(['active','mine','unassigned','unread'] as Tab[]).map(key=><button key={key} type="button" aria-pressed={tab===key&&!needsReply} onClick={()=>{setNeedsReply(false);selectTab(key);}}>{key==='active'?t('الكل','All'):key==='mine'?t('محادثاتي','Mine'):key==='unassigned'?t('غير مسندة','Unassigned'):t('غير مقروءة','Unread')}</button>)}
              <button type="button" aria-pressed={needsReply} onClick={()=>setNeedsReply(!needsReply)}>{t('تنتظر الرد','Awaiting reply')}</button>
            </div>
            <form
              className={styles.searchBar}
              onSubmit={(e) => {
                e.preventDefault();
              }}
            >
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                aria-label={t('بحث المحادثات', 'Search conversations')}
                placeholder={t('ابحث في المحادثات…', 'Search conversations…')}
                className="inbox-search w-full rounded border p-1.5"
              />
              {q && (
                <button type="button" onClick={() => setQ('')} aria-label={t('مسح البحث', 'Clear search')}>
                  <NavIcon name="close" />
                </button>
              )}
              <button
                type="button"
                className={styles.filterButton}
                data-inbox-filter-toggle
                aria-expanded={optionsOpen}
                aria-label={t('الفلاتر', 'Filters')}
                onClick={() => setOptionsOpen((value) => !value)}
              >
                <NavIcon name="filter" />
              </button>
              <button
                type="button"
                aria-label={t('تحديث المحادثات', 'Refresh conversations')}
                onClick={() => {
                  void loadList();
                  void loadCounts();
                }}
              >
                <NavIcon name="refresh" />
              </button>
            </form>
            <InboxFilters
              open={optionsOpen}
              onClose={() => setOptionsOpen(false)}
              value={{ ...filters, channelId }}
              onChange={({ channelId, ...next }) => {
                setChannelId(channelId);
                setFilters(next);
              }}
              channels={channels}
              team={team}
            >
              <label>
                <input
                  type="checkbox"
                  checked={myAvailability}
                  onChange={async (e) => {
                    const available = e.target.checked;
                    try {
                      await api('/team/me/availability', {
                        method: 'PATCH',
                        body: JSON.stringify({ available }),
                      });
                      setTeam((rows) =>
                        rows.map((m) => (m.user_id === me ? { ...m, available } : m)),
                      );
                    } catch (error) {
                      setError((error as Error).message);
                    }
                  }}
                />
                {t('متاح لاستلام المحادثات', 'Available for assignment')}
              </label>
              {notifPerm === 'default' && (
                <button
                  type="button"
                  onClick={() => Notification.requestPermission().then(setNotifPerm)}
                >
                  {t('تفعيل الإشعارات', 'Enable notifications')}
                </button>
              )}
            </InboxFilters>
            <ul className="flex-1 overflow-y-auto">
              {items.map((c) => (
                <li
                  key={c.id}
                  onClick={() => open(c.id)}
                  role="button"
                  tabIndex={0}
                  aria-current={selId === c.id ? 'true' : undefined}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      open(c.id);
                    }
                  }}
                  className={`inbox-item cursor-pointer border-b px-3 py-2 hover:bg-gray-50 ${selId === c.id ? 'is-selected' : ''} ${c.unread_count > 0 ? 'is-unread' : ''} ${c.important ? 'is-important' : ''}`}
                >
                  <div className="inbox-row">
                    <span className="inbox-avatar" aria-hidden="true">
                      {String(title(c)).trim().charAt(0).toUpperCase() || '?'}
                      <span
                        className={styles.channelBadge}
                        title={CH[c.channel_type] || c.channel_type}
                      >
                        <NavIcon
                          name={
                            c.channel_type === 'web'
                              ? 'globe'
                              : c.channel_type === 'whatsapp'
                                ? 'phone'
                                : 'chat'
                          }
                        />
                      </span>
                    </span>
                    <div className="inbox-body">
                      <div className="inbox-line">
                        <strong className="inbox-name truncate" title={title(c)}>{title(c)}</strong>
                        {c.important && (
                          <span className={styles.importantTag} title={t('محادثة مهمة', 'Important conversation')}>
                            <NavIcon name="star" />{t('مهمة', 'Important')}
                          </span>
                        )}
                        <time className="inbox-time" dateTime={c.last_message_at}>
                          {new Date(c.last_message_at).toLocaleString(
                            language === 'ar' ? 'ar-EG' : 'en-US',
                            {
                              year: '2-digit',
                              month: '2-digit',
                              day: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit',
                            },
                          )}
                        </time>
                      </div>
                      <div className="inbox-line">
                        <span className="inbox-preview truncate">
                          {preview(c.last_message) || t('لا توجد رسائل', 'No messages')}
                        </span>
                        {c.unread_count > 0 && (
                          <span
                            className="inbox-badge"
                            aria-label={`${c.unread_count} ${t('غير مقروءة', 'unread')}`}
                          >
                            {c.unread_count}
                          </span>
                        )}
                      </div>
                      <div className="inbox-chips">
                        <span className="inbox-chip is-channel" title={c.channel_name || CH[c.channel_type] || c.channel_type}>
                          {c.channel_name || CH[c.channel_type] || c.channel_type}
                        </span>
                        {tab === 'closed' && (
                          <span className="inbox-chip">{t('مغلقة', 'Closed')}</span>
                        )}
                        <InboxConversationMenu conversation={c} disabled={acting} onAction={act} />
                      </div>
                    </div>
                  </div>
                </li>
              ))}
              {!items.length && (
                <li className="empty" role="status">
                  {listLoading ? (
                    t('جارٍ التحميل…', 'Loading…')
                  ) : q.trim() ||
                    Object.entries(filters).some(([key, value]) => key !== 'orderBy' && !!value) ||
                    channelId ||
                    tab !== 'active' ||
                    Number(counts.active || 0) + Number(counts.closed || 0) > 0 ? (
                    <div className="stack">
                      <p>
                        {t(
                          'لا توجد محادثات تطابق الفلاتر.',
                          'No conversations match these filters.',
                        )}
                      </p>
                      <button
                        className="btn"
                        onClick={() => {
                          setQ('');
                          setFilters(EMPTY_INBOX_FILTERS);
                          setChannelId('');
                          selectTab('active');
                        }}
                      >
                        {t('مسح البحث والفلاتر', 'Clear search and filters')}
                      </button>
                      {Number(counts.closed) > 0 && (
                        <button
                          className="btn"
                          onClick={() => {
                            setQ('');
                            setChannelId('');
                            selectTab('closed');
                          }}
                        >
                          {t('عرض المحادثات المغلقة', 'View closed conversations')}
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="stack">
                      <p>
                        {t(
                          'لا توجد محادثات بعد. ابدأ بربط قناة أو تجربة ويدجت الموقع.',
                          'No conversations yet. Connect a channel or try your website widget.',
                        )}
                      </p>
                      <Link className="btn" href="/dashboard/channels">
                        {t('القنوات وتجربة الويدجت', 'Channels and widget demo')}
                      </Link>
                    </div>
                  )}
                </li>
              )}
            </ul>
            {nextBefore && (
              <button className="p-3 border-t" disabled={loadingMore} onClick={moreConversations}>
                <NavIcon name="refresh"/>{loadingMore
                  ? t('جارٍ التحميل…', 'Loading…')
                  : t('تحميل محادثات أقدم', 'Load older conversations')}
              </button>
            )}
          </aside>

          {/* ---------- الخيط ---------- */}
          <section className={`${selId ? 'flex' : 'hidden lg:flex'} min-w-0 flex-1 flex-col`}>
            {detailLoading ? (
              <div className={styles.empty} role="status">
                {t('جارٍ تحميل المحادثة…', 'Loading conversation…')}
              </div>
            ) : !detail || !selId ? (
              <div className={styles.empty}>
                <span className={styles.emptyIcon}><NavIcon name="inbox"/></span>
                <h1>{t('صندوق الوارد المشترك', 'Shared Inbox')}</h1>
                <h2>
                  {t(
                    'اختر محادثة للبدء',
                    'Select a conversation to get started',
                  )}
                </h2>
                <p>
                  {t(
                    'اختر عميلًا من القائمة لعرض الرسائل والرد وإدارة المتابعات.',
                    'Choose a customer to reply, view messages and manage follow-ups.',
                  )}
                </p>
              </div>
            ) : (
              <>
                <header className={styles.threadHeader}>
                  <button
                    type="button"
                    className={styles.back}
                    aria-label={t('رجوع للقائمة', 'Back to list')}
                    onClick={() => {
                      if (selRef.current)
                        drafts.current.write(selRef.current, composerState.current);
                      selRef.current = null;
                      setSelId(null);
                      setDetail(null);
                    }}
                  >
                    <NavIcon name="undo" />
                  </button>
                  <span className={styles.threadAvatar}>
                    {String(title(detail)).trim().charAt(0).toUpperCase()}
                  </span>
                  <div className={styles.threadIdentity}>
                    <strong>
                      <span className={styles.threadName} title={title(detail)}>{title(detail)}</span>
                      {detail.important && (
                        <span className={styles.importantTag} title={t('محادثة مهمة', 'Important conversation')}>
                          <NavIcon name="star" />{t('مهمة', 'Important')}
                        </span>
                      )}
                      {workspaceRole !== 'agent' && (
                        <button
                          type="button"
                          className={styles.editName}
                          aria-label={t('تعديل اسم العميل', 'Edit customer name')}
                          onClick={() => setEditingContact('name')}
                        >
                          <NavIcon name="edit" />
                        </button>
                      )}
                    </strong>
                    <div className={styles.identityMeta}><small title={detail.contact_phone || detail.channel_name}><bdi>{detail.contact_phone || detail.channel_name}</bdi></small><small className="inbox-handler" data-bot={detail.handled_by==='bot'}>{detail.handled_by==='bot'?t('يديرها البوت','Handled by bot'):t('يديرها الفريق','Handled by team')}</small>
                    {process.env.NEXT_PUBLIC_COMMERCE_CHECKOUT === 'true' &&
                      ['owner', 'admin'].includes(workspaceRole) && detail.channel_id && (
                      <Link href={'/dashboard/commerce?' + new URLSearchParams({
                        conversation: detail.id, channel: detail.channel_id,
                      })}><NavIcon name="commerce"/>{t('إنشاء طلب', 'Create order')}</Link>
                    )}
                  </div></div>
                {infoOpen && (
                  <div className={styles.headerContext}>
                    <dl className={styles.customerStrip}>
                    {[
                      [
                        t('عميل منذ', 'Customer Since'),
                        detail.contact_since
                          ? new Date(detail.contact_since).toLocaleDateString(
                              language === 'ar' ? 'ar-EG' : 'en-US',
                            )
                          : '—',
                        'userClock',
                      ],
                      [
                        t('آخر رسالة واردة', 'Last incoming message'),
                        detail.last_inbound_at
                          ? new Date(detail.last_inbound_at).toLocaleString(
                              language === 'ar' ? 'ar-EG' : 'en-US',
                            )
                          : '—',
                        'eye',
                      ],
                      [
                        t('اللغة', 'Language'),
                        detail.contact_attributes?.language || '—',
                        'language',
                      ],
                      [t('البلد', 'Country'), detail.contact_attributes?.country || '—', 'pin'],
                      [
                        t('المنطقة الزمنية', 'Timezone'),
                        detail.contact_attributes?.timezone || '—',
                        'sessions',
                      ],
                    ].filter(([, value]) => value !== '—').map(([label, value, icon]) => (
                      <div key={label}>
                        <NavIcon name={icon} />
                        <dt>{label}</dt>
                        <dd title={value}>{value}</dd>
                      </div>
                    ))}
                    </dl>
                  </div>
                )}
                  <div className={styles.threadTools}>
                    <button
                      type="button"
                      className={styles.botHeaderControl}
                      data-bot-state={detail.handled_by === 'bot' ? 'running' : 'paused'}
                      disabled={acting || detailLoading}
                      aria-label={detail.handled_by === 'bot'
                        ? t('إيقاف البوت لهذه المحادثة', 'Pause bot for this conversation')
                        : t('تشغيل البوت لهذه المحادثة', 'Resume bot for this conversation')}
                      title={t('التحكم في البوت لهذه المحادثة فقط', 'Bot control for this chat only')}
                      onClick={() => void act(
                        `/conversations/${detail.id}/${detail.handled_by === 'bot' ? 'takeover' : 'release'}`,
                        'POST',
                        undefined,
                        t('تم تحديث البوت لهذه المحادثة.', 'Bot state updated for this conversation.'),
                      )}
                    >
                      <NavIcon name={detail.handled_by === 'bot' ? 'pause' : 'play'} />
                      <span>{detail.handled_by === 'bot'
                        ? t('إيقاف البوت', 'Pause bot')
                        : t('تشغيل البوت', 'Resume bot')}</span>
                    </button>
                    <button
                      type="button"
                      className={styles.starQuickControl}
                      data-important={!!detail.important}
                      disabled={acting}
                      aria-pressed={!!detail.important}
                      title={detail.important ? t('إلغاء التمييز', 'Remove important flag') : t('تمييز كمهمة', 'Mark important')}
                      aria-label={detail.important ? t('إلغاء التمييز', 'Remove important flag') : t('تمييز كمهمة', 'Mark important')}
                      onClick={() => void act(`/conversations/${detail.id}`, 'PATCH', { important: !detail.important })}
                    >
                      <NavIcon name="star" />
                    </button>
                    <button
                      type="button"
                      aria-label={t('بحث الرسائل', 'Search messages')}
                      aria-expanded={searchMessages}
                      onClick={() => {
                        if (searchMessages) setMessageSearch('');
                        setSearchMessages(!searchMessages);
                      }}
                    >
                      <NavIcon name="search" />
                    </button>
                    <button
                      type="button"
                      aria-label={t('تعيين متابعة', 'Set Follow-up')}
                      onClick={() => setFollowupOpen(true)}
                    >
                      <NavIcon name="stopwatch" /><span className={styles.toolLabel}>{t('متابعة','Follow-up')}</span>
                    </button>
                    <button
                      type="button"
                      className={styles.threadActionTrigger}
                      aria-label={t('ملف العميل وإجراءات المحادثة', 'Customer profile and chat actions')}
                      title={t('فتح ملف العميل وإجراءات المحادثة', 'Open customer profile and chat actions')}
                      aria-expanded={actionsOpen || showContext}
                      onClick={() => {
                        if (window.matchMedia('(min-width: 1024px)').matches)
                          setActionsOpen((value) => !value);
                        else setShowContext(true);
                      }}
                    >
                      <NavIcon name="user" />
                      <span className={styles.actionLabel}>{t('ملف العميل', 'Customer')}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={t('إظهار معلومات العميل', 'Toggle customer info')} title={t('بيانات العميل والتوقيت','Customer facts and timing')}
                      aria-expanded={infoOpen}
                      onClick={() => setInfoOpen((v) => !v)}
                    >
                      <NavIcon name="chevron" />
                    </button>
                  </div>
                </header>
                {searchMessages && (
                  <input
                    className={styles.messageSearch}
                    type="search"
                    aria-label={t('بحث داخل الرسائل المحملة', 'Search loaded messages')}
                    placeholder={t('بحث داخل الرسائل المحملة…', 'Search loaded messages…')}
                    value={messageSearch}
                    onChange={(e) => setMessageSearch(e.target.value)}
                  />
                )}

                {notice && (
                  <p className="handoff-notice" role="status">
                    <NavIcon name="circleCheck"/> {notice} <button type="button" aria-label={t('إغلاق الإشعار','Dismiss notification')} onClick={()=>setNotice('')}><NavIcon name="close"/></button>
                  </p>
                )}
                {acting && (
                  <p className="handoff-notice is-busy" role="status">
                    {t('جارٍ التنفيذ…', 'Working…')}
                  </p>
                )}
                <div ref={threadScroll} className="thread-msgs flex-1 overflow-y-auto p-3">
                  {hasMore && (
                    <button
                      onClick={loadOlder}
                      disabled={olderLoading}
                      className="mx-auto mb-2 block rounded border bg-white px-3 py-1 text-xs"
                    >
                      {t('تحميل رسائل أقدم', 'Load older messages')}
                    </button>
                  )}
                  {messageQuery && !visibleMessages.length && (
                    <p className="empty" role="status">{t(
                      'لا توجد رسائل محمّلة تطابق البحث.',
                      'No loaded messages match your search.',
                    )}</p>
                  )}
                  {visibleMessages.map((m, index) => {
                      const created = new Date(m.created_at ?? m.createdAt);
                      const previous = index > 0
                        ? new Date(visibleMessages[index - 1].created_at ?? visibleMessages[index - 1].createdAt)
                        : null;
                      const startsDay = !previous || created.toDateString() !== previous.toDateString();
                      return (
                        <Fragment key={m.id}>
                          {startsDay && (
                            <div className="msg-day-separator" role="separator">
                              {created.toLocaleDateString(language === 'ar' ? 'ar-EG' : 'en-US', {
                                weekday: 'short',
                                day: 'numeric',
                                month: 'short',
                                year: 'numeric',
                              })}
                            </div>
                          )}
                          <MessageBubble m={m} conversationId={selId} name={nameOf} />
                        </Fragment>
                      );
                    })}
                  <div ref={bottom} />
                </div>

                <div className={`composer border-t bg-white p-2 ${internal ? 'is-note' : ''}`}>
                  <div className={styles.composerToolbar}>
                  <div
                    className="composer-modes"
                    role="group"
                    aria-label={t('نوع الرسالة', 'Message type')}
                  >
                    <button
                      type="button"
                      aria-pressed={!internal}
                      className={!internal ? 'is-on' : ''}
                      onClick={() => setInternal(false)}
                    >
                      <NavIcon name="chat"/>{t('رد', 'Reply')}
                    </button>
                    <button
                      type="button"
                      aria-pressed={internal}
                      className={internal ? 'is-on is-note' : ''}
                      onClick={() => setInternal(true)}
                    >
                      <NavIcon name="audit"/>{t('ملاحظة', 'Note')}
                    </button>
                  </div>
                  {!internal && selId && (
                    <button type="button" className="btn" onClick={() => setQuoteConversation(selId)}>
                      <NavIcon name="commerce" />{t('عرض سعر من الكتالوج', 'Catalog quote')}
                    </button>
                  )}
                  {quoteConversation && quoteConversation === selId && (
                    <InboxQuoteDialog key={quoteConversation} conversationId={quoteConversation} customer={title(detail)}
                      close={() => setQuoteConversation(null)}
                      interactive={!replyUnavailable && detail.channel_type === 'whatsapp'}
                      insert={replyUnavailable ? undefined : draft => {
                        setInternal(false);
                        setText(current => current.trim() ? current + '\n\n' + draft : draft);
                        setQuoteConversation(null);
                      }}
                    />
                  )}
                  {!internal && !detail.blocked && detail.channel_type === 'whatsapp' && selId && (
                    <button type="button" className="btn" onClick={() => setTemplateConversation(selId)}>
                      <NavIcon name="whatsapp"/>{t('قالب واتساب', 'WhatsApp template')}
                    </button>
                  )}
                  {templateConversation && templateConversation === selId && (
                    <InboxTemplateDialog key={selId} conversationId={selId}
                      manageHref={['owner', 'admin'].includes(workspaceRole) ? `/dashboard/channels/${detail.channel_id}/templates` : undefined}
                      close={() => setTemplateConversation(null)} />
                  )}
                  </div>
                  {internal && (
                    <p className="composer-note-banner" role="status">
                      {t(
                        'ملاحظة داخلية — لن يراها العميل.',
                        'Internal note — the customer will not see this.',
                      )}
                    </p>
                  )}
                  {error && (
                    <p className="mb-1 text-xs text-red-600" role="alert">
                      {error}
                    </p>
                  )}
                  {replyUnavailable && !internal && (
                    <div className="mb-1 rounded bg-amber-50 p-2 text-xs text-amber-800">
                      <p role="status">
                        {detail.blocked
                          ? t(
                              'المحادثة محظورة. يمكنك إضافة ملاحظة داخلية.',
                              'This conversation is blocked. You can add an internal note.',
                            )
                          : t(
                              'انتهت نافذة واتساب. استخدم قالبًا معتمدًا أو أضف ملاحظة داخلية.',
                              'The WhatsApp window has expired. Use an approved template or add an internal note.',
                            )}
                      </p>
                      <button type="button" className="btn mt-2" onClick={() => setInternal(true)}>
                        {t('إضافة ملاحظة داخلية', 'Add internal note')}
                      </button>
                    </div>
                  )}
                  {detail.handled_by === 'bot' && !internal && (
                    <p className="sr-only" id="inbox-takeover-hint">
                      {t(
                        'البوت يتولى هذه المحادثة. إرسال رد يستلمها تلقائيًا.',
                        'The bot handles this conversation. Sending a reply takes over automatically.',
                      )}
                    </p>
                  )}
                  {suggestions.length > 0 && (
                    <ul
                      className="composer-suggest mb-1 rounded border bg-white shadow"
                      aria-label={t('الردود الجاهزة', 'Saved replies')}
                    >
                      {suggestions.map((s) => (
                        <li
                          key={s.id}
                          onClick={() => fill(s)}
                          className="cursor-pointer px-2 py-1 hover:bg-gray-100"
                        >
                          <strong>/{s.shortcut}</strong> — {s.title}
                        </li>
                      ))}
                    </ul>
                  )}
                  {attach && (
                    <div className="composer-attached mb-1 flex items-center gap-2 rounded bg-gray-100 px-2 py-1 text-xs">
                      <NavIcon name="knowledge" /> {attach.filename}
                      <button
                        aria-label={t('إزالة المرفق', 'Remove attachment')}
                        onClick={() => setAttach(null)}
                        className="text-red-600"
                      >
                        ×
                      </button>
                    </div>
                  )}
                  <div className={replyUnavailable && !internal ? undefined : 'composer-row'} hidden={replyUnavailable && !internal}>
                    <textarea
                      ref={composerInput}
                      aria-label={t('محرر الرد', 'Reply composer')}
                      aria-describedby={
                        detail.handled_by === 'bot' && !internal ? 'inbox-takeover-hint' : undefined
                      }
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          send();
                        }
                      }}
                      rows={2}
                      disabled={!internal && (!!windowExpired || !!detail?.blocked)}
                      placeholder={
                        internal
                          ? t(
                              'اكتب ملاحظة داخلية (لا يراها العميل)…',
                              'Write an internal note (hidden from customer)…',
                            )
                          : t(
                              'اكتب ردّاً… (اكتب / للردود الجاهزة)',
                              'Write a reply… (type / for saved replies)',
                            )
                      }
                      className="composer-input flex-1 rounded border p-2"
                    />
                    {!internal && (
                      <div ref={emojiHost} className={styles.emojiHost}>
                        <button
                          type="button"
                          className={styles.emojiButton}
                          aria-label={t('رموز تعبيرية', 'Emoji')}
                          aria-expanded={emojiOpen}
                          disabled={!!windowExpired || !!detail.blocked}
                          onClick={() => setEmojiOpen((value) => !value)}
                        >
                          <NavIcon name="smile" />
                        </button>
                        {emojiOpen && (
                          <div
                            className={styles.emojiPicker}
                            role="group"
                            aria-label={t('اختيار رمز تعبيري', 'Choose emoji')}
                          >
                            {[
                              '😀',
                              '😊',
                              '😍',
                              '👍',
                              '🙏',
                              '❤️',
                              '🎉',
                              '✅',
                              '👋',
                              '🌹',
                              '🤝',
                              '🤔',
                            ].map((emoji) => (
                              <button
                                type="button"
                                key={emoji}
                                aria-label={emoji}
                                onClick={() => {
                                  const input = composerInput.current;
                                  const start = input?.selectionStart ?? text.length;
                                  const end = input?.selectionEnd ?? text.length;
                                  setText(text.slice(0, start) + emoji + text.slice(end));
                                  setEmojiOpen(false);
                                  requestAnimationFrame(() => {
                                    input?.focus();
                                    input?.setSelectionRange(
                                      start + emoji.length,
                                      start + emoji.length,
                                    );
                                  });
                                }}
                              >
                                {emoji}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    <div className="composer-actions">
                      <label
                        className={`composer-attach ${internal ? 'is-disabled' : ''}`}
                        title={t('إرفاق ملف', 'Attach file')}
                      >
                        <NavIcon name="plus" />
                        <span className="sr-only">{t('إرفاق', 'Attach')}</span>
                        <input
                          aria-label={t('إرفاق ملف', 'Attach file')}
                          type="file"
                          hidden
                          onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
                          disabled={internal || uploading || !!windowExpired || !!detail.blocked}
                        />
                      </label>
                      <button
                        onClick={send}
                        disabled={
                          busy ||
                          uploading ||
                          (!text.trim() && (internal || !attach)) ||
                          (!internal && (!!detail?.blocked || !!windowExpired))
                        }
                        className={`composer-send ${internal ? 'is-note' : ''}`}
                      >
                        {busy ? (
                          '…'
                        ) : internal ? (
                          t('حفظ الملاحظة', 'Save note')
                        ) : (
                          <>
                            <NavIcon name="campaigns" />
                            <span className="sr-only">{t('إرسال', 'Send')}</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}
          </section>

          {detail && (
            <>
              <InboxFollowupDialog
                key={`followup-${detail.id}`}
                open={followupOpen}
                detail={detail}
                onClose={() => setFollowupOpen(false)}
                onSaved={async () => {
                  setProfileRefresh((value) => value + 1);
                }}
              />
              <InboxContactDialog
                key={`contact-${detail.id}`}
                field={editingContact}
                contactId={detail.contact_id}
                onClose={() => setEditingContact(null)}
                onSaved={async () => {
                  const id = selRef.current;
                  if (!id) return;
                  const updated = await api(`/conversations/${id}`);
                  if (selRef.current === id) {
                    setDetail(updated);
                    setProfileRefresh((value) => value + 1);
                  }
                  await loadList();
                }}
              />
            </>
          )}
          {/* ---------- تفاصيل العميل ---------- */}
          <div className="hidden lg:contents">{actionsOpen && !showContext && customerPanel}</div>
          {showContext && !!detail && (
            <Dialog
              open={true}
              onClose={() => setShowContext(false)}
              title={t('ملف العميل', 'Customer profile')}
            >
              {customerPanel}
            </Dialog>
          )}
        </div>
      </div>
    </div>
  );
}
