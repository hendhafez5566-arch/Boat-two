import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView,
  StatusBar, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  apiConfigured, apiRoot, getSession, request, restoreSession, Session,
  MeResponse, signIn, signOut, switchWorkspace,
} from './src/api';
import type { Conversation } from './src/models';
import { ChatList, ChatRoom } from './src/Chat';
import { OrdersScreen, TasksScreen } from './src/Work';
import { Banner, C, IconButton, PrimaryButton, RoundAvatar, ScreenHeader, StatusChip } from './src/ui';

type MainTab = 'chats' | 'tasks' | 'orders' | 'account';

function Login({ onSuccess }: { onSuccess: (value: Session) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit() {
    if (!email.trim() || !password) { setError('ادخل البريد الإلكتروني وكلمة المرور'); return; }
    setBusy(true);
    setError('');
    try { onSuccess(await signIn(email, password)); }
    catch (e) { setError(e instanceof Error ? e.message : 'تعذر تسجيل الدخول'); }
    finally { setBusy(false); }
  }
  return <KeyboardAvoidingView style={styles.loginOuter} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView contentContainerStyle={styles.loginContainer} keyboardShouldPersistTaps="handled">
      <View style={styles.logoCircle}><Ionicons name="chatbubbles-outline" size={42} color="#AAEBDD" /></View>
      <Text style={styles.loginTitle}>Bot Two Team</Text>
      <Text style={styles.loginSubtitle}>صندوق محادثات فريقك</Text>
      <View style={styles.loginForm}>
        <Text style={styles.inputLabel}>البريد الإلكتروني</Text>
        <TextInput style={styles.loginInput} placeholder="name@company.com" keyboardType="email-address"
          autoCapitalize="none" autoCorrect={false} value={email} onChangeText={setEmail}
          accessibilityLabel="البريد الإلكتروني" placeholderTextColor={C.muted} />
        <Text style={styles.inputLabel}>كلمة المرور</Text>
        <TextInput style={styles.loginInput} placeholder="••••••••" secureTextEntry value={password}
          onChangeText={setPassword} accessibilityLabel="كلمة المرور" placeholderTextColor={C.muted}
          onSubmitEditing={() => void submit()} />
        {error ? <Banner text={error} danger /> : null}
        {!apiConfigured() && <Banner text={'يرجى ضبط EXPO_PUBLIC_API_URL بعنوان خادم HTTPS. ' + (apiRoot() || 'غير محدد')} danger />}
        <PrimaryButton title="تسجيل الدخول" loading={busy} disabled={!apiConfigured()} onPress={() => void submit()} />
      </View>
      <Text style={styles.loginFoot}>للمدير والموظفين فقط · نفس حساب المنصة</Text>
    </ScrollView>
  </KeyboardAvoidingView>;
}

function AccountScreen({ session, onChanged, onExpired }: {
  session: Session; onChanged: (s: Session) => void; onExpired: () => void;
}) {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [available, setAvailable] = useState<boolean | null>(null);
  const [loadingAvailability, setLoadingAvailability] = useState(true);
  const load = useCallback(async () => {
    setLoadingAvailability(true);
    try {
      const profile = await request<MeResponse>('/auth/me');
      setMe(profile);
      const team = await request<{ members: { user_id: string; available: boolean }[] }>('/team');
      const current = team.members.find(member => member.user_id === profile.user.id);
      setAvailable(typeof current?.available === 'boolean' ? current.available : null);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذر تحميل الحساب');
      if (!getSession()) onExpired();
    } finally {
      setLoadingAvailability(false);
    }
  }, [onExpired]);
  useEffect(() => { void load(); }, [load]);

  async function availability(available: boolean) {
    setBusy('availability');
    try {
      const saved = await request<{ available: boolean }>('/team/me/availability', 'PATCH', { available });
      setAvailable(saved.available);
      setError('');
    } catch (e) { Alert.alert('تعذر تغيير الحالة', String(e)); }
    finally { setBusy(''); }
  }
  async function changeWorkspace(tenantId: string) {
    if (tenantId === session.tenantId) return;
    setBusy('workspace');
    try { onChanged(await switchWorkspace(tenantId)); }
    catch (e) { Alert.alert('تعذر تبديل الشركة', String(e)); }
    finally { setBusy(''); }
  }
  async function logout() {
    setBusy('logout');
    try { await signOut(); } catch { /* The secure local session has already been cleared. */ }
    onExpired();
    setBusy('');
  }
  const roleName = session.role === 'agent' ? 'موظف' : session.role === 'owner' ? 'مالك الشركة' : 'مدير';
  return <ScrollView style={styles.account} contentContainerStyle={{ paddingBottom: 35 }}>
    <ScreenHeader title="حسابي" subtitle="الشركة وحالة التوفر" icon="person-circle-outline" onRefresh={busy ? undefined : () => void load()} />
    {error ? <Banner text={error} danger /> : null}
    <View style={styles.profileCard}>
      <RoundAvatar name={me?.user?.full_name || me?.user?.email} size={72} />
      <Text style={styles.profileName}>{me?.user?.full_name || 'عضو الفريق'}</Text>
      <Text style={styles.muted}>{me?.user?.email || ''}</Text>
      <Text style={styles.roleText}>{roleName}</Text>
    </View>
    <Text style={styles.sectionTitle}>حالة الموظف</Text>
    <View style={styles.settingCard}>
      <View style={styles.availabilityHeading}>
        <StatusChip label={loadingAvailability ? 'جارٍ تحميل الحالة' : available === null ? 'الحالة غير مؤكدة' : available ? 'متاح' : 'غير متاح'}
          tone={available === true ? 'mint' : available === false ? 'amber' : 'gray'}
          icon={available === true ? 'checkmark-circle-outline' : available === false ? 'moon-outline' : 'help-circle-outline'} />
        <Text style={styles.muted}>حالتك الحالية</Text>
      </View>
      <View style={styles.buttonsRow}>
        {[true, false].map(value => {
          const selected = available === value;
          const color = value ? '#096156' : '#84520B';
          return <Pressable key={String(value)} accessibilityRole="button"
            accessibilityState={{ selected }} disabled={Boolean(busy) || loadingAvailability || selected}
            style={[styles.statusButton, selected && { borderColor: color, backgroundColor: value ? '#DDF5ED' : '#FFF0D3' }]}
            onPress={() => void availability(value)}>
            <Ionicons name={value ? 'checkmark-circle-outline' : 'moon-outline'} color={color} size={20} />
            <Text style={[styles.statusText, { color }]}>{value ? 'متاح' : 'غير متاح'}</Text>
          </Pressable>;
        })}
      </View>
    </View>
    <Text style={styles.sectionTitle}>الشركة</Text>
    <View style={styles.settingCard}>
      {(me?.workspaces || session.workspaces || []).map(item =>
        <Pressable key={item.tenant_id} disabled={Boolean(busy)}
          style={styles.workspaceRow} onPress={() => void changeWorkspace(item.tenant_id)}>
          <Ionicons name={item.tenant_id === session.tenantId ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={C.green} />
          <Text style={styles.workspaceName}>{item.name || item.workspace_name || 'شركة ' + item.tenant_id.slice(0, 8)}</Text>
        </Pressable>
      )}
      {(!me?.workspaces?.length && !session.workspaces?.length) && <Text style={styles.muted}>الشركة الحالية: {session.tenantId.slice(0, 8)}</Text>}
    </View>
    <Text style={styles.sectionTitle}>الأمان</Text>
    <View style={styles.settingCard}>
      <Text style={styles.muted}>الجلسة محفوظة في مساحة التخزين الآمن على الهاتف. يُفضل تفعيل قفل الجهاز.</Text>
      <Pressable style={styles.signOut} disabled={Boolean(busy)} onPress={() => void logout()}>
        <Ionicons name="log-out-outline" size={20} color={C.red} /><Text style={{ color: C.red, fontWeight: '800' }}>تسجيل الخروج</Text>
      </Pressable>
    </View>
  </ScrollView>;
}

function Workspace({ session, onSession, onExpired }: {
  session: Session; onSession: (next: Session) => void; onExpired: () => void;
}) {
  const [tab, setTab] = useState<MainTab>('chats');
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const isManager = session.role === 'owner' || session.role === 'admin';
  const tabs: { id: MainTab; label: string; icon: React.ComponentProps<typeof Ionicons>['name'] }[] = [
    { id: 'chats', label: 'المحادثات', icon: 'chatbubbles-outline' },
    { id: 'tasks', label: 'مهامي', icon: 'checkmark-done-outline' },
    ...(isManager ? [{ id: 'orders' as MainTab, label: 'الطلبات', icon: 'receipt-outline' as const }] : []),
    { id: 'account', label: 'حسابي', icon: 'person-circle-outline' },
  ];
  if (conversation) {
    return <ChatRoom conversation={conversation} onBack={() => setConversation(null)} onExpired={onExpired} />;
  }
  return <View style={{ flex: 1 }}>
    <View style={{ flex: 1 }}>
      {tab === 'chats' ? <ChatList onOpen={setConversation} onExpired={onExpired} initialFilter={isManager ? 'all' : 'mine'} /> : null}
      {tab === 'tasks' ? <TasksScreen onExpired={onExpired} /> : null}
      {tab === 'orders' && isManager ? <OrdersScreen onExpired={onExpired} /> : null}
      {tab === 'account' ? <AccountScreen session={session} onChanged={onSession} onExpired={onExpired} /> : null}
    </View>
    <View style={styles.tabbar}>
      {tabs.map(item => <Pressable key={item.id} accessibilityRole="tab" accessibilityState={{ selected: tab === item.id }}
        style={[styles.tab, tab === item.id && styles.activeTab]} onPress={() => setTab(item.id)}>
        <Ionicons name={item.icon} size={23} color={tab === item.id ? C.green : C.muted} />
        <Text style={[styles.tabLabel, tab === item.id && styles.activeTabText]}>{item.label}</Text>
      </Pressable>)}
    </View>
  </View>;
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [booting, setBooting] = useState(true);
  const expired = useCallback(() => setSession(null), []);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const value = await restoreSession();
        if (value) await request('/auth/me');
        if (!cancelled) setSession(getSession());
      } catch { if (!cancelled) setSession(getSession()); }
      finally { if (!cancelled) setBooting(false); }
    })();
    return () => { cancelled = true; };
  }, []);
  return <SafeAreaProvider>
    <SafeAreaView style={[styles.app, session && { backgroundColor: C.greenDark }]} edges={['top', 'bottom']}>
      <StatusBar barStyle={session ? "light-content" : "dark-content"} />
      {booting ? <View style={styles.loading}><ActivityIndicator size="large" color={C.green} /></View> :
        session ? <Workspace key={session.tenantId} session={session} onSession={setSession} onExpired={expired} /> :
          <Login onSuccess={setSession} />}
    </SafeAreaView>
  </SafeAreaProvider>;
}

const styles = StyleSheet.create({
  app: { flex: 1, backgroundColor: C.background },
  loading: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  loginOuter: { flex: 1, backgroundColor: C.background },
  loginContainer: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 22, paddingVertical: 36 },
  logoCircle: { width: 94, height: 94, borderRadius: 30, backgroundColor: C.greenDark, borderWidth: 4, borderColor: '#DDF5ED', alignItems: 'center', justifyContent: 'center', marginBottom: 22 },
  loginTitle: { fontSize: 30, color: C.ink, fontWeight: '900' },
  loginSubtitle: { fontSize: 15, color: C.muted, marginTop: 8, textAlign: 'center' },
  loginForm: { width: '100%', backgroundColor: 'white', borderRadius: 22, padding: 22, marginTop: 32, gap: 13, borderWidth: 1, borderColor: C.line },
  inputLabel: { color: C.ink, fontSize: 14, textAlign: 'right', fontWeight: '700' },
  loginInput: { borderWidth: 1, borderColor: C.line, borderRadius: 12, padding: 14, color: C.ink, textAlign: 'left', fontSize: 15 },
  loginFoot: { color: C.muted, marginTop: 26, fontSize: 12 },
  tabbar: { backgroundColor: 'white', borderTopWidth: 1, borderColor: C.line, flexDirection: 'row', minHeight: 68, justifyContent: 'space-around', paddingBottom: 2 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, borderTopWidth: 3, borderTopColor: 'transparent' },
  activeTab: { borderTopColor: C.accent, backgroundColor: '#E3F2E7' },
  tabLabel: { color: C.muted, fontSize: 11, fontWeight: '600' },
  activeTabText: { color: C.green, fontWeight: '800' },
  account: { flex: 1, backgroundColor: C.background },
  profileCard: { backgroundColor: 'white', alignItems: 'center', margin: 15, borderRadius: 20, padding: 24, gap: 7, borderWidth: 1, borderColor: C.line },
  profileName: { fontSize: 21, color: C.ink, fontWeight: '900' },
  muted: { color: C.muted, fontSize: 13, lineHeight: 21, textAlign: 'right' },
  roleText: { backgroundColor: '#E0F4E9', color: C.green, paddingHorizontal: 15, paddingVertical: 7, borderRadius: 15, fontWeight: '800', overflow: 'hidden' },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: C.ink, textAlign: 'right', paddingHorizontal: 20, marginTop: 17, marginBottom: 8 },
  settingCard: { backgroundColor: 'white', marginHorizontal: 15, padding: 16, borderRadius: 15, borderWidth: 1, borderColor: C.line, gap: 15 },
  availabilityHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  buttonsRow: { flexDirection: 'row', justifyContent: 'space-evenly', gap: 10 },
  statusButton: { borderWidth: 1, borderColor: C.line, padding: 13, borderRadius: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, flex: 1 },
  statusText: { color: C.ink, fontWeight: '700' },
  workspaceRow: { flexDirection: 'row', gap: 12, paddingVertical: 11, alignItems: 'center', justifyContent: 'flex-end', borderBottomWidth: 1, borderBottomColor: C.line },
  workspaceName: { color: C.ink, fontWeight: '700', textAlign: 'right' },
  signOut: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', padding: 11, borderRadius: 12, backgroundColor: '#FFF1EF' },
});
