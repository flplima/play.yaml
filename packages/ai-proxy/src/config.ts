/**
 * config.ts: everything the proxy reads from its environment, read once.
 */

export interface Config {
  /** Origins allowed to call the API (the studio's), exact match. */
  allowedOrigins: string[];
  /** What the proxy may spend on Claude per UTC day. */
  dailyBudgetUsd: number;
  /** `AI_DISABLED=1`: every POST answers 503, status says disabled. */
  disabled: boolean;
  /** The Google Cloud project (Firestore, reCAPTCHA, Cloud Run). */
  gcpProject: string;
  region: string;
  /** The reCAPTCHA Enterprise site key the studio's tokens are made with. */
  recaptchaKey: string;
  /** `GCP_FAKE=1`: in-memory Firestore, reCAPTCHA always passes (local dev and tests). */
  gcpFake: boolean;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const budget = Number(env.DAILY_BUDGET_USD ?? '0.33');
  return {
    allowedOrigins: (env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((o) => o.trim().replace(/\/+$/, ''))
      .filter(Boolean),
    dailyBudgetUsd: Number.isFinite(budget) && budget >= 0 ? budget : 0.33,
    disabled: env.AI_DISABLED === '1',
    gcpProject: env.GCP_PROJECT ?? '',
    region: env.REGION ?? '',
    recaptchaKey: env.RECAPTCHA_KEY ?? '',
    gcpFake: env.GCP_FAKE === '1',
  };
}
