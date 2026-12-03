/**
 * guard.ts: the budget guard (same image, `ROLE=guard`). The project's
 * billing budget publishes to Pub/Sub, which pushes each alert here. Once
 * the cost reaches the budget, the guard takes `allUsers` off the proxy's
 * `roles/run.invoker`, so the public can no longer call it. Every answer is
 * 204 (a 5xx only when Google Cloud itself fails, so Pub/Sub retries), and
 * running it twice changes nothing.
 */
import type { Gcp, IamPolicy } from './gcp';

export const GUARDED_SERVICE = 'ai-proxy';
const INVOKER = 'roles/run.invoker';
const PUBLIC = 'allUsers';

export interface BudgetAlert {
  costAmount: number;
  budgetAmount: number;
}

/** The alert inside a Pub/Sub push body, or undefined when it isn't one. */
export function readAlert(body: string): BudgetAlert | undefined {
  try {
    const push = JSON.parse(body) as { message?: { data?: string } };
    const data = push.message?.data;
    if (typeof data !== 'string') return undefined;
    const alert = JSON.parse(Buffer.from(data, 'base64').toString('utf8')) as Partial<BudgetAlert>;
    const costAmount = Number(alert.costAmount);
    const budgetAmount = Number(alert.budgetAmount);
    if (!Number.isFinite(costAmount) || !Number.isFinite(budgetAmount)) return undefined;
    return { costAmount, budgetAmount };
  } catch {
    return undefined;
  }
}

/** The policy with `allUsers` gone from the invoker role; undefined when it wasn't there. */
export function withoutPublic(policy: IamPolicy): IamPolicy | undefined {
  const bindings = policy.bindings ?? [];
  if (!bindings.some((b) => b.role === INVOKER && b.members?.includes(PUBLIC))) return undefined;
  const next = bindings
    .map((b) => (b.role === INVOKER ? { ...b, members: (b.members ?? []).filter((m) => m !== PUBLIC) } : b))
    .filter((b) => (b.members ?? []).length > 0);
  return { ...policy, bindings: next };
}

export interface GuardResult {
  status: number;
  action: 'ignored' | 'under_budget' | 'closed' | 'already_closed' | 'error';
}

export async function handleAlert(
  body: string,
  gcp: Gcp,
  log: (line: Record<string, unknown>) => void = (line) => console.log(JSON.stringify(line)),
): Promise<GuardResult> {
  const alert = readAlert(body);
  if (!alert) {
    log({ event: 'guard', action: 'ignored', reason: 'not a budget alert' });
    return { status: 204, action: 'ignored' };
  }
  const { costAmount, budgetAmount } = alert;
  if (!(budgetAmount > 0) || costAmount < budgetAmount) {
    log({ event: 'guard', action: 'under_budget', costAmount, budgetAmount });
    return { status: 204, action: 'under_budget' };
  }
  try {
    const policy = await gcp.getServicePolicy(GUARDED_SERVICE);
    const next = withoutPublic(policy);
    if (!next) {
      log({ event: 'guard', action: 'already_closed', costAmount, budgetAmount });
      return { status: 204, action: 'already_closed' };
    }
    await gcp.setServicePolicy(GUARDED_SERVICE, next);
    log({ event: 'guard', action: 'closed', service: GUARDED_SERVICE, costAmount, budgetAmount });
    return { status: 204, action: 'closed' };
  } catch (error) {
    log({ event: 'guard', action: 'error', message: error instanceof Error ? error.message : String(error) });
    return { status: 500, action: 'error' };
  }
}
