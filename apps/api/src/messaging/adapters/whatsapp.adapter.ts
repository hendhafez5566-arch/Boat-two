import { Injectable } from '@nestjs/common';
import { MessageContent } from '../message-content';
import { ChannelAdapter, GRAPH, graphPost } from './adapter';

@Injectable()
export class WhatsAppAdapter implements ChannelAdapter {
  async send(creds: Record<string, string>, to: string, c: MessageContent, deliveryKey: string) {
    const base = { messaging_product: 'whatsapp', recipient_type: 'individual', to, biz_opaque_callback_data: deliveryKey };
    let payload: Record<string, unknown>;

    if (c.template) {
      const { name, language, parameters, components } = c.template;
      const body = components ?? (parameters?.length ? [{ type: 'body', parameters }] : undefined);
      payload = { ...base, type: 'template', template: { name, language: { code: language }, ...(body?.length ? { components: body } : {}) } };
    } else if (c.list) {
      payload = {
        ...base,
        type: 'interactive',
        interactive: {
          type: 'list',
          body: { text: c.text },
          action: {
            button: c.list.buttonText,
            sections: c.list.sections.map((s) => ({
              title: s.title,
              rows: s.rows.map((r) => ({ id: r.id, title: r.title, description: r.description })),
            })),
          },
        },
      };
    } else if (c.buttons?.length) {
      payload = {
        ...base,
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: c.text },
          action: { buttons: c.buttons.map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title } })) },
        },
      };
    } else if (c.media) {
      const m = c.media;
      const type = m.kind === 'file' ? 'document' : m.kind;
      payload = {
        ...base,
        type,
        [type]: {
          link: m.url,
          ...(m.kind !== 'audio' && (m.caption ?? c.text) ? { caption: m.caption ?? c.text } : {}),
          ...(m.kind === 'file' && m.filename ? { filename: m.filename } : {}),
        },
      };
    } else if (c.location) {
      payload = {
        ...base,
        type: 'location',
        location: { latitude: c.location.lat, longitude: c.location.lng, name: c.location.name, address: c.location.address },
      };
    } else {
      payload = { ...base, type: 'text', text: { body: c.text, preview_url: true } };
    }

    const data = (await graphPost(`${GRAPH}/${creds.phoneNumberId}/messages`, creds.accessToken, payload)) as {
      messages?: { id: string }[];
    };
    return { externalId: data.messages?.[0]?.id ?? null };
  }
}
