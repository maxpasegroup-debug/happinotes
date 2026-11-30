import { AccountDeletionRequest, ACCOUNT_DELETION_ACTIVE_STATUSES, Content, HappyBite, SubscriptionPlan, User } from '../models';
import { StoreProduct } from '../models/StoreProduct';

type Group = { _id: Record<string, unknown>; count: number };
function totals(rows: Group[]) {
  const by: Record<string, Record<string, number>> = {};
  let total = 0;
  for (const row of rows) {
    total += row.count;
    for (const [field, value] of Object.entries(row._id)) {
      const group = by[field] ??= Object.create(null);
      const key = String(value ?? '').trim() || 'unspecified';
      group[key] = (group[key] || 0) + row.count;
    }
  }
  return { total, by };
}

export async function contentTotals(booksOnly = false) {
  const rows = await Content.aggregate<Group>([
    ...(booksOnly ? [{ $match: { contentType: 'lifebook' } }] : []),
    { $group: { _id: { kind: '$contentType', status: { $ifNull: ['$status', 'unspecified'] }, access: { $ifNull: ['$type', 'unspecified'] },
      language: { $ifNull: ['$language', 'unspecified'] }, featured: '$featured' }, count: { $sum: 1 } } },
  ]);
  return totals(rows);
}

export async function biteTotals() {
  const rows = await HappyBite.aggregate<Group>([{ $group: { _id: {
    published: { $ifNull: ['$published', false] }, access: { $ifNull: ['$accessType', 'free'] },
    language: { $ifNull: ['$language', 'unspecified'] },
  }, count: { $sum: 1 } } }]);
  return totals(rows);
}

export function activeDeletionCount() {
  return AccountDeletionRequest.countDocuments({ status: { $in: [...ACCOUNT_DELETION_ACTIVE_STATUSES] } }).exec();
}
export async function accountCounts() {
  const [totalCustomerAccounts, currentlyBlockedCustomerAccounts] = await Promise.all([
    User.countDocuments({ role: 'user' }),
    User.countDocuments({ role: 'user', blocked: true, $or: [{ banExpiresAt: null }, { banExpiresAt: { $gt: new Date() } }] }),
  ]);
  return { totalCustomerAccounts, currentlyBlockedCustomerAccounts };
}
export function planRows() {
  return SubscriptionPlan.find().select('key billingPeriod priceInr active -_id').sort({ key: 1 }).lean();
}
export function storeRows() {
  return StoreProduct.aggregate<{ _id: { android?: string; ios?: string }; count: number }>([
    { $group: { _id: { android: '$android.status', ios: '$ios.status' }, count: { $sum: 1 } } },
  ]);
}
