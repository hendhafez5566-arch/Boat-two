export type WhatsAppTemplate = {
  id: string;
  channel_id: string;
  channel_name: string;
  name: string;
  language: string;
  status: string;
  rejected_reason: string | null;
  components: { type: string; text?: string }[];
};

export function templateBody(template: WhatsAppTemplate) {
  return template.components.find((component) => component.type.toUpperCase() === 'BODY')?.text ?? '';
}

export function templateVariables(body: string) {
  return [...new Set(Array.from(body.matchAll(/{{([a-z_][a-z_0-9]*|[1-9][0-9]*)}}/g), (match) => match[1]))];
}
