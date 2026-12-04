/**
 * gcp.ts: the few Google Cloud calls the proxy and the guard make, over
 * plain REST with an access token from the metadata server. No Google SDKs.
 *
 * Everything goes through the `Gcp` interface so tests and local dev
 * (`GCP_FAKE=1`) use `fakeGcp()` instead.
 */

export interface Assessment {
  valid: boolean;
  action: string;
  score: number;
  /** The hostname of the page the token was made on. */
  hostname: string;
  /** Why an invalid token is invalid (reCAPTCHA's code), empty when valid. */
  invalidReason: string;
}

export interface IamBinding {
  role: string;
  members?: string[];
  condition?: unknown;
}

export interface IamPolicy {
  version?: number;
  bindings?: IamBinding[];
  etag?: string;
}

export interface Gcp {
  /** Micro-dollars spent on `day` (YYYY-MM-DD, UTC); 0 when nothing yet. */
  spentMicroUsd(day: string): Promise<number>;
  /** Add to `day`'s spend atomically (a negative amount gives back); returns the new total. */
  addSpend(day: string, microUsd: number): Promise<number>;
  /** Check a reCAPTCHA token for `expectedAction`. */
  assess(token: string, expectedAction: string): Promise<Assessment>;
  /** The IAM policy of a Cloud Run service. */
  getServicePolicy(service: string): Promise<IamPolicy>;
  setServicePolicy(service: string, policy: IamPolicy): Promise<void>;
}

type Fetch = typeof fetch;

const METADATA_TOKEN =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';

/** The default service account's access token, cached until a minute before it expires. */
export function metadataToken(fetchFn: Fetch = fetch, now: () => number = Date.now): () => Promise<string> {
  let cached: { token: string; until: number } | undefined;
  return async () => {
    if (cached && now() < cached.until) return cached.token;
    const res = await fetchFn(METADATA_TOKEN, { headers: { 'Metadata-Flavor': 'Google' } });
    if (!res.ok) throw new Error(`metadata token: HTTP ${res.status}`);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    cached = { token: body.access_token, until: now() + Math.max(0, body.expires_in - 60) * 1000 };
    return cached.token;
  };
}

export interface RealGcpOptions {
  project: string;
  region: string;
  recaptchaKey: string;
  fetch?: Fetch;
  token?: () => Promise<string>;
}

export function realGcp(options: RealGcpOptions): Gcp {
  const fetchFn = options.fetch ?? fetch;
  const token = options.token ?? metadataToken(fetchFn);
  const { project, region } = options;
  const docs = `projects/${project}/databases/(default)/documents`;

  async function call(url: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
    return fetchFn(url, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${await token()}`,
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  }

  async function json<T>(what: string, res: Response): Promise<T> {
    if (!res.ok) throw new Error(`${what}: HTTP ${res.status}`);
    return (await res.json()) as T;
  }

  const servicePath = (service: string) =>
    `https://run.googleapis.com/v2/projects/${project}/locations/${region}/services/${service}`;

  return {
    async spentMicroUsd(day) {
      const res = await call(`https://firestore.googleapis.com/v1/${docs}/budget/${day}`);
      if (res.status === 404) return 0;
      const doc = await json<{ fields?: Record<string, { integerValue?: string; doubleValue?: number }> }>(
        'firestore get', res);
      const field = doc.fields?.spentMicroUsd;
      return Number(field?.integerValue ?? field?.doubleValue ?? 0);
    },

    async addSpend(day, microUsd) {
      const name = `${docs}/budget/${day}`;
      // An update with an empty mask creates the document if it is missing and
      // changes no field; the transform then adds to the counter atomically.
      const res = await call(`https://firestore.googleapis.com/v1/${docs}:commit`, {
        method: 'POST',
        body: {
          writes: [{
            update: { name, fields: {} },
            updateMask: { fieldPaths: [] },
            updateTransforms: [{
              fieldPath: 'spentMicroUsd',
              increment: { integerValue: String(Math.round(microUsd)) },
            }],
          }],
        },
      });
      const body = await json<{
        writeResults?: { transformResults?: { integerValue?: string; doubleValue?: number }[] }[];
      }>('firestore commit', res);
      const total = body.writeResults?.[0]?.transformResults?.[0];
      const value = Number(total?.integerValue ?? total?.doubleValue);
      if (!Number.isFinite(value)) throw new Error('firestore commit: no new total in the answer');
      return value;
    },

    async assess(tokenValue, expectedAction) {
      const res = await call(`https://recaptchaenterprise.googleapis.com/v1/projects/${project}/assessments`, {
        method: 'POST',
        body: { event: { token: tokenValue, siteKey: options.recaptchaKey, expectedAction } },
      });
      const body = await json<{
        tokenProperties?: { valid?: boolean; action?: string; hostname?: string; invalidReason?: string };
        riskAnalysis?: { score?: number };
      }>('recaptcha assessment', res);
      const valid = body.tokenProperties?.valid === true;
      return {
        valid,
        action: body.tokenProperties?.action ?? '',
        score: body.riskAnalysis?.score ?? 0,
        hostname: body.tokenProperties?.hostname ?? '',
        invalidReason: valid ? '' : body.tokenProperties?.invalidReason ?? 'unknown',
      };
    },

    async getServicePolicy(service) {
      return json<IamPolicy>('getIamPolicy', await call(`${servicePath(service)}:getIamPolicy`));
    },

    async setServicePolicy(service, policy) {
      await json('setIamPolicy', await call(`${servicePath(service)}:setIamPolicy`, {
        method: 'POST',
        body: { policy },
      }));
    },
  };
}

/**
 * In-memory stand-in: a budget map, reCAPTCHA that always passes for
 * `hostname` (give it the studio's), one IAM policy per service.
 */
export function fakeGcp(hostname = 'localhost'): Gcp & { spend: Map<string, number>; policies: Map<string, IamPolicy> } {
  const spend = new Map<string, number>();
  const policies = new Map<string, IamPolicy>();
  return {
    spend,
    policies,
    async spentMicroUsd(day) {
      return spend.get(day) ?? 0;
    },
    async addSpend(day, microUsd) {
      const total = (spend.get(day) ?? 0) + Math.round(microUsd);
      spend.set(day, total);
      return total;
    },
    async assess(_token, expectedAction) {
      return { valid: true, action: expectedAction, score: 0.9, hostname, invalidReason: '' };
    },
    async getServicePolicy(service) {
      return structuredClone(policies.get(service) ?? { bindings: [] });
    },
    async setServicePolicy(service, policy) {
      policies.set(service, structuredClone(policy));
    },
  };
}
