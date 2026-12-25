import { isIP } from 'node:net';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  BUILD_COMMIT: z.string().regex(/^(unknown|[0-9a-f]{40})$/).default('unknown'),
  BUILD_IMAGE_TAG: z.string().regex(/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$/).default('local'),
  RESTORE_REHEARSAL: z.enum(['0', '1']).default('0'),
  API_PORT: z.coerce.number().default(4000),
  APP_URL: z.string().url().default('http://localhost:3000'),
  DATABASE_URL: z.string().url(),
  METRICS_DATABASE_URL: z.preprocess((value) => value === '' ? undefined : value, z.string().url().optional()),
  OPS_TOKEN: z.preprocess((value) => value === '' ? undefined : value, z.string().min(32).optional()),
  DATABASE_ADMIN_URL: z.string().url().optional(),
  REDIS_URL: z.preprocess((value) => value === '' ? undefined : value, z.string().url().optional()),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  WIDGET_TOKEN_SECRET: z.union([z.string().min(32), z.literal('')]).optional(),
  TRUST_PROXY_ALLOWLIST: z.string().default(''),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  AUTH_BRIDGE_SECRET: z.union([z.string().min(32), z.literal("")]).optional(),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().default(900),
  REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(30),
  TRIAL_DAYS: z.coerce.number().default(14),
  PUBLIC_API_URL: z.string().url().default('http://localhost:4000'),
  ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'ENCRYPTION_KEY must be 64 hex chars'),
  META_GRAPH_VERSION: z.string().regex(/^v[0-9]+\.[0-9]+$/).default('v21.0'),
  META_APP_SECRET: z.string().optional(),
  META_VERIFY_TOKEN: z.string().optional(),
  UPLOAD_DIR: z.string().default('./uploads'),
  PLATFORM_AI_ADMIN_IDS: z.string().default('').transform((value) => value.split(',').map((id) => id.trim()).filter(Boolean))
    .pipe(z.array(z.string().uuid())),
  PLATFORM_AI_CORRECTOR_IDS: z.string().default('').transform((value) => value.split(',').map((id) => id.trim()).filter(Boolean))
    .pipe(z.array(z.string().uuid())),
  ANTHROPIC_API_KEY: z.string().optional(),
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(8).max(600).default(600),
  AI_MODEL: z.string().default('claude-haiku-5-5'),
  EMBEDDING_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  EMBEDDING_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
  EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
}).superRefine((value, context) => {
  const issue = (path: string, message: string) => context.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
  if (value.RESTORE_REHEARSAL === '1' && value.NODE_ENV !== 'test') {
    issue('RESTORE_REHEARSAL', 'Restore rehearsal mode requires NODE_ENV=test');
  }
  if ((!value.WIDGET_TOKEN_SECRET && process.env.NODE_ENV !== 'development') ||
      (value.WIDGET_TOKEN_SECRET && value.WIDGET_TOKEN_SECRET === value.JWT_SECRET)) {
    issue('WIDGET_TOKEN_SECRET', 'Set a separate widget signing key. JWT fallback requires explicit NODE_ENV=development.');
  }
  if ((value.NODE_ENV === 'production' || value.METRICS_DATABASE_URL) && !value.OPS_TOKEN) {
    issue('OPS_TOKEN', 'Set an operator token in production or when metrics are configured');
  }
  if (value.NODE_ENV === 'production' && !value.REDIS_URL) {
    issue('REDIS_URL', 'Redis is required in production');
  }
  if (value.NODE_ENV === 'production' && !value.AUTH_BRIDGE_SECRET) {
    issue('AUTH_BRIDGE_SECRET', 'Configure the shared web/API bridge secret in production');
  }
  if (value.NODE_ENV === 'production' && !value.CORS_ORIGINS.split(',').some((origin) => origin.trim())) {
    issue('CORS_ORIGINS', 'Production requires at least one dashboard origin');
  }
  if (value.NODE_ENV === 'production' && process.env.CORS_ORIGINS === undefined) {
    issue('CORS_ORIGINS', 'Configure dashboard origins explicitly in production');
  }
  if (process.env.TRUST_PROXY && !value.TRUST_PROXY_ALLOWLIST.trim()) {
    issue('TRUST_PROXY_ALLOWLIST', 'Configure proxy IP addresses or CIDR networks. Hop counts alone are unsupported.');
  }
  for (const entry of value.TRUST_PROXY_ALLOWLIST.split(',').map((item) => item.trim()).filter(Boolean)) {
    const [address, bits, extra] = entry.split('/');
    const family = isIP(address);
    if (!family || extra !== undefined || (bits !== undefined && (!/^\d+$/.test(bits) || Number(bits) < 1 || Number(bits) > (family === 4 ? 32 : 128)))) {
      issue('TRUST_PROXY_ALLOWLIST', 'Use IP addresses or CIDR networks with nonzero prefix lengths');
    }
  }
});

export type Env = z.infer<typeof schema>;

export function loadEnv(): Env {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    console.error('Invalid environment variables:', parsed.error.flatten().fieldErrors);
    process.exit(1);
  }
  return parsed.data;
}

export const env = loadEnv();
