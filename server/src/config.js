import 'dotenv/config';
import { z } from 'zod';
import fs from 'node:fs';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('127.0.0.1'),
  DATABASE_URL: z.string().min(1),
  APP_ORIGIN: z.string().url(),
  COOKIE_SECRET: z.string().min(32),
  MIGRATION_TOKEN: z.string().default(''),
  SESSION_HOURS: z.coerce.number().int().min(1).max(168).default(12),
  DEFAULT_DELIVERY_FEE: z.coerce.number().nonnegative().default(0),
  IFOOD_ENABLED: z.string().default('false').transform(value => value === 'true'),
  IFOOD_CLIENT_ID: z.string().default(''),
  IFOOD_CLIENT_SECRET: z.string().default(''),
  IFOOD_MERCHANT_ID: z.string().default(''),
  IFOOD_POLL_SECONDS: z.coerce.number().int().min(15).max(300).default(30),
  IFOOD_TOTAL_FEE_PERCENT: z.coerce.number().min(0).max(99).default(26.2),
  AI_ENABLED: z.string().default('false').transform(value => value === 'true'),
  OPENAI_API_KEY: z.string().default(''),
  OPENAI_MODEL: z.string().min(1).default('gpt-5.6-luna'),
  RESEND_API_KEY: z.string().default(''),
  MAIL_HOST: z.string().default('smtp.gmail.com'),
  MAIL_PORT: z.coerce.number().int().positive().default(465),
  MAIL_SECURE: z.string().default('true').transform(value => value === 'true'),
  MAIL_USER: z.union([z.string().email(), z.literal('')]).default(''),
  MAIL_PASSWORD: z.string().default(''),
  MAIL_FROM: z.string().email().default('petisbarteodoro@gmail.com'),
  GOOGLE_VISION_API_KEY: z.string().default(''),
  WHATSAPP_ENABLED: z.string().default('false').transform(value => value === 'true'),
  WHATSAPP_GRAPH_API_VERSION: z.string().regex(/^v\d+\.\d+$/).default('v23.0'),
  WHATSAPP_PHONE_NUMBER_ID: z.string().default(''),
  WHATSAPP_ACCESS_TOKEN: z.string().default(''),
  WHATSAPP_VERIFY_TOKEN: z.string().default(''),
  MERCADOPAGO_ENABLED: z.string().default('false').transform(value => value === 'true'),
  MERCADOPAGO_ACCESS_TOKEN_FILE: z.string().default('/etc/petisbar/mercadopago-sandbox-token'),
  MERCADOPAGO_ENV: z.enum(['sandbox', 'production']).default('sandbox'),
}).superRefine((value, context) => {
  if (value.IFOOD_ENABLED && (!value.IFOOD_CLIENT_ID || !value.IFOOD_CLIENT_SECRET || !value.IFOOD_MERCHANT_ID)) {
    context.addIssue({ code: 'custom', message: 'Credenciais do iFood são obrigatórias quando IFOOD_ENABLED=true' });
  }
  if (value.AI_ENABLED && !value.OPENAI_API_KEY) {
    context.addIssue({ code: 'custom', message: 'OPENAI_API_KEY é obrigatória quando AI_ENABLED=true' });
  }
  if (value.WHATSAPP_ENABLED && (!value.WHATSAPP_PHONE_NUMBER_ID || !value.WHATSAPP_ACCESS_TOKEN || !value.WHATSAPP_VERIFY_TOKEN)) {
    context.addIssue({ code: 'custom', message: 'Credenciais da Meta Cloud API são obrigatórias quando WHATSAPP_ENABLED=true' });
  }
  if (value.MERCADOPAGO_ENABLED) {
    try {
      if (!fs.statSync(value.MERCADOPAGO_ACCESS_TOKEN_FILE).isFile()) throw new Error('not a file');
    } catch {
      context.addIssue({ code: 'custom', message: 'Arquivo de token do Mercado Pago não encontrado quando MERCADOPAGO_ENABLED=true' });
    }
  }
});

export const config = schema.parse(process.env);
export const isProduction = config.NODE_ENV === 'production';
