import { z } from 'zod';
import { BadRequestException } from '@nestjs/common';
import { supportedTemplate, variableCount, TemplateComponent } from './template-contract';
import { parse } from '../common/zod';

const sample = z.string().trim().min(1).max(500);
const button = z.discriminatedUnion('type', [
  z.object({ type: z.literal('MPM'), text: z.string().trim().min(1).max(25) }).strict(),
  z.object({ type: z.literal('CATALOG'), text: z.string().trim().min(1).max(25) }).strict(),
  z.object({ type: z.literal('QUICK_REPLY'), text: z.string().trim().min(1).max(25) }).strict(),
  z
    .object({
      type: z.literal('PHONE_NUMBER'),
      text: z.string().trim().min(1).max(25),
      phone_number: z.string().regex(/^\+[0-9]{6,15}$/),
    })
    .strict(),
  z
    .object({
      type: z.literal('URL'),
      text: z.string().trim().min(1).max(25),
      url: z.string().max(2000),
      example: z.array(z.string().url().max(2000)).max(1).optional(),
    })
    .strict(),
]);
const header = z.discriminatedUnion('format', [
  z
    .object({
      type: z.literal('HEADER'),
      format: z.literal('TEXT'),
      text: z.string().trim().min(1).max(60),
      example: z
        .object({ header_text: z.array(sample).max(1) })
        .strict()
        .optional(),
    })
    .strict(),
  ...(['IMAGE', 'VIDEO', 'DOCUMENT'] as const).map((format) =>
    z
      .object({
        type: z.literal('HEADER'),
        format: z.literal(format),
        example: z
          .object({ header_handle: z.array(z.string().trim().min(1).max(4096)).length(1) })
          .strict(),
      })
      .strict(),
  ),
]);
const authenticationDraft = z.object({
  name: z.string().regex(/^[a-z0-9_]{1,512}$/),
  language: z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/),
  category: z.literal('AUTHENTICATION'),
  authentication: z.object({
    securityRecommendation: z.boolean(),
    expirationMinutes: z.number().int().min(1).max(90).optional(),
  }).strict(),
}).strict();

const schema = z
  .object({
    name: z.string().regex(/^[a-z0-9_]{1,512}$/),
    language: z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/),
    category: z.enum(['MARKETING', 'UTILITY']),
    body: z.string().trim().min(1).max(1024),
    examples: z.array(sample).max(20).default([]),
    header: header.optional(),
    footer: z.string().trim().min(1).max(60).optional(),
    buttons: z.array(button).max(10).default([]),
    productCarousel: z.literal(true).optional(),
    mediaCarousel: z.object({
      format: z.enum(['IMAGE', 'VIDEO']),
      cards: z.array(z.object({
        handle: z.string().trim().min(1).max(4096),
        body: z.string().trim().min(1).max(160),
        label: z.string().trim().min(1).max(25),
        url: z.string().trim().max(2000),
      }).strict()).min(2).max(10),
    }).strict().optional(),
  })
  .strict();
export function parseTemplateDraft(input: unknown) {
  if (input && typeof input === 'object' && 'category' in input && input.category === 'AUTHENTICATION') {
    const draft = parse(authenticationDraft, input);
    const arabic = draft.language === 'ar';
    const body = arabic ? 'رمز التحقق الخاص بك هو {{1}}.' : '{{1}} is your verification code.';
    const { securityRecommendation, expirationMinutes } = draft.authentication;
    return {
      ...draft,
      body,
      examples: [],
      header: undefined,
      components: [
        { type: 'BODY', add_security_recommendation: securityRecommendation },
        ...(expirationMinutes === undefined ? [] : [{ type: 'FOOTER', code_expiration_minutes: expirationMinutes }]),
        { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE', text: arabic ? 'نسخ الرمز' : 'Copy code' }] },
      ],
    };
  }
  const b = parse(schema, input);
  const orderedIndices = [
    ...new Set([...b.body.matchAll(/\{\{(\d+)\}\}/g)].map((match) => match[1])),
  ];
  if (
    variableCount(b.body) !== b.examples.length ||
    orderedIndices.some((index, i) => index !== String(i + 1))
  )
    throw new BadRequestException('Provide one example per BODY variable in contiguous order');
  if (
    b.header?.format === 'TEXT' &&
    variableCount(b.header.text) !== (b.header.example?.header_text.length ?? 0)
  )
    throw new BadRequestException('Provide one example per HEADER variable');
  // Quick replies and call-to-action buttons must each form a contiguous group.
  const groups = b.buttons.filter((button, i) => i === 0 || (button.type === 'QUICK_REPLY') !== (b.buttons[i - 1].type === 'QUICK_REPLY')).length;
  if (
    groups > 2 ||
    b.buttons.filter((x) => x.type === 'URL').length > 2 ||
    b.buttons.filter((x) => x.type === 'PHONE_NUMBER').length > 1
  )
    throw new BadRequestException(
      'Group quick replies and actions separately; use at most two URL buttons and one phone button',
    );
  for (const bt of b.buttons)
    if (bt.type === 'URL') {
      const count = variableCount(bt.url);
      if (count !== (bt.example?.length ?? 0))
        throw new BadRequestException('Dynamic URL buttons require a complete sample URL');
      if (count === 1) {
        const prefix = bt.url.slice(0, -5);
        if (
          !bt.example![0].startsWith(prefix) ||
          bt.example![0].length <= prefix.length ||
          /[{}\r\n]/.test(bt.example![0])
        )
          throw new BadRequestException('URL example must extend the static URL prefix');
      }
    }
  if ((b.productCarousel || b.mediaCarousel) && (b.header || b.footer || b.buttons.length))
    throw new BadRequestException('A carousel uses only a top-level body and cards');
  if (b.productCarousel && b.mediaCarousel)
    throw new BadRequestException('Select one carousel type');

  const { mediaCarousel } = b;
  const components = [
    ...(b.header ? [b.header] : []),
    {
      type: 'BODY',
      text: b.body,
      ...(b.examples.length ? { example: { body_text: [b.examples] } } : {}),
    },
    ...(b.productCarousel ? [{
      type: 'CAROUSEL',
      cards: Array.from({ length: 2 }, () => ({
        components: [
          { type: 'HEADER', format: 'PRODUCT' },
          { type: 'BUTTONS', buttons: [{ type: 'SPM', text: b.language === 'ar' ? 'عرض' : 'View' }] },
        ],
      })),
    }] : []),
    ...(mediaCarousel ? [{
      type: 'CAROUSEL',
      cards: mediaCarousel.cards.map(card => ({
        components: [
          { type: 'HEADER', format: mediaCarousel.format, example: { header_handle: [card.handle] } },
          { type: 'BODY', text: card.body },
          { type: 'BUTTONS', buttons: [{ type: 'URL', text: card.label, url: card.url }] },
        ],
      })),
    }] : []),
    ...(b.footer ? [{ type: 'FOOTER', text: b.footer }] : []),
    ...(b.buttons.length ? [{ type: 'BUTTONS', buttons: b.buttons }] : []),
  ];
  if (!supportedTemplate(b.category, components as TemplateComponent[]))
    throw new BadRequestException('Unsupported template definition');
  return { ...b, components };
}
