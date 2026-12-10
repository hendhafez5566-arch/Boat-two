import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

const httpUrl = z.string().url().max(2048).refine(value=>{
  const url=new URL(value);return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password;
},'Only HTTP/HTTPS URLs without embedded credentials are allowed');

const row = z.object({
  id: z.string().min(1).max(200),
  title: z.string().min(1).max(24),
  description: z.string().max(72).optional(),
  fullTitle: z.string().max(120).optional(),
  price: z.string().max(80).optional(),
  imageUrl: httpUrl.optional(),
});

// eslint-disable-next-line no-control-regex -- Reject control characters in catalog identifiers.
const retailerId = z.string().trim().min(1).max(200).regex(/^[^\x00-\x1f\x7f]+$/);
export const templateProductsSchema = z.object({
  thumbnail: retailerId,
  sections: z.array(z.object({
    title: z.string().trim().min(1).max(24),
    retailerIds: z.array(retailerId).min(1).max(30),
  }).strict()).min(1).max(10),
}).strict().refine(({ sections }) => {
  const ids = sections.flatMap(section => section.retailerIds);
  return ids.length <= 30 && new Set(ids).size === ids.length;
}, 'Use at most 30 unique products per template');

export const productCarouselSchema = z.object({
  catalogId: z.string().trim().regex(/^\d{1,30}$/),
  retailerIds: z.array(retailerId).min(2).max(10),
}).strict().refine(value => new Set(value.retailerIds).size === value.retailerIds.length, 'Use unique carousel product IDs');

export const mediaCarouselSchema = z.object({
  format: z.enum(['IMAGE', 'VIDEO']),
  urls: z.array(httpUrl).min(2).max(10),
}).strict();

export const contentSchema = z
  .object({
    typingSeconds:z.number().int().min(0).max(5).optional(),
    telegramSender:z.object({id:z.string().max(30),name:z.string().max(200)}).optional(),
    flowReply:z.record(z.string(), z.unknown()).optional(),
    order:z.object({catalogId:z.string(),items:z.array(z.object({retailerId:z.string(),quantity:z.number().int().positive(),price:z.string(),currency:z.string()})).max(30)}).optional(),
    product:z.object({catalogId:z.string().min(1).max(200),retailerId:z.string().min(1).max(200)}).optional(),
    productList:z.object({catalogId:z.string().min(1).max(200),sections:z.array(z.object({title:z.string().min(1).max(24),retailerIds:z.array(z.string().min(1).max(200)).min(1).max(30)})).min(1).max(10)}).optional(),
    whatsappFlow:z.object({flowId:z.string().regex(/^\d+$/),token:z.string().min(1).max(200),cta:z.string().min(1).max(20),screen:z.string().min(1).max(80),data:z.record(z.string(), z.unknown()).optional()}).optional(),
    header: z.discriminatedUnion('type',[z.object({type:z.literal('text'),text:z.string().min(1).max(60)}),z.object({type:z.literal('image'),url:httpUrl})]).optional(),
    footer: z.string().max(60).optional(),
    template: z
      .object({
        name: z.string().regex(/^[a-z0-9_]{1,512}$/),
        language: z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/),
        bodyParams: z.array(z.string().min(1).max(1024)).max(20).default([]),
        header: z
          .discriminatedUnion('type', [
            z.object({ type: z.literal('text'), text: z.string().min(1).max(60) }).strict(),
            z
              .object({
                type: z.enum(['image', 'video', 'document']),
                url: httpUrl,
                filename: z.string().min(1).max(200).optional(),
              })
              .strict(),
          ])
          .optional(),
        products: templateProductsSchema.optional(),
        productCarousel: productCarouselSchema.optional(),
        mediaCarousel: mediaCarouselSchema.optional(),
        buttonParams: z
          .array(
            z
              .object({
                index: z.number().int().min(0).max(9),
                type: z.enum(['quick_reply', 'url', 'catalog']),
                value: z.string().min(1).max(1024),
              })
              .strict(),
          )
          .max(10)
          .optional(),
      })
      .strict()
      .optional(),
    text: z.string().max(4096).optional(),
    media: z
      .object({
        kind: z.enum(['image', 'video', 'audio', 'file']),
        url: httpUrl.optional(),
        providerMediaId: z.string().optional(),
        caption: z.string().max(1024).optional(),
        filename: z.string().max(200).optional(),
        mimeType: z.string().max(100).optional(),
      })
      .optional(),
    buttons: z
      .array(z.object({ id: z.string().min(1).max(200), title: z.string().min(1).max(20) }))
      .max(3)
      .optional(),
    list: z
      .object({
        buttonText: z.string().min(1).max(20),
        presentation: z.literal('cards').optional(),
        cardAction: z.enum(['select', 'book']).optional(),
        sections: z
          .array(
            z.object({ title: z.string().max(24).optional(), rows: z.array(row).min(1).max(10) }),
          )
          .min(1)
          .max(10),
      })
      .optional(),
    cta: z
      .object({
        text: z.string().min(1).max(20),
        url: httpUrl,
      })
      .optional(),
    reply: z.object({ id: z.string(), title: z.string() }).optional(),
    location: z
      .object({
        lat: z.number(),
        lng: z.number(),
        name: z.string().optional(),
        address: z.string().optional(),
      })
      .optional(),
  })
  .refine((c) => Object.values(c).some((v) => v !== undefined), 'Empty message');

export type MessageContent = z.infer<typeof contentSchema> & {
  /** Supplied only by authenticated WhatsApp webhooks, never by the outbound schema. */
  metaAdReferral?: { adId: string };
};

export function messageTypeOf(c: MessageContent): string {
  if(c.product||c.productList||c.whatsappFlow)return 'interactive';
  if (c.reply) return 'interactive_reply';
  if (c.media) return 'media';
  if (c.location) return 'location';
  if (c.buttons || c.list || c.cta) return 'interactive';
  return 'text';
}

/** قواعد الرسائل الصادرة (حدود واتساب هي الأضيق، فنلتزم بها لكل القنوات) */
export function validateOutbound(c: MessageContent) {
  for(const url of [c.media?.url,c.header?.type==='image'?c.header.url:undefined,c.cta?.url,c.template?.header&&c.template.header.type!=='text'?c.template.header.url:undefined])if(url&&!httpUrl.safeParse(url).success)throw new BadRequestException('Unsafe message URL');
  if((c.text?.length??0)>4096)throw new BadRequestException('Message text exceeds 4096 characters after formatting');
  if((c.media?.caption?.length??0)>1024)throw new BadRequestException('Media caption exceeds 1024 characters after formatting');
  if(c.telegramSender||c.flowReply||c.order)throw new BadRequestException('Form replies and orders are inbound-only');
  if(c.product||c.productList||c.whatsappFlow){if(!c.text||c.text.length>1024)throw new BadRequestException('Native interactive body requires 1–1024 characters');if([c.product,c.productList,c.whatsappFlow].filter(Boolean).length>1||c.buttons||c.list||c.cta||c.template||c.media)throw new BadRequestException('Native product/flow cannot be combined with another action');}
  if ((c.header?.type === 'text' && (!c.header.text || c.header.text.length > 60)) || (c.footer?.length ?? 0) > 60) throw new BadRequestException('Interactive header/footer supports at most 60 characters');
  if ((c.header || c.footer) && !(c.buttons || c.list || c.cta)) throw new BadRequestException('Header/footer require an interactive message');
  if (c.header && c.media) throw new BadRequestException('Choose either an explicit header or media header');
  if ((c.buttons || c.list || c.cta) && (c.text?.length ?? 0) > 1024) throw new BadRequestException('Interactive body supports at most 1024 characters');
  if (c.template && (c.text || c.media || c.buttons || c.list || c.cta || c.location || c.reply))
    throw new BadRequestException('Template must be sent without other content');
  if (c.reply) throw new BadRequestException('reply is only valid for inbound messages');
  if ((c.buttons || c.list) && !c.text) throw new BadRequestException('Buttons/list require text');
  if (c.buttons && c.list) throw new BadRequestException('Use either buttons or list, not both');
  if ((c.buttons || c.list || c.cta) && c.media && c.media.kind !== 'image')
    throw new BadRequestException('Interactive messages can only carry an image header');
  if (c.cta && !c.text) throw new BadRequestException('CTA button requires text');
  if (c.cta && (c.buttons || c.list)) throw new BadRequestException('CTA cannot be combined with buttons or list');
  if (c.media && !c.media.url) throw new BadRequestException('Outbound media requires a url');
  if (c.list) {
    if (c.list.presentation === 'cards' && c.list.sections.some((section) =>
      section.rows.some((row) => !row.fullTitle || !row.price)
    )) throw new BadRequestException('Visual catalog cards require a product title and price');
    const total = c.list.sections.reduce((n, s) => n + s.rows.length, 0);
    if (total > 10) throw new BadRequestException('List supports at most 10 rows in total');
  }
}
