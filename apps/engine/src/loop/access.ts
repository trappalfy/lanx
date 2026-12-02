import { ERR, isAllowed, type Allowlist } from '@lanx/core';

interface AccessDeps {
  live: boolean;
  allow: Allowlist;
  keyWorks: (user: string) => Promise<boolean>;
  feeApproved: (user: string) => Promise<boolean>;
}

/** Null when the account may open now, otherwise the reason. Closing is never refused. */
export function makeMayOpen(d: AccessDeps): (user: string) => Promise<string | null> {
  return async (user) => {
    if (!d.live) return null;
    if (!isAllowed(d.allow, user)) return ERR.closedTest;
    if (!(await d.keyWorks(user))) return 'Enable trading first.';
    return (await d.feeApproved(user)) ? null : 'Approve the Lanx fee first.';
  };
}
