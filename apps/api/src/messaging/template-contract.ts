import { BadRequestException } from '@nestjs/common';
import { MessageContent, mediaCarouselSchema, productCarouselSchema, templateProductsSchema } from './message-content';
import { isIP } from 'node:net';
import { isBlockedIp } from '../flows/http-safe';

type Button = { type: string; text: string; url?: string; phone_number?: string; otp_type?: string };
export type TemplateComponent = {
  type: string;
  format?: string;
  text?: string;
  buttons?: Button[];
  cards?: { components?: TemplateComponent[] }[];
};
export function variableCount(text = '') {
  const indices = [...new Set([...text.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])))].sort(
    (a, b) => a - b,
  );
  if (indices.some((n, i) => n !== i + 1) || /\{\{|\}\}/.test(text.replace(/\{\{\d+\}\}/g, '')))
    return -1;
  return indices.length;
}
export function publicTemplateMedia(url: string) {
  const u = new URL(url),
    host = u.hostname.replaceAll('[', '').replaceAll(']', '');
  if (
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    (isIP(host) && isBlockedIp(host))
  )
    throw new BadRequestException('Template media requires a public HTTPS URL without credentials');
}
function validButtonUrl(value?: string) {
  const count = variableCount(value);
  if (!value || count < 0 || count > 1 || (count === 1 && !value.endsWith('{{1}}')))
    return false;
  try {
    const url = new URL(value.replace('{{1}}', 'value'));
    return url.protocol === 'https:' && !url.username && !url.password && !new URL(value).hostname.includes('{{');
  } catch {
    return false;
  }
}
export function carouselFormat(carousel?: TemplateComponent) {
  return carousel?.cards?.[0]?.components?.find(component => component.type === 'HEADER')?.format;
}

export function supportedTemplate(category: string, components: TemplateComponent[]) {
  if (category === 'AUTHENTICATION') {
    if (!Array.isArray(components)) return false;
    const body = components.filter(c => c.type === 'BODY');
    const buttons = components.filter(c => c.type === 'BUTTONS');
    const footer = components.filter(c => c.type === 'FOOTER');
    const button = buttons[0]?.buttons?.[0];
    return body.length === 1 && variableCount(body[0].text) === 1 &&
      buttons.length === 1 && buttons[0].buttons?.length === 1 &&
      footer.length <= 1 && components.length === 2 + footer.length &&
      (button?.type === 'URL' || (button?.type === 'OTP' && button.otp_type === 'COPY_CODE'));
  }
  if (
    !['MARKETING', 'UTILITY'].includes(category) ||
    !Array.isArray(components) ||
    !components.length
  )
    return false;
  const types = components.map((c) => c.type);
  if (new Set(types).size !== types.length || types.filter((t) => t === 'BODY').length !== 1)
    return false;
  const carousel = components.find(c => c.type === 'CAROUSEL');
  if (carousel) {
    const body = components.find(c => c.type === 'BODY')?.text;
    const cards = carousel.cards;
    if (category !== 'MARKETING' || types.length !== 2 || !body ||
        variableCount(body) < 0 || variableCount(body) > 20 ||
        !Array.isArray(cards) || cards.length < 2 || cards.length > 10) return false;
    const format = carouselFormat(carousel);
    if (format === 'PRODUCT') {
      return cards.length === 2 && cards.every(card => {
        const items = card.components;
        const buttons = items?.find(item => item.type === 'BUTTONS')?.buttons;
        return items?.length === 2 && items.some(item => item.type === 'HEADER' && item.format === format) &&
          buttons?.length === 1 && buttons[0].type === 'SPM';
      });
    }
    if (format !== 'IMAGE' && format !== 'VIDEO') return false;
    return cards.every(card => {
      const items = card.components;
      const cardBody = items?.find(item => item.type === 'BODY')?.text;
      const buttons = items?.find(item => item.type === 'BUTTONS')?.buttons;
      return items?.length === 3 && items.some(item => item.type === 'HEADER' && item.format === format) &&
        !!cardBody && cardBody.length <= 160 && variableCount(cardBody) === 0 &&
        buttons?.length === 1 && buttons[0].type === 'URL' &&
        !!buttons[0].text && buttons[0].text.length <= 25 &&
        variableCount(buttons[0].url) === 0 && validButtonUrl(buttons[0].url);
    });
  }
  const buttons = components.find(c => c.type === 'BUTTONS')?.buttons ?? [];
  if (buttons.some(button => button.type === 'CATALOG') &&
      (category !== 'MARKETING' || buttons.length !== 1 || types.includes('HEADER')))
    return false;
  if (buttons.some(button => button.type === 'MPM') &&
      (category !== 'MARKETING' || buttons.length !== 1 ||
        components.find(component => component.type === 'HEADER')?.format !== 'TEXT'))
    return false;
  return components.every((c) => {
    if (c.type === 'BODY')
      return !!c.text && variableCount(c.text) >= 0 && variableCount(c.text) <= 20;
    if (c.type === 'FOOTER') return typeof c.text === 'string' && variableCount(c.text) === 0;
    if (c.type === 'HEADER')
      return c.format === 'TEXT'
        ? !!c.text && variableCount(c.text) >= 0 && variableCount(c.text) <= 1
        : ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(c.format ?? '');
    if (c.type === 'BUTTONS')
      return (
        !!c.buttons?.length &&
        c.buttons.length <= 10 &&
        c.buttons.every((b) => {
          if (!b.text || b.text.length > 25) return false;
          if (b.type === 'QUICK_REPLY' || b.type === 'CATALOG' || b.type === 'MPM') return true;
          if (b.type === 'PHONE_NUMBER') return /^\+?[0-9]{6,20}$/.test(b.phone_number ?? '');
          if (b.type === 'URL') return validButtonUrl(b.url);
          return false;
        })
      );
    return false;
  });
}
export function validateTemplateParameters(
  row: { body: string; category?: string; components?: TemplateComponent[] },
  value: NonNullable<MessageContent['template']>,
) {
  // Empty definitions are legacy BODY-only records, never an inferred rich definition.
  const components = row.components?.length ? row.components : [{ type: 'BODY', text: row.body }];
  if (!supportedTemplate(row.category ?? 'UTILITY', components))
    throw new BadRequestException(
      'Unsupported template definition; synchronize a supported provider variant',
    );
  if (
    variableCount(row.body) !== value.bodyParams.length ||
    value.bodyParams.some((v) => !v.trim())
  )
    throw new BadRequestException('Template BODY parameter count or order is invalid');
  if (row.category === 'AUTHENTICATION') {
    if (!/^[a-zA-Z0-9]{1,15}$/.test(value.bodyParams[0] ?? '') ||
        value.header || value.products || value.productCarousel || value.mediaCarousel || value.buttonParams?.length)
      throw new BadRequestException('Authentication templates require one alphanumeric code of up to 15 characters');
    return;
  }
  const header = components.find((c) => c.type === 'HEADER');
  if (header?.format === 'TEXT' && variableCount(header.text) === 1) {
    if (
      value.header?.type !== 'text' ||
      !value.header.text?.trim() ||
      value.header.text.length > 60
    )
      throw new BadRequestException('Template requires one text header value');
  } else if (header && ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(header.format ?? '')) {
    const kind = header.format!.toLowerCase();
    if (
      !value.header ||
      value.header.type === 'text' ||
      value.header.type !== kind ||
      !value.header.url
    )
      throw new BadRequestException(
        'Template header media type does not match its approved definition',
      );
    publicTemplateMedia(value.header.url);
    if (value.header.filename && kind !== 'document')
      throw new BadRequestException('Only document headers support filenames');
  } else if (value.header)
    throw new BadRequestException('This template does not accept header parameters');
  const carousel = components.find(c => c.type === 'CAROUSEL');
  const format = carouselFormat(carousel);
  if (format === 'PRODUCT' ? !productCarouselSchema.safeParse(value.productCarousel).success : !!value.productCarousel)
    throw new BadRequestException('Catalog and product IDs must match the approved product carousel');

  if (format === 'IMAGE' || format === 'VIDEO') {
    const media = mediaCarouselSchema.safeParse(value.mediaCarousel);
    if (!media.success || media.data.format !== format || media.data.urls.length !== carousel?.cards?.length)
      throw new BadRequestException('Media URLs must match the approved carousel card count and format');
    media.data.urls.forEach(publicTemplateMedia);
  } else if (value.mediaCarousel) {
    throw new BadRequestException('This template does not accept media carousel parameters');
  }

  const hasProducts = components.find(c => c.type === 'BUTTONS')?.buttons?.some(b => b.type === 'MPM');
  if (hasProducts ? !templateProductsSchema.safeParse(value.products).success : !!value.products)
    throw new BadRequestException('Product sections must match the approved multi-product template');

  const expected = (components.find((c) => c.type === 'BUTTONS')?.buttons ?? []).flatMap(
    (b, index) =>
      b.type === 'QUICK_REPLY'
        ? [{ index, type: 'quick_reply' }]
        : b.type === 'URL' && variableCount(b.url) === 1
          ? [{ index, type: 'url' }]
          : b.type === 'CATALOG' ? [{ index, type: 'catalog' }] : [],
  );
  const inputs = value.buttonParams ?? [];
  if (
    inputs.length !== expected.length ||
    new Set(inputs.map((b) => b.index)).size !== inputs.length ||
    expected.some(
      (e) => !inputs.some((b) => b.index === e.index && b.type === e.type && b.value.trim()),
    )
  )
    throw new BadRequestException(
      'Template button parameters must match the approved button indices and types',
    );
  // eslint-disable-next-line no-control-regex -- Reject control characters in catalog identifiers.
  if (inputs.some(b => b.type === 'catalog' && (b.value.length > 200 || /[\x00-\x1f\x7f]/.test(b.value))))
    throw new BadRequestException('Invalid catalog thumbnail product ID');
  if (inputs.some((b) => b.type === 'url' && /[\r\n]/.test(b.value)))
    throw new BadRequestException('Invalid dynamic URL suffix');
}
