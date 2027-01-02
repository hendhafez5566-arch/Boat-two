import { z } from 'zod';

export const envSchema = z.object({
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  EMAIL_RECEIPTS_ENABLED: z.enum(['true', 'false']).default('false'),
  EMAIL_RECEIPT_SECRET: z.string().min(32).optional(),
  EMAIL_DELIVERY_ENABLED: z.enum(['true', 'false']).default('false'),
  EMAIL_GATEWAY_URL: z
    .string()
    .url()
    .refine((value) => {
      const u = new URL(value);
      return u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash;
    })
    .optional(),
  EMAIL_GATEWAY_TOKEN: z.string().min(16).optional(),
  AI_PROVIDER_CALLS_ENABLED: z.enum(['true', 'false']).default('false'),
  EXTERNAL_DELIVERY_ENABLED: z.enum(['true', 'false']).default('false'),
  BILLING_PAST_DUE_GRACE_DAYS: z.coerce.number().int().min(0).max(90).default(7),
  BILLING_SUBSCRIPTION_CHANGES_ENABLED: z.enum(['true', 'false']).default('false'),
  BILLING_AUTOMATIC_RECONCILIATION_ENABLED: z.enum(['true', 'false']).default('false'),
  CUSTOM_DOMAINS_ENABLED: z.enum(['true', 'false']).default('false'),
  PLATFORM_DATABASE_URL: z.string().url().optional(),
  PLATFORM_JWT_SECRET: z.string().min(32).optional(),
  PLATFORM_OPERATOR_ROLES: z.string().default('{}'),
  PLATFORM_ADMIN_USER_IDS: z.string().default(''),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().default(4000),
  APP_URL: z.string().url().default('http://localhost:3000'),
  DATABASE_URL: z.string().url(),
  DATABASE_ADMIN_URL: z.string().url().optional(),
  REDIS_URL: z.string().url(),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  WIDGET_TOKEN_SECRET: z.string().min(32).optional(),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().default(900),
  REFRESH_TTL_DAYS: z.coerce.number().default(30),
  TRIAL_DAYS: z.coerce.number().default(14),
  PUBLIC_API_URL: z.string().url().default('http://localhost:4000'),
  ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'ENCRYPTION_KEY must be 64 hex chars'),
  WHATSAPP_PREVIEW_TEMPLATE_CHANNEL_ID: z.string().uuid().optional(),
  META_CONNECT_ENABLED: z.enum(['true', 'false']).default('false'),
  META_APP_ID: z.string().optional(),
  META_EMBEDDED_CONFIG_ID: z.string().optional(),
  META_EMBEDDED_CATALOG_CONFIG_ID: z.string().optional(),
  META_APP_SECRET: z.string().optional(),
  META_VERIFY_TOKEN: z.string().optional(),
  UPLOAD_DIR: z.string().default('./uploads'),
  ATTACHMENT_STORAGE: z.enum(['filesystem', 's3']).default('filesystem'),
  S3_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_PREFIX: z.string().default(''),
  S3_ALLOW_HTTP: z.enum(['true', 'false']).default('false'),
  ANTHROPIC_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default('claude-haiku-5-5'),
  EMBEDDING_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  EMBEDDING_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
  EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
}).superRefine((settings, ctx) => {
  if (settings.NODE_ENV === 'production' && !settings.WIDGET_TOKEN_SECRET)
    ctx.addIssue({ code: 'custom', path: ['WIDGET_TOKEN_SECRET'], message: 'Required in production' });
  if (settings.WIDGET_TOKEN_SECRET === settings.JWT_SECRET)
    ctx.addIssue({ code: 'custom', path: ['WIDGET_TOKEN_SECRET'], message: 'Must differ from JWT_SECRET' });
  if (settings.ATTACHMENT_STORAGE === 's3') {
    for (const key of ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const)
      if (!settings[key]) ctx.addIssue({code: 'custom', path: [key], message: 'Required for S3 attachment storage'});
  }
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error('Invalid environment variables:', parsed.error.flatten().fieldErrors);
    process.exit(1);
  }
  return parsed.data;
}

export const env = loadEnv();
