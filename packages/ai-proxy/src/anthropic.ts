/**
 * anthropic.ts: the Claude client, without a stored API key.
 *
 * On Cloud Run the proxy signs in with Anthropic's workload identity
 * federation: it asks the metadata server for a Google ID token of its own
 * service account (audience https://api.anthropic.com, with the email claim)
 * and the SDK trades it for a short-lived Claude token, scoped to one
 * workspace, refreshed before it expires.
 *
 * ANTHROPIC_FEDERATION holds the rule's ids as JSON (from Secret Manager, so
 * the organization id stays out of the public repo):
 *   {"ruleId":"fdrl_…","organizationId":"<uuid>","serviceAccountId":"svac_…","workspaceId":"wrkspc_…"}
 * serviceAccountId and workspaceId are optional. Without it, the SDK falls
 * back to ANTHROPIC_API_KEY (and ANTHROPIC_BASE_URL), for local runs against
 * a stub.
 */
import Anthropic from '@anthropic-ai/sdk';
import { oidcFederationProvider } from '@anthropic-ai/sdk/lib/credentials/oidc-federation';

type Fetch = typeof fetch;

export const ANTHROPIC_AUDIENCE = 'https://api.anthropic.com';

const METADATA_IDENTITY =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity' +
  `?audience=${encodeURIComponent(ANTHROPIC_AUDIENCE)}&format=full`;

export interface Federation {
  ruleId: string;
  organizationId: string;
  serviceAccountId?: string;
  workspaceId?: string;
}

/** The federation ids from ANTHROPIC_FEDERATION, or undefined when it is unset. Throws on a malformed value. */
export function readFederation(raw: string | undefined): Federation | undefined {
  if (!raw || !raw.trim()) return undefined;
  const v = JSON.parse(raw) as Partial<Federation>;
  if (typeof v.ruleId !== 'string' || !v.ruleId.startsWith('fdrl_')) throw new Error('ANTHROPIC_FEDERATION: ruleId must be fdrl_…');
  if (typeof v.organizationId !== 'string' || !v.organizationId) throw new Error('ANTHROPIC_FEDERATION: organizationId is missing');
  return {
    ruleId: v.ruleId,
    organizationId: v.organizationId,
    serviceAccountId: v.serviceAccountId || undefined,
    workspaceId: v.workspaceId || undefined,
  };
}

/** A fresh Google ID token for this service account, for Anthropic. */
export function googleIdentityToken(fetchFn: Fetch = fetch): () => Promise<string> {
  return async () => {
    const res = await fetchFn(METADATA_IDENTITY, { headers: { 'Metadata-Flavor': 'Google' } });
    if (!res.ok) throw new Error(`metadata identity token: HTTP ${res.status}`);
    return (await res.text()).trim();
  };
}

/** The client the proxy uses. The SDK caches the exchanged token and renews it before expiry. */
export function makeClient(env: NodeJS.ProcessEnv = process.env, fetchFn: Fetch = fetch): Anthropic {
  const federation = readFederation(env.ANTHROPIC_FEDERATION);
  const options = { maxRetries: 1, timeout: 25_000, fetch: fetchFn };
  if (!federation) return new Anthropic(options);
  return new Anthropic({
    ...options,
    credentials: oidcFederationProvider({
      identityTokenProvider: googleIdentityToken(fetchFn),
      federationRuleId: federation.ruleId,
      organizationId: federation.organizationId,
      serviceAccountId: federation.serviceAccountId,
      workspaceId: federation.workspaceId,
      baseURL: 'https://api.anthropic.com',
      fetch: fetchFn,
    }),
  });
}
