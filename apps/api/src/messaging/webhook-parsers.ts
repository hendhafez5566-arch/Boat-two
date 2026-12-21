import { MessageContent } from './message-content';

export type InboundEvent =
  | { kind: 'template_status'; channelType: 'whatsapp'; externalChannelId: string; externalMessageId: string;
      name: string; language: string; event: string }
  | {
      kind: 'message';
      channelType: 'whatsapp' | 'facebook' | 'instagram';
      externalChannelId: string;
      contactExternalId: string;
      contactName?: string;
      externalMessageId: string;
      content: MessageContent;
    }
  | {
      kind: 'status';
      channelType: 'whatsapp';
      externalChannelId: string;
      externalMessageId: string;
      status: 'sent' | 'delivered' | 'read' | 'failed';
      deliveryKey?: string;
      error?: string;
    };

type Media = { id?: string; caption?: string; mime_type?: string; filename?: string };
type Reply = { id: string; title: string };
type WhatsAppMessage = {
  id: string; from: string; type: string; text?: { body?: string }; image?: Media; video?: Media;
  audio?: Media; document?: Media; sticker?: Media;
  interactive?: { button_reply?: Reply; list_reply?: Reply };
  button?: { text: string; payload?: string };
  location?: { latitude: number; longitude: number; name?: string; address?: string };
};
type WhatsAppPayload = { entry?: { id?: string; changes?: { field?: string; value?: {
  message_template_id?: number | string; message_template_name?: string; message_template_language?: string; event?: string;
  metadata?: { phone_number_id?: string }; contacts?: { wa_id: string; profile?: { name?: string } }[];
  messages?: WhatsAppMessage[]; statuses?: { id: string; status: string; biz_opaque_callback_data?: string;
    errors?: { title?: string; message?: string }[] }[];
} }[] }[] };
type MetaPayload = { object?: string; entry?: { id: string; messaging?: {
  sender?: { id?: string }; timestamp?: number;
  message?: { mid: string; text?: string; is_echo?: boolean; quick_reply?: { payload: string };
    attachments?: { type: string; payload?: { url?: string; coordinates?: { lat: number; long: number } } }[] };
  postback?: { mid?: string; title?: string; payload: string };
}[] }[] };

const UNSUPPORTED: MessageContent = { text: '[unsupported message type]' };

export function parseWhatsApp(input: unknown): InboundEvent[] {
  const body = input as WhatsAppPayload;
  const out: InboundEvent[] = [];
  for (const entry of body?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value ?? {};
      if (change.field === 'message_template_status_update') {
        if (entry.id && v.message_template_id && v.message_template_name && v.message_template_language && v.event) {
          out.push({ kind: 'template_status', channelType: 'whatsapp', externalChannelId: entry.id,
            externalMessageId: String(v.message_template_id), name: v.message_template_name,
            language: v.message_template_language, event: v.event });
        }
        continue;
      }
      const phoneNumberId: string | undefined = v.metadata?.phone_number_id;
      if (!phoneNumberId) continue;

      const names: Record<string, string> = {};
      for (const c of v.contacts ?? []) if (c.profile?.name) names[c.wa_id] = c.profile.name;

      for (const m of v.messages ?? []) {
        out.push({
          kind: 'message',
          channelType: 'whatsapp',
          externalChannelId: phoneNumberId,
          contactExternalId: m.from,
          contactName: names[m.from],
          externalMessageId: m.id,
          content: whatsappContent(m),
        });
      }
      for (const s of v.statuses ?? []) {
        if (s.status !== 'sent' && s.status !== 'delivered' && s.status !== 'read' && s.status !== 'failed') continue;
        out.push({
          kind: 'status',
          channelType: 'whatsapp',
          externalChannelId: phoneNumberId,
          externalMessageId: s.id,
          status: s.status,
          deliveryKey: s.biz_opaque_callback_data,
          error: s.errors?.[0]?.title ?? s.errors?.[0]?.message,
        });
      }
    }
  }
  return out;
}

function whatsappContent(m: WhatsAppMessage): MessageContent {
  switch (m.type) {
    case 'text':
      return { text: m.text?.body ?? '' };
    case 'image':
    case 'video':
    case 'audio':
    case 'document':
    case 'sticker': {
      const d = m[m.type] ?? {};
      const kind = m.type === 'document' ? 'file' : m.type === 'sticker' ? 'image' : m.type;
      return {
        media: { kind, providerMediaId: d.id, caption: d.caption, mimeType: d.mime_type, filename: d.filename },
      };
    }
    case 'interactive': {
      const r = m.interactive?.button_reply ?? m.interactive?.list_reply;
      return r ? { text: r.title, reply: { id: r.id, title: r.title } } : UNSUPPORTED;
    }
    case 'button':
      return m.button ? { text: m.button.text, reply: { id: m.button.payload ?? m.button.text, title: m.button.text } } : UNSUPPORTED;
    case 'location':
      return m.location ? { location: { lat: m.location.latitude, lng: m.location.longitude, name: m.location.name, address: m.location.address } } : UNSUPPORTED;
    default:
      return UNSUPPORTED;
  }
}

/** فيسبوك (object=page) وإنستجرام (object=instagram) */
export function parseMeta(input: unknown): InboundEvent[] {
  const body = input as MetaPayload;
  const channelType = body?.object === 'instagram' ? 'instagram' : body?.object === 'page' ? 'facebook' : null;
  if (!channelType) return [];
  const out: InboundEvent[] = [];

  for (const entry of body.entry ?? []) {
    for (const ev of entry.messaging ?? []) {
      const senderId: string | undefined = ev.sender?.id;
      if (!senderId || senderId === entry.id || ev.message?.is_echo) continue;

      if (ev.message) {
        const m = ev.message;
        let content: MessageContent;
        const att = m.attachments?.[0];
        if (m.quick_reply) {
          content = { text: m.text, reply: { id: m.quick_reply.payload, title: m.text ?? '' } };
        } else if (att && (att.type === 'image' || att.type === 'video' || att.type === 'audio' || att.type === 'file')) {
          content = { media: { kind: att.type, url: att.payload?.url, caption: m.text } };
        } else if (att?.type === 'location' && att.payload?.coordinates) {
          content = { location: { lat: att.payload.coordinates.lat, lng: att.payload.coordinates.long } };
        } else if (m.text) {
          content = { text: m.text };
        } else {
          content = UNSUPPORTED;
        }
        out.push({
          kind: 'message',
          channelType,
          externalChannelId: entry.id,
          contactExternalId: senderId,
          externalMessageId: m.mid,
          content,
        });
      } else if (ev.postback) {
        out.push({
          kind: 'message',
          channelType,
          externalChannelId: entry.id,
          contactExternalId: senderId,
          externalMessageId: ev.postback.mid ?? `${senderId}-${ev.timestamp}`,
          content: { text: ev.postback.title, reply: { id: ev.postback.payload, title: ev.postback.title ?? '' } },
        });
      }
    }
  }
  return out;
}
