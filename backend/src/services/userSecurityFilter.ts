import { AccountDeletionRequest, ACCOUNT_DELETION_ACTIVE_STATUSES } from '../models/AccountDeletionRequest';
import { BadRequestError } from '../utils/errors';
import { clean } from './userNetwork';

export async function userSecurityFilter(cohort: unknown, query?: unknown) {
  const search = clean(query, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const filter: Record<string, unknown> = { role: 'user' };
  if (search) filter.$or = [{ name: { $regex: search, $options: 'i' } }, { email: { $regex: search, $options: 'i' } }];
  if (cohort === 'deletions') {
    filter._id = { $in: await AccountDeletionRequest.distinct('userId', { status: { $in: [...ACCOUNT_DELETION_ACTIVE_STATUSES] } }) };
  } else if (cohort === 'blocked') {
    filter.blocked = true;
    filter.$and = [{ $or: [{ banExpiresAt: null }, { banExpiresAt: { $gt: new Date() } }] }];
  } else if (cohort !== undefined && cohort !== 'customers') {
    throw new BadRequestError('Unknown customer group.');
  }
  return filter;
}
