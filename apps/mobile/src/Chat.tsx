import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, AppState, BackHandler, FlatList, Keyboard, Linking, KeyboardAvoidingView, Platform, Pressable,
  RefreshControl, StyleSheet, Text, TextInput, View,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getSession, request } from './api';
import type { Conversation, ConversationDetail, Message } from './models';
import { calendar, channelName, clock, messagePreview } from './models';
import { TemplatesSheet } from './Templates';
import { Banner, C, IconButton, Pill, Placeholder, RoundAvatar, ScreenHeader, StatusChip } from './ui';

type InboxFilter = 'all' | 'mine' | 'unread' | 'unassigned' | 'bot' | 'closed';
const filters: { id: InboxFilter; name: string; query: string }[] = [
  { id: 'all', name: 'الكل', query: 'status=active' },
  { id: 'mine', name: 'محادثاتي', query: 'status=active&assignee=me' },
  { id: 'unread', name: 'غير مقروء', query: 'status=active&unread=true' },
  { id: 'unassigned', name: 'بدون موظف', query: 'status=active&assignee=unassigned' },
  { id: 'bot', name: 'عند البوت', query: 'status=active&handledBy=bot' },
  { id: 'closed', name: 'مغلقة', query: 'status=closed' },
];

function ConversationStatus({ item }: { item: Conversation }) {
  if (item.status === 'closed') return <StatusChip label="مغلقة" tone="gray" icon="checkmark-circle-outline" />;
  if (item.status === 'pending') return <StatusChip label="بانتظار المتابعة" tone="amber" icon="time-outline" />;
  if (item.handled_by === 'bot') return <StatusChip label="البوت يتابع" tone="purple" icon="hardware-chip-outline" />;
  if (!item.assigned_to) return <StatusChip label="بدون موظف" tone="amber" icon="person-add-outline" />;
  return <StatusChip label={item.assignee_name || 'مع موظف'} tone="mint" icon="person-outline" />;
}

const channelTones = {
  whatsapp: 'mint', instagram: 'rose', telegram: 'cyan', facebook: 'blue', web: 'gray',
} as const;

function ChannelChip({ channel }: { channel: string }) {
  return <StatusChip variant="channel" label={channelName(channel)} tone={channelTones[channel as keyof typeof channelTones] ?? 'gray'} icon="chatbubble-outline" />;
}

export function ChatList({ onOpen, onExpired, initialFilter = 'mine' }: { onOpen: (item: Conversation) => void; onExpired: () => void; initialFilter?: InboxFilter }) {
  const [filter, setFilter] = useState<InboxFilter>(initialFilter);
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<Conversation[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const inFlight = useRef(false);
  const generation = useRef(0);
  const paged = useRef(false);
  const pageCursor = useRef<string | null>(null);
  const query = useCallback((next?: string) => {
    const selected = filters.find(item => item.id === filter) ?? filters[0];
    const params = new URLSearchParams(selected.query);
    params.set('limit', '40');
    if (search.trim()) params.set('q', search.trim());
    if (next) params.set('cursor', next);
    return '/conversations?' + params.toString();
  }, [filter, search]);

  const load = useCallback(async (mode: 'first' | 'more' | 'poll' = 'first') => {
    const next = pageCursor.current;
    if (mode !== 'first' && (inFlight.current || (mode === 'more' && !next))) return;
    const token = ++generation.current;
    inFlight.current = true;
    setRefreshing(mode === 'first');
    setLoadingMore(mode === 'more');
    try {
      const result = await request<{ items: Conversation[]; nextCursor: string | null }>(query(mode === 'more' ? next ?? undefined : undefined));
      if (token !== generation.current) return;
      setItems(previous => {
        if (mode === 'more') {
          const existing = new Set(previous.map(item => item.id));
          return [...previous, ...result.items.filter(item => !existing.has(item.id))];
        }
        return result.items;
      });
      if (mode === 'more') paged.current = true;
      if (mode === 'first') paged.current = false;
      pageCursor.current = result.nextCursor;
      setCursor(result.nextCursor);
      setError('');
    } catch (e) {
      if (token !== generation.current) return;
      setError(e instanceof Error ? e.message : 'تعذر تحميل المحادثات');
      if (!getSession()) onExpired();
    } finally {
      if (token === generation.current) {
        inFlight.current = false;
        setRefreshing(false);
        setLoadingMore(false);
      }
    }
  }, [query, onExpired]);

  useEffect(() => {
    ++generation.current;
    inFlight.current = true;
    paged.current = false;
    pageCursor.current = null;
    setCursor(null);
    setItems([]);
    setRefreshing(true);
    const initial = setTimeout(() => void load(), 220);
    const timer = setInterval(() => {
      if (AppState.currentState === 'active' && !paged.current) void load('poll');
    }, 7000);
    const resume = AppState.addEventListener('change', state => {
      if (state === 'active') void load();
    });
    return () => { clearTimeout(initial); clearInterval(timer); resume.remove(); ++generation.current; };
  }, [load]);

  const renderConversation = ({ item }: { item: Conversation }) => (
    <Pressable accessibilityRole="button" accessibilityLabel={'فتح محادثة ' + item.contact_name}
      onPress={() => onOpen(item)} style={[s.chatItem, item.unread_count > 0 && s.chatItemUnread]}>
      <View style={s.chatMeta}>
        <Text style={s.stamp}>{calendar(item.last_message_at)}</Text>
        <Text style={s.stamp}>{clock(item.last_message_at)}</Text>
        {item.unread_count > 0 && <View style={s.unread}><Text style={s.unreadText}>{item.unread_count > 99 ? '99+' : item.unread_count}</Text></View>}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={s.chatTitleRow}>
          <Text numberOfLines={1} style={s.chatTitle}>{item.contact_name || item.contact_phone || 'عميل'}</Text>
          {item.important && <Ionicons name="star" color="#E3A53E" size={14} />}
        </View>
        <Text numberOfLines={1} style={s.preview}>{messagePreview(item.last_message) || 'ابدأ متابعة المحادثة'}</Text>
        <View style={s.chips}><ConversationStatus item={item} /><ChannelChip channel={item.channel_type} /></View>
      </View>
      <RoundAvatar name={item.contact_name} size={54} />
    </Pressable>
  );

  return <View style={s.page}>
    <ScreenHeader title="المحادثات" subtitle="صندوق الوارد · Bot Two Team" icon="chatbubbles-outline" onRefresh={() => void load()} />
    <View style={s.searchBox}>
      <Ionicons name="search-outline" size={20} color={C.muted} />
      <TextInput value={search} onChangeText={setSearch} maxLength={100} placeholder="ابحث بالاسم أو رقم الهاتف..."
        placeholderTextColor={C.muted} style={s.searchInput} textAlign="right"
        accessibilityLabel="البحث في المحادثات" />
    </View>
    <View style={s.filters}>
      {filters.map(f => <Pill key={f.id} selected={f.id === filter} onPress={() => setFilter(f.id)}>{f.name}</Pill>)}
    </View>
    {error ? <Banner text={error} danger /> : null}
    <FlatList data={items} keyExtractor={item => item.id} renderItem={renderConversation}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load()} tintColor={C.green} />}
      ListEmptyComponent={!refreshing ? <Placeholder text="لا توجد محادثات ضمن هذا الفلتر" action="تحديث" onPress={() => void load()} /> : undefined}
      ListFooterComponent={cursor ? <Pressable disabled={loadingMore} onPress={() => void load('more')} style={s.loadOlder}>
        <Text style={{ color: C.green }}>{loadingMore ? 'جارٍ التحميل...' : 'عرض محادثات أكثر'}</Text>
      </Pressable> : undefined}
      contentContainerStyle={s.inboxList} />
  </View>;
}

type UploadedMedia = {
  url: string;
  kind: 'image' | 'video' | 'audio' | 'file';
  filename: string;
  mime: string;
};

function MessageBubble({ item }: { item: Message }) {
  if (item.is_internal || item.type === 'event') {
    return <View style={s.eventWrap}><Text style={s.eventText}>{messagePreview(item.content) || 'تحديث داخلي'}</Text></View>;
  }
  const mine = item.direction === 'out';
  const failed = item.status === 'failed' || item.status === 'error';
  const queued = item.status === 'queued' || item.status === 'pending';
  const content = item.content || {};
  const mediaUrl = content.media?.url;
  const canOpenMedia = Boolean(mediaUrl?.startsWith('https://'));
  return <View style={[s.bubbleRow, mine ? s.bubbleMineRow : s.bubbleOtherRow]}>
    <View style={[s.bubble, mine ? s.bubbleMine : s.bubbleOther]}>
      {content.text ? <Text style={s.bubbleText}>{content.text}</Text> : null}
      {content.media ? <Pressable style={s.mediaHint} accessibilityRole={canOpenMedia ? 'link' : undefined}
        disabled={!canOpenMedia} onPress={() => {
          if (mediaUrl) void Linking.openURL(mediaUrl).catch(() => Alert.alert('تعذر فتح المرفق'));
        }}>
        <Ionicons name={content.media.kind === 'audio' ? 'mic-outline' : content.media.kind === 'image' ? 'image-outline' : 'attach-outline'} size={17} color={C.green} />
        <Text style={{ color: C.green, marginLeft: 5 }}>{messagePreview(content)}</Text>
      </Pressable> : null}
      {!content.text && !content.media && <Text style={s.bubbleText}>{messagePreview(content)}</Text>}
      <View style={s.bubbleFooter}>
        <Text style={s.bubbleTime}>{clock(item.created_at)}</Text>
        {mine && <Ionicons accessibilityLabel={failed ? 'فشل التسليم' : queued ? 'بانتظار الإرسال' : item.status === 'read' ? 'مقروءة' : item.status === 'delivered' ? 'تم التسليم' : 'أرسلت'}
          name={failed ? 'alert-circle-outline' : queued ? 'time-outline' : ['read', 'delivered'].includes(item.status) ? 'checkmark-done' : 'checkmark'}
          size={15} color={failed ? C.red : item.status === 'read' ? C.blue : C.muted} />}
      </View>
    </View>
  </View>;
}

export function ChatRoom({ conversation, onBack, onExpired }: {
  conversation: Conversation; onBack: () => void; onExpired: () => void;
}) {
  const { top } = useSafeAreaInsets();
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [sendError, setSendError] = useState('');
  const [noteMode, setNoteMode] = useState(false);
  const [note, setNote] = useState('');
  const [panel, setPanel] = useState<'menu' | 'contact' | 'quick' | null>(null);
  const [followUp, setFollowUp] = useState<{ title: string; hours: number } | null>(null);
  const [attachment, setAttachment] = useState<DocumentPicker.DocumentPickerAsset | null>(null);
  const uploaded = useRef<UploadedMedia | null>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [loadingOlder, setLoadingOlder] = useState(false);
  const list = useRef<FlatList<Message>>(null);
  const polling = useRef<Promise<void> | null>(null);
  const sendingNow = useRef(false);
  const loadingHistory = useRef(false);
  const loadedOlder = useRef(false);
  const nearBottom = useRef(true);
  const scrollForComposer = useRef(false);
  const scrollToLatest = useCallback(() => {
    requestAnimationFrame(() => list.current?.scrollToEnd({ animated: false }));
  }, []);
  const id = conversation.id;

  const reload = useCallback(async (afterChange = false) => {
    if (polling.current) {
      await polling.current;
      if (!afterChange) return;
    }
    const pending = (async () => {
      try {
        const [info, page] = await Promise.all([
          request<ConversationDetail>('/conversations/' + id),
          request<{ items: Message[]; hasMore: boolean }>('/conversations/' + id + '/messages?limit=100'),
        ]);
        setDetail(info);
        setMessages(current => {
          if (!page.items.length) return current;
          const firstSeq = Number(page.items[0].seq);
          const earlier = current.filter(message => Number(message.seq) < firstSeq);
          return [...earlier, ...page.items];
        });
        if (!loadedOlder.current) setHasMore(page.hasMore);
        if (info.unread_count > 0) void request('/conversations/' + id + '/read', 'POST').catch(() => undefined);
        setNotice('');
      } catch (e) {
        setNotice(e instanceof Error ? e.message : 'تعذر تحميل الرسائل');
        if (!getSession()) onExpired();
      }
    })();
    polling.current = pending;
    try { await pending; }
    finally { if (polling.current === pending) polling.current = null; }
  }, [id, onExpired]);

  useEffect(() => {
    void reload();
    const timer = setInterval(() => { if (AppState.currentState === 'active') void reload(); }, 4000);
    return () => clearInterval(timer);
  }, [reload]);

  useEffect(() => {
    const keyboard = Keyboard.addListener('keyboardDidShow', () => {
      if (scrollForComposer.current) scrollToLatest();
    });
    return () => keyboard.remove();
  }, [scrollToLatest]);

  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (panel) setPanel(null);
      else if (followUp) setFollowUp(null);
      else onBack();
      return true;
    });
    return () => back.remove();
  }, [panel, followUp, onBack]);

  async function older() {
    if (!hasMore || !messages[0] || loadingHistory.current) return;
    loadingHistory.current = true;
    nearBottom.current = false;
    setLoadingOlder(true);
    try {
      const page = await request<{ items: Message[]; hasMore: boolean }>(
        '/conversations/' + id + '/messages?limit=100&beforeSeq=' + messages[0].seq,
      );
      loadedOlder.current = true;
      setMessages(current => [...page.items.filter(item => !current.some(m => m.id === item.id)), ...current]);
      setHasMore(page.hasMore);
    } catch (e) { Alert.alert('تعذر التحميل', String(e)); }
    finally { loadingHistory.current = false; setLoadingOlder(false); }
  }

  const latest = detail ?? conversation;
  const expiry = detail?.whatsapp_window_expires_at ? Date.parse(detail.whatsapp_window_expires_at) : NaN;
  const whatsappExpired = Boolean(detail) && latest.channel_type === 'whatsapp' && !(expiry > Date.now());
  const composeBlocked = !detail || (!noteMode && (whatsappExpired || latest.status === 'closed'));
  const draft = noteMode ? note : reply;

  async function submit() {
    const text = draft.trim();
    if ((!text && (!attachment || noteMode)) || sendingNow.current || composeBlocked) return;
    sendingNow.current = true;
    setSending(true);
    setSendError('');
    try {
      let payload: object = { text };
      if (attachment && !noteMode) {
        if (!uploaded.current) {
          const form = new FormData();
          const file = { uri: attachment.uri, type: attachment.mimeType || 'application/octet-stream', name: attachment.name };
          form.append('file', file as unknown as Blob);
          uploaded.current = await request<UploadedMedia>('/uploads', 'POST', form);
        }
        const { url, kind, filename, mime } = uploaded.current;
        payload = { media: { url, kind, filename, mimeType: mime, ...(text ? { caption: text } : {}) } };
      }
      await request('/conversations/' + id + (noteMode ? '/notes' : '/messages'), 'POST', payload);
      if (noteMode) setNote('');
      else {
        setReply(''); setAttachment(null); uploaded.current = null;
      }
      nearBottom.current = true;
      await reload(true);
      scrollToLatest();
    } catch (e) {
      setSendError(e instanceof Error ? e.message : 'راجع الاتصال والصلاحيات');
      if (!getSession()) onExpired();
    } finally { sendingNow.current = false; setSending(false); }
  }

  async function attach() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['image/*', 'audio/*', 'video/mp4', 'application/pdf'],
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const file = result.assets[0];
      if ((file.size ?? 0) > 10 * 1024 * 1024) {
        setSendError('الحد الأقصى للمرفق ١٠ ميجابايت.');
        return;
      }
      if (reply.trim().length > 1024) {
        setSendError('اختصر تعليق المرفق إلى ١٠٢٤ حرفًا.');
        return;
      }
      setSendError('');
      uploaded.current = null;
      setPanel(null);
      setAttachment(file);
    } catch {
      setSendError('تعذر اختيار الملف.');
    }
  }

  async function action(label: string, endpoint: string, method: 'POST' | 'PATCH', body?: object) {
    if (actionBusy) return;
    setActionBusy(true);
    setPanel(null);
    try {
      await request(endpoint, method, body);
      await reload(true);
    } catch (e) {
      Alert.alert('تعذر تنفيذ ' + label, e instanceof Error ? e.message : 'غير مسموح بالإجراء');
      if (!getSession()) onExpired();
    } finally { setActionBusy(false); }
  }
  async function saveFollowUp() {
    if (!followUp?.title.trim() || !detail?.contact_id || actionBusy) return;
    setActionBusy(true);
    try {
      await request('/crm/tasks', 'POST', {
        contactId: detail.contact_id,
        title: followUp.title.trim(),
        dueAt: new Date(Date.now() + followUp.hours * 60 * 60 * 1000).toISOString(),
        priority: 'normal',
      });
      setFollowUp(null);
      Alert.alert('تمت إضافة مهمة المتابعة', 'هتلاقيها في قسم المهام.');
    } catch (error) {
      Alert.alert('تعذر إضافة المهمة', error instanceof Error ? error.message : 'حاول مجددًا.');
      if (!getSession()) onExpired();
    } finally { setActionBusy(false); }
  }

  const handle = detail?.handled_by ?? conversation.handled_by;
  const contact = detail?.contact_name || conversation.contact_name || 'عميل';
  return <KeyboardAvoidingView style={s.room} behavior={Platform.OS === 'web' ? undefined : 'padding'} keyboardVerticalOffset={top}>
    <View style={s.roomHeader}>
      <IconButton name="arrow-back" label="الرجوع للمحادثات" color="white" onPress={onBack} />
      <Pressable accessibilityRole="button" accessibilityLabel="بيانات العميل" onPress={() => setPanel(current => current === 'contact' ? null : 'contact')} style={{ flex: 1, alignItems: 'flex-end', marginRight: 8 }}>
        <Text numberOfLines={1} style={s.roomName}>{contact}</Text>
        <Text style={s.roomSubtitle}>{channelName(detail?.channel_type || conversation.channel_type)}</Text>
      </Pressable>
      <RoundAvatar name={contact} size={40} />
      <IconButton name="ellipsis-vertical" label="إجراءات المحادثة" color="white" disabled={sending} onPress={() => { Keyboard.dismiss(); setPanel(current => current === 'menu' ? null : 'menu'); }} />
    </View>
    <View style={s.roomTools}>
      <Pressable disabled={actionBusy || !detail} accessibilityRole="button" style={[s.takeover, handle === 'bot' ? s.takeoverHuman : s.takeoverBot]}
        onPress={() => void action(handle === 'bot' ? 'الاستلام' : 'الإرجاع للبوت',
          '/conversations/' + id + (handle === 'bot' ? '/takeover' : '/release'), 'POST')}>
        <Text style={[s.takeoverLabel, { color: handle === "bot" ? C.green : C.purple }]}>{handle === 'bot' ? 'استلام المحادثة' : 'إرجاع للبوت'}</Text>
        <Ionicons name={handle === 'bot' ? 'hand-left-outline' : 'hardware-chip-outline'} color={handle === "bot" ? C.green : C.purple} size={15} />
      </Pressable>
      <StatusChip label={handle === "bot" ? "البوت يرد" : "موظف يتابع"} tone={handle === "bot" ? "purple" : "mint"}
        icon={handle === "bot" ? "hardware-chip-outline" : "person-outline"} />
    </View>
    {notice ? <Banner text={notice} danger /> : null}
    {whatsappExpired && <Banner text="انتهت نافذة رد واتساب (24 ساعة). اختَر قالبًا معتمدًا لمتابعة المحادثة." />}
    {detail?.status === 'closed' && <Banner text="المحادثة مغلقة. يمكن للموظف فتحها من قائمة الإجراءات إذا كان لديه صلاحية." />}
    <FlatList ref={list} style={s.messageViewport} keyboardShouldPersistTaps="handled" data={messages} keyExtractor={item => item.id} renderItem={({ item }) => <MessageBubble item={item} />}
      maintainVisibleContentPosition={{ minIndexForVisible: 1 }}
      contentContainerStyle={s.messageList}
      ListHeaderComponent={hasMore ? <Pressable onPress={() => void older()} style={s.loadOlder}>
        {loadingOlder ? <ActivityIndicator color={C.green} /> : <Text style={{ color: C.green }}>تحميل رسائل أقدم</Text>}
      </Pressable> : undefined}
      ListEmptyComponent={<Placeholder text="لا توجد رسائل في هذه المحادثة" />}
      onScroll={event => {
        const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
        nearBottom.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - 90;
      }}
      scrollEventThrottle={160}
      onLayout={() => { if (scrollForComposer.current) scrollToLatest(); }}
      onContentSizeChange={() => {
        if (!loadingHistory.current && (nearBottom.current || scrollForComposer.current)) scrollToLatest();
      }}
    />
    {followUp && <View style={s.details}>
      <Text style={s.detailsTitle}>مهمة متابعة · {contact}</Text>
      <TextInput accessibilityLabel="عنوان المهمة" value={followUp.title} maxLength={200}
        onChangeText={title => setFollowUp(current => current && { ...current, title })}
        style={[s.composer, { flex: 0, textAlign: 'right' }]} placeholder="عنوان المهمة" />
      <View style={s.choices}>
        {[2, 24, 72].map((hours, index) => <Pill key={hours} selected={followUp.hours === hours}
          onPress={() => setFollowUp(current => current && { ...current, hours })}>{['بعد ساعتين', 'غدًا', 'بعد ٣ أيام'][index]}</Pill>)}
      </View>
      <View style={s.choices}>
        <IconButton name="close" label="إلغاء المهمة" onPress={() => setFollowUp(null)} disabled={actionBusy} />
        <Pressable style={s.takeover} disabled={actionBusy || !followUp.title.trim()} accessibilityRole="button" onPress={() => void saveFollowUp()}>
          <Text style={s.takeoverLabel}>{actionBusy ? 'جارٍ الحفظ…' : 'حفظ المهمة'}</Text>
        </Pressable>
      </View>
    </View>}
    {whatsappExpired && !noteMode && latest.status !== 'closed' &&
      <Pressable style={s.templateAccess} accessibilityRole="button" onPress={() => setTemplatesOpen(true)}>
        <Text style={s.takeoverLabel}>اختيار قالب واتساب</Text>
        <Ionicons name="document-text-outline" color={C.accent} size={17} />
      </Pressable>}
    {templatesOpen && <TemplatesSheet conversationId={id} onClose={() => setTemplatesOpen(false)} onSent={() => {
      setTemplatesOpen(false); nearBottom.current = true; void reload(true);
    }} />}
    {attachment && !noteMode && <View style={s.noteBar}>
      <IconButton name="close" label="إزالة المرفق" disabled={sending} onPress={() => { setAttachment(null); uploaded.current = null; }} />
      <Text numberOfLines={1} style={[s.noteText, { flex: 1, textAlign: 'right' }]}>{attachment.name}</Text>
    </View>}
    {sendError ? <Banner text={sendError} danger /> : null}
    {noteMode && <View style={s.noteBar}>
      <IconButton name="close" label="إغلاق الملاحظة" disabled={sending} onPress={() => { setNoteMode(false); setSendError(''); }} />
      <Text style={s.noteText}>ملاحظة داخلية · تظهر للفريق فقط</Text>
    </View>}
    <View style={s.composerArea}>
      <Pressable accessibilityLabel={noteMode ? "حفظ الملاحظة" : "إرسال الرسالة"} accessibilityRole="button" onPress={() => void submit()}
        disabled={sending || (!draft.trim() && (!attachment || noteMode)) || composeBlocked}
        style={[s.sendButton, (sending || (!draft.trim() && (!attachment || noteMode)) || composeBlocked) && { opacity: .45 }]}>
        {sending ? <ActivityIndicator color="white" /> : <Ionicons name={noteMode ? "checkmark" : "send"} size={19} color="white" />}
      </Pressable>
      <TextInput value={draft} onChangeText={noteMode ? setNote : setReply} multiline maxLength={noteMode ? 2000 : attachment ? 1024 : 4096} editable={!composeBlocked && !sending}
        onFocus={() => {
          scrollForComposer.current = true;
          nearBottom.current = true;
          scrollToLatest();
        }}
        onBlur={() => { scrollForComposer.current = false; }}
        textAlign="right" placeholder={noteMode ? 'اكتب ملاحظة للفريق…' : !detail ? 'جارٍ تحميل المحادثة…' : latest.status === 'closed' ? 'المحادثة مغلقة' : whatsappExpired ? 'اختَر قالب واتساب للرد' : 'اكتب رسالة…'}
        placeholderTextColor={C.muted} accessibilityLabel={noteMode ? "نص الملاحظة" : "نص الرسالة"} style={s.composer} />
      {!noteMode && !composeBlocked && <>
        <IconButton name="attach-outline" label="إرفاق ملف" color={C.accent} disabled={sending} onPress={() => void attach()} />
        {!attachment && <IconButton name="flash-outline" label="ردود سريعة" color={C.accent} disabled={sending}
          onPress={() => { Keyboard.dismiss(); setPanel(current => current === 'quick' ? null : 'quick'); }} />}
      </>}
    </View>
    {panel && <View style={s.panelLayer} pointerEvents="box-none">
      <Pressable accessibilityRole="button" accessibilityLabel="إغلاق القائمة بالضغط خارجها" style={s.panelBackdrop}
        onPress={() => setPanel(null)} />
    {panel === "contact" && <View style={[s.actionMenu, s.widePanel]}>
      <Text style={s.detailsTitle}>{contact}</Text>
      <Text selectable style={s.detailsCopy}>{latest.contact_phone || detail?.contact_email || 'لا توجد بيانات اتصال إضافية'}</Text>
      {latest.contact_phone && detail?.contact_email ? <Text selectable style={s.detailsCopy}>{detail.contact_email}</Text> : null}
    </View>}
    {panel === "menu" && <View style={s.actionMenu}>
      {detail?.contact_id && <Pressable style={s.actionMenuItem} onPress={() => {
        setPanel(null); setFollowUp({ title: '', hours: 24 });
      }}>
        <Text style={s.actionMenuText}>إنشاء مهمة متابعة</Text>
      </Pressable>}

      <Pressable style={s.actionMenuItem} onPress={() => {
        setPanel(null); setNoteMode(mode => !mode); setSendError('');
      }}>
        <Text style={s.actionMenuText}>{noteMode ? 'الرجوع للرد' : 'كتابة ملاحظة داخلية'}</Text>
      </Pressable>
      {latest.status !== 'open' && <Pressable style={s.actionMenuItem} onPress={() => void action('إعادة الفتح', '/conversations/' + id, 'PATCH', { status: 'open' })}>
        <Text style={s.actionMenuText}>إعادة فتح المحادثة</Text>
      </Pressable>}
      <Pressable style={s.actionMenuItem} onPress={() => void action('التعليق', '/conversations/' + id, 'PATCH', { status: 'pending' })}>
        <Text style={s.actionMenuText}>تعليق المحادثة</Text>
      </Pressable>
      <Pressable style={s.actionMenuItem} onPress={() => void action('الإغلاق', '/conversations/' + id, 'PATCH', { status: 'closed' })}>
        <Text style={s.actionMenuText}>إغلاق المحادثة</Text>
      </Pressable>
      <Pressable style={s.actionMenuItem} onPress={() => void action('تمييز المحادثة', '/conversations/' + id, 'PATCH', { important: !latest.important })}>
        <Text style={s.actionMenuText}>{latest.important ? 'إلغاء التمييز' : 'تمييز المحادثة'}</Text>
      </Pressable>
    </View>}
    {panel === "quick" && <View style={[s.actionMenu, s.widePanel]}>
      <Text style={s.detailsTitle}>ردود سريعة</Text>
      {['أهلًا بحضرتك، إزاي أقدر أساعدك؟', 'وصلتنا رسالتك، هنراجع التفاصيل ونرد عليك قريب.', 'شكرًا لتواصلك معانا.'].map(text =>
        <Pressable key={text} accessibilityRole="button" style={s.actionMenuItem} onPress={() => {
          setReply(previous => previous ? (previous + '\n' + text).slice(0, 4096) : text);
          setPanel(null);
        }}><Text style={s.actionMenuText}>{text}</Text></Pressable>)}
    </View>}
    </View>}
  </KeyboardAvoidingView>;
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.background },
  searchBox: { marginHorizontal: 14, marginTop: 14, marginBottom: 6, paddingHorizontal: 13, backgroundColor: 'white', borderWidth: 1, borderColor: C.line, borderRadius: 15, flexDirection: 'row', alignItems: 'center' },
  searchInput: { flex: 1, height: 47, paddingHorizontal: 9, fontSize: 14, color: C.ink },
  filters: { flexShrink: 0, flexDirection: 'row-reverse', flexWrap: 'wrap', paddingHorizontal: 14, paddingBottom: 10, gap: 7 },
  inboxList: { flexGrow: 1, paddingHorizontal: 12, paddingVertical: 4 },
  chatItem: { marginBottom: 8, borderWidth: 1, borderColor: C.line, borderRadius: 14, backgroundColor: C.white, flexDirection: 'row', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 10, gap: 9 },
  chatItemUnread: { borderRightWidth: 4, borderRightColor: C.accent, backgroundColor: '#EDF7F0' },
  chatTitleRow: { flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'flex-end' },
  chatTitle: { fontSize: 16, fontWeight: '900', color: C.ink, textAlign: 'right', flexShrink: 1 },
  preview: { fontSize: 13, color: C.muted, textAlign: 'right', marginTop: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 4, marginTop: 7 },
  stamp: { color: C.muted, fontSize: 10 },
  chatMeta: { alignItems: 'center', minWidth: 37, gap: 3 },
  unread: { backgroundColor: C.accent, borderRadius: 10, minWidth: 21, paddingHorizontal: 5, height: 21, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  unreadText: { color: '#fff', fontWeight: '800', fontSize: 11 },
  loadOlder: { alignSelf: 'center', padding: 12, marginVertical: 8 },
  room: { flex: 1, backgroundColor: C.wallpaper },
  roomHeader: { minHeight: 62, backgroundColor: C.greenDark, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8 },
  roomName: { fontSize: 17, fontWeight: '800', color: 'white', textAlign: 'right' },
  roomSubtitle: { fontSize: 11, color: '#DAEDE7', textAlign: 'right', marginTop: 3 },
  details: { backgroundColor: '#F8FBFD', borderBottomWidth: 1, borderColor: C.line, padding: 11, gap: 5 },
  detailsTitle: { fontSize: 14, color: C.ink, fontWeight: '800', textAlign: 'right' },
  detailsCopy: { fontSize: 13, color: C.muted, textAlign: 'right' },
  choices: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap' },
  templateAccess: { flexDirection: 'row', minHeight: 44, gap: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: '#DDF5ED' },
  roomTools: { minHeight: 57, paddingVertical: 5, columnGap: 8, paddingHorizontal: 12, backgroundColor: 'white', borderBottomWidth: 1, borderColor: C.line, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  takeover: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 44, paddingHorizontal: 9 },
  takeoverHuman: { backgroundColor: '#DDF5ED', borderRadius: 12 },
  takeoverBot: { backgroundColor: '#EFE8FF', borderRadius: 12 },
  takeoverLabel: { color: C.accent, fontSize: 12, fontWeight: '800' },
  noteBar: { backgroundColor: '#FFF0D3', paddingHorizontal: 10, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  noteText: { color: '#84520B', fontSize: 12, fontWeight: '800' },
  panelLayer: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, zIndex: 50, elevation: 9 },
  panelBackdrop: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: '#101D341F' },
  widePanel: { width: 268, maxWidth: '92%', paddingHorizontal: 10 },
  actionMenu: { position: 'absolute', top: 56, right: 12, zIndex: 50, width: 190, backgroundColor: 'white', borderRadius: 15, paddingVertical: 6, elevation: 8, shadowColor: 'black', shadowOpacity: .14, shadowRadius: 12 },
  actionMenuItem: { paddingHorizontal: 16, paddingVertical: 12 },
  actionMenuText: { color: C.ink, textAlign: 'right', fontSize: 14 },
  messageViewport: { flex: 1, minHeight: 0 },
  messageList: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 12, flexGrow: 1 },
  bubbleRow: { width: '100%', marginVertical: 4 },
  bubbleMineRow: { alignItems: 'flex-end' },
  bubbleOtherRow: { alignItems: 'flex-start' },
  bubble: { maxWidth: '86%', minWidth: 96, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 13, elevation: 1 },
  bubbleMine: { backgroundColor: C.outgoing, borderWidth: 1, borderColor: '#BDD9C7', borderBottomRightRadius: 4 },
  bubbleOther: { backgroundColor: C.white, borderWidth: 1, borderColor: C.line, borderBottomLeftRadius: 4 },
  bubbleText: { color: C.ink, fontSize: 16, lineHeight: 24, textAlign: 'auto' },
  bubbleFooter: { flexDirection: 'row', alignItems: 'center', gap: 4, justifyContent: 'flex-end', marginTop: 5 },
  bubbleTime: { fontSize: 10, color: C.muted },
  mediaHint: { flexDirection: 'row', gap: 4, padding: 8, alignItems: 'center' },
  eventWrap: { alignSelf: 'center', marginVertical: 8, backgroundColor: '#DEE9E6', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12, maxWidth: '85%' },
  eventText: { color: '#556F65', fontSize: 11, textAlign: 'center' },
  composerArea: { flexShrink: 0, backgroundColor: C.white, borderTopWidth: 1, borderColor: C.line, flexDirection: 'row', alignItems: 'flex-end', padding: 8, gap: 7, paddingBottom: 12 },
  composer: { flex: 1, backgroundColor: C.background, borderWidth: 1, borderColor: C.line, borderRadius: 16, maxHeight: 135, minHeight: 45, paddingVertical: 10, paddingHorizontal: 14, color: C.ink, fontSize: 15 },
  sendButton: { backgroundColor: C.accent, borderRadius: 25, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
