import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { request } from './api';
import { Banner, C, IconButton, PrimaryButton } from './ui';

type Template = {
  id: string;
  name: string;
  body: string;
  language: string;
  category: string;
  components?: { type: string }[];
};
type TemplateReply = {
  templates: Template[];
  deliveryEnabled: boolean;
  marketingPolicyRequired?: boolean;
  optInRequired?: boolean;
};

function parameters(body: string): number {
  const positions = Array.from(body.matchAll(/\{\{\s*(\d+)\s*\}\}/g), match => Number(match[1]));
  const count = Math.max(0, ...positions);
  return count <= 20 ? count : -1;
}

export function TemplatesSheet({ conversationId, onClose, onSent }: {
  conversationId: string; onClose: () => void; onSent: () => void;
}) {
  const [data, setData] = useState<TemplateReply | null>(null);
  const [selected, setSelected] = useState<Template | null>(null);
  const [values, setValues] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    void request<TemplateReply>('/conversations/' + conversationId + '/templates').then(
      result => { if (alive) setData(result); },
      reason => { if (alive) setError(reason instanceof Error ? reason.message : 'تعذر تحميل القوالب'); },
    );
    return () => { alive = false; };
  }, [conversationId]);

  const templates = (data?.templates ?? []).filter(template =>
    parameters(template.body) >= 0 && !template.components?.some(component => !['BODY', 'FOOTER'].includes(component.type))
    && !(data?.marketingPolicyRequired && template.category === 'MARKETING'));
  async function send() {
    if (!selected || !data?.deliveryEnabled || busy || values.some(value => !value.trim())) return;
    setBusy(true);
    setError('');
    try {
      await request('/conversations/' + conversationId + '/messages', 'POST', {
        template: { name: selected.name, language: selected.language, bodyParams: values.map(value => value.trim()) },
      });
      onSent();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'تعذر إرسال القالب');
    } finally { setBusy(false); }
  }

  return <Modal visible animationType="slide" transparent onRequestClose={() => { if (!busy) onClose(); }}>
    <View style={styles.backdrop}>
      <Pressable accessibilityRole="button" accessibilityLabel="إغلاق القوالب من الخارج" disabled={busy}
        style={StyleSheet.absoluteFillObject} onPress={onClose} />
      <View style={styles.sheet}>
        <View style={styles.heading}>
          <IconButton name="close" label="إغلاق القوالب" disabled={busy} onPress={onClose} />
          <Text accessibilityRole="header" style={styles.title}>قوالب واتساب</Text>
        </View>
        {error ? <Banner text={error} danger /> : null}
        {data && !data.deliveryEnabled ? <Banner text={data.optInRequired ? 'يلزم تسجيل موافقة العميل على الاستلام.' : 'إرسال القوالب غير متاح في هذه البيئة.'} /> : null}
        <ScrollView keyboardShouldPersistTaps="handled">
          {!data && !error ? <Text style={styles.copy}>جارٍ تحميل القوالب…</Text> : null}
          {data && !templates.length ? <Text style={styles.copy}>لا توجد قوالب نصية معتمدة متاحة للمحادثة.</Text> : null}
          {!selected && templates.map(template => <Pressable accessibilityRole="button" key={template.id} style={styles.option} onPress={() => {
            setSelected(template); setValues(Array<string>(parameters(template.body)).fill(''));
          }}>
            <Text style={styles.label}>{template.name} · {template.language}</Text>
            <Text style={styles.copy} numberOfLines={3}>{template.body}</Text>
          </Pressable>)}
          {selected && <View style={styles.option}>
            <Text style={styles.label}>{selected.name} · {selected.language}</Text>
            <Text style={styles.copy}>{selected.body.replace(/\{\{\s*(\d+)\s*\}\}/g, (token, index) => values[Number(index) - 1] || token)}</Text>
            {values.map((value, index) => <TextInput key={index} style={styles.input}
              accessibilityLabel={'قيمة المتغير ' + (index + 1)} value={value} editable={!busy} maxLength={1024}
              placeholder={'قيمة المتغير ' + (index + 1)}
              onChangeText={text => setValues(previous => previous.map((current, position) => position === index ? text : current))} />)}
            <PrimaryButton title="إرسال القالب" loading={busy} disabled={!data?.deliveryEnabled || values.some(value => !value.trim())} onPress={() => void send()} />
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => setSelected(null)}><Text style={styles.copy}>اختيار قالب آخر</Text></Pressable>
          </View>}
        </ScrollView>
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#102B40AA', justifyContent: 'flex-end' },
  sheet: { maxHeight: '86%', backgroundColor: C.background, padding: 16, paddingBottom: 26, borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { color: C.ink, fontWeight: '900', fontSize: 21, textAlign: 'right' },
  option: { marginTop: 8, padding: 12, backgroundColor: C.white, borderColor: C.line, borderWidth: 1, borderRadius: 13, gap: 8 },
  label: { textAlign: 'right', fontWeight: '800', color: C.ink },
  copy: { color: C.muted, fontSize: 14, lineHeight: 21, textAlign: 'right' },
  input: { borderWidth: 1, borderColor: C.line, borderRadius: 10, minHeight: 46, padding: 10, color: C.ink, textAlign: 'right' },
});
