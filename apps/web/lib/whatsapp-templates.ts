export type WhatsAppTemplate = {
  id: string;
  channel_id: string;
  channel_name: string;
  name: string;
  language: string;
  status: string;
  provider_status: string | null;
  send_block_reason: string | null;
  rejected_reason: string | null;
  components: { type: string; text?: string }[];
};

export function templateBody(template: WhatsAppTemplate) {
  return template.components.find((component) => component.type.toUpperCase() === 'BODY')?.text ?? '';
}

export function templateVariables(body: string) {
  return [...new Set(Array.from(body.matchAll(/{{([a-z_][a-z_0-9]*|[1-9][0-9]*)}}/g), (match) => match[1]))];
}

export function templateSendBlockLabel(reason: string) {
  if (reason === 'TEMPLATE_BUTTONS_UNSUPPORTED') return 'إرسال القوالب التي تحتوي على أزرار غير مدعوم حاليًا.';
  if (reason === 'TEMPLATE_MEDIA_HEADER_UNSUPPORTED') return 'إرسال القوالب التي تحتوي على ترويسة وسائط غير مدعوم حاليًا.';
  return 'هذا القالب يحتوي على مكوّن غير مدعوم للإرسال.';
}
