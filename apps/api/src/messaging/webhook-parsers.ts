import { MessageContent } from './message-content';

export type MetaCommentEvent = {
  kind: 'comment';
  channelType: 'facebook' | 'instagram';
  externalChannelId: string;
  externalCommentId: string;
  externalPostId: string;
  authorName?: string;
  authorId: string;
  text: string;
};

export type InboundEvent =
  | MetaCommentEvent
  | {
      kind: 'message';
      channelType: 'whatsapp' | 'facebook' | 'instagram' | 'telegram';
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
      status: 'delivered' | 'read' | 'failed';
      error?: string;
    };

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const UNSUPPORTED: MessageContent = { text: '[unsupported message type]' };

/** Groups are opt-in per channel. Provider file IDs never become public URLs. */
export function parseTelegram(botId:string,body:Obj,options:{allowGroups?:boolean}={}):InboundEvent[] {
  if(!Number.isSafeInteger(body.update_id))return[];
  const callback=body.callback_query;
  const message=callback?.message??body.message;
  const from=callback?.from??message?.from;
  const isPrivate=message?.chat?.type==='private';const isGroup=['group','supergroup'].includes(message?.chat?.type);
  if(!message||(!isPrivate&&!(options.allowGroups&&isGroup))||!Number.isSafeInteger(message.chat?.id)||!from||from.is_bot)return[];
  // A callback must belong to this private-chat participant, not a forwarded payload.
  if(callback&&(!Number.isSafeInteger(from.id)||(isPrivate&&from.id!==message.chat.id)||typeof callback.data!=='string'||!callback.data.length||Buffer.byteLength(callback.data)>64))return[];
  const attachment=message.photo?.at(-1)?{...message.photo.at(-1),kind:'image'}:message.video?{...message.video,kind:'video'}:message.audio||message.voice?{...(message.audio??message.voice),kind:'audio'}:message.document?{...message.document,kind:'file'}:null;
  const content:MessageContent=callback&&typeof callback.data==='string'
    ?{reply:{id:callback.data,title:''}}
    :typeof message.text==='string'?{text:message.text}
    :attachment&&typeof attachment.file_id==='string'?{media:{kind:attachment.kind,providerMediaId:attachment.file_id,...(message.caption?{caption:String(message.caption).slice(0,1024)}:{}),...(attachment.file_name?{filename:String(attachment.file_name).slice(0,200)}:{})}}
    :message.location?{location:{lat:Number(message.location.latitude),lng:Number(message.location.longitude)}}
    :{text:'[unsupported Telegram message type]'};
  if(isGroup)content.telegramSender={id:String(from.id),name:[from.first_name,from.last_name].filter(Boolean).join(' ')};
  return[{kind:'message',channelType:'telegram',externalChannelId:botId,contactExternalId:String(message.chat.id),contactName:isPrivate?[from.first_name,from.last_name].filter(Boolean).join(' '):String(message.chat.title??'Telegram group'),externalMessageId:`tg:${body.update_id}`,content}];
}

export function parseWhatsApp(body: Obj): InboundEvent[] {
  const out: InboundEvent[] = [];
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value ?? {};
      const phoneNumberId: string | undefined = v.metadata?.phone_number_id;
      if (!phoneNumberId) continue;

      const names: Record<string, string> = {};
      for (const c of v.contacts ?? []) names[c.wa_id] = c.profile?.name;

      for (const m of v.messages ?? []) {
        out.push({
          kind: 'message',
          channelType: 'whatsapp',
          externalChannelId: phoneNumberId,
          contactExternalId: m.from,
          contactName: names[m.from],
          externalMessageId: m.id,
          content: {
            ...whatsappContent(m),
            ...(m.referral?.source_type === 'ad' &&
              typeof m.referral.source_id === 'string' &&
              /^\d{1,32}$/.test(m.referral.source_id)
              ? { metaAdReferral: { adId: m.referral.source_id } }
              : {}),
          },
        });
      }
      for (const s of v.statuses ?? []) {
        if (!['delivered', 'read', 'failed'].includes(s.status)) continue;
        out.push({
          kind: 'status',
          channelType: 'whatsapp',
          externalChannelId: phoneNumberId,
          externalMessageId: s.id,
          status: s.status,
          // Preserve provider code for actionable diagnosis; don't include any
          // customer identity, token or message text from webhook error_data.
          error: s.errors?.[0]
            ? [Number.isInteger(s.errors[0].code) ? `(#${s.errors[0].code})` : '',
               String(s.errors[0].title ?? s.errors[0].message ?? '').slice(0, 180)]
                .filter(Boolean).join(' ')
            : undefined,
        });
      }
    }
  }
  return out;
}

function whatsappContent(m: Obj): MessageContent {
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
      if(m.interactive?.nfm_reply?.response_json){try{return{flowReply:JSON.parse(m.interactive.nfm_reply.response_json),text:'WhatsApp Flow submitted'};}catch{return UNSUPPORTED;}}
      const r = m.interactive?.button_reply ?? m.interactive?.list_reply;
      return r ? { text: r.title, reply: { id: r.id, title: r.title } } : UNSUPPORTED;
    }
    case 'button':
      return { text: m.button?.text, reply: { id: m.button?.payload ?? m.button?.text, title: m.button?.text } };
    case 'order':return{order:{catalogId:String(m.order?.catalog_id??''),items:(m.order?.product_items??[]).map((p:Obj)=>({retailerId:String(p.product_retailer_id),quantity:Number(p.quantity),price:String(p.item_price),currency:String(p.currency)}))},text:JSON.stringify(m.order??{})};
    case 'location':
      return { location: { lat: m.location.latitude, lng: m.location.longitude, name: m.location.name, address: m.location.address } };
    default:
      return UNSUPPORTED;
  }
}

/** فيسبوك (object=page) وإنستجرام (object=instagram) */
function parseMetaComment(
  channelType: MetaCommentEvent['channelType'],
  entry: Obj,
  change: Obj,
): MetaCommentEvent | null {
  const value = change.value;
  if (!value || typeof entry.id !== 'string') return null;
  const isPage = channelType === 'facebook';
  if (isPage
    ? change.field !== 'feed' || value.item !== 'comment' || value.verb !== 'add'
    : change.field !== 'comments') return null;
  const comment = isPage ? value.comment_id : value.id;
  const post = isPage ? value.post_id : value.media?.id;
  const text = isPage ? value.message : value.text;
  const author = value.from;
  if (!author?.id || author.id === entry.id) return null;
  const validId = (id: unknown): id is string => typeof id === 'string' && /^\d+(?:_\d+)?$/.test(id) && id.length <= 100;
  if (!validId(author.id) || !validId(comment) || !validId(post) || typeof text !== 'string' || !text.trim()) return null;
  const name = isPage ? author.name : author.username;
  return {
    kind: 'comment', channelType, externalChannelId: entry.id,
    externalCommentId: comment, externalPostId: post, authorId: author.id,
    authorName: typeof name === 'string' ? name.slice(0, 200) : undefined,
    text: text.slice(0, 5000),
  };
}

export function parseMeta(body: Obj): InboundEvent[] {
  const channelType = body.object === 'instagram' ? 'instagram' : body.object === 'page' ? 'facebook' : null;
  if (!channelType) return [];
  const out: InboundEvent[] = [];

  for (const entry of body.entry ?? []) {
    for (const change of Array.isArray(entry.changes) ? entry.changes : []) {
      if (!change || typeof change !== 'object') continue;
      const comment = parseMetaComment(channelType, entry, change);
      if (comment) out.push(comment);
    }
    for (const ev of entry.messaging ?? []) {
      const senderId: string | undefined = ev.sender?.id;
      if (!senderId || senderId === entry.id || ev.message?.is_echo) continue;

      if (ev.message) {
        const m = ev.message;
        let content: MessageContent;
        const att = m.attachments?.[0];
        if (m.quick_reply) {
          content = { text: m.text, reply: { id: m.quick_reply.payload, title: m.text ?? '' } };
        } else if (att && ['image', 'video', 'audio', 'file'].includes(att.type)) {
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
