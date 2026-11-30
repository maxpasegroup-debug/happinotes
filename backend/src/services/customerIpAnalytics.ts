import type { PipelineStage } from 'mongoose';
import { User } from '../models/User';
import { UserDevice } from '../models/UserDevice';
import { UserNetwork } from '../models/UserNetwork';
import { userSecurityFilter } from './userSecurityFilter';

type Selection = { scope: string; query?: string; limit?: number };
type Counts = { total: number; reported: number; ipv6: number; distinct: number; shared: number; sharing: number; loginOnly: number };

export async function customerIpAnalytics(selection: Selection) {
  const filter = await userSecurityFilter(selection.scope, selection.query);
  const pipeline: PipelineStage[] = [{ $match: filter }];
  if (selection.limit) pipeline.push({ $sort: { createdAt: -1, _id: -1 } }, { $limit: selection.limit });
  // Match the displayed network record, including the legacy and login-history fallbacks.
  pipeline.push(
    { $lookup: { from: UserDevice.collection.name, localField: '_id', foreignField: 'userId',
      pipeline: [{ $sort: { lastSeen: -1, _id: -1 } }, { $limit: 1 }, { $project: { publicIp: 1 } }], as: 'devices' } },
    { $lookup: { from: UserNetwork.collection.name, localField: '_id', foreignField: 'userId',
      pipeline: [{ $project: { publicIp: 1 } }], as: 'legacy' } },
    { $project: {
      network: { $ifNull: [{ $first: '$devices' }, { $first: '$legacy' }] },
      login: { $arrayElemAt: [{ $filter: { input: '$loginHistory.publicIp', as: 'ip', cond: { $gt: ['$$ip', ''] } } }, -1] },
    } },
    { $project: {
      ip: { $toLower: { $cond: [{ $gt: ['$network.publicIp', ''] }, '$network.publicIp', '$login'] } },
      loginOnly: { $cond: [{ $and: [{ $not: [{ $gt: ['$network.publicIp', ''] }] }, { $gt: ['$login', ''] }] }, 1, 0] },
    } },
    { $group: { _id: '$ip', accounts: { $sum: 1 }, logins: { $sum: '$loginOnly' } } },
    { $set: { recorded: { $ne: ['$_id', ''] }, shared: { $and: [{ $ne: ['$_id', ''] }, { $gt: ['$accounts', 1] }] } } },
    { $group: { _id: null, total: { $sum: '$accounts' }, loginOnly: { $sum: '$logins' },
      reported: { $sum: { $cond: ['$recorded', '$accounts', 0] } },
      ipv6: { $sum: { $cond: [{ $regexMatch: { input: '$_id', regex: ':' } }, '$accounts', 0] } },
      distinct: { $sum: { $cond: ['$recorded', 1, 0] } },
      shared: { $sum: { $cond: ['$shared', 1, 0] } },
      sharing: { $sum: { $cond: ['$shared', '$accounts', 0] } },
    } },
  );
  const [counts] = await User.aggregate<Counts>(pipeline).allowDiskUse(true);
  const cohort = selection.scope === 'deletions' ? 'customers in the active deletion queue'
    : selection.scope === 'blocked' ? 'currently blocked customers' : 'customers';
  const group = (selection.limit ? `up to the ${selection.limit} newest ` : '') + cohort + (selection.query ? ' matching your search' : '');
  const sources = selection.scope === 'deletions' ? ['User Security', 'Deletion requests'] : ['User Security'];
  if (!counts) return { answer: `No records found for ${group} in User Security.`, sources };
  const { total, reported, ipv6, distinct, shared, sharing, loginOnly } = counts;
  const percentage = Number((reported * 100 / total).toFixed(1));
  const answer = [
    `Public IP coverage for ${group} in User Security`,
    `• IP coverage · ${reported} of ${total} accounts (${percentage}%). Missing IPs · ${total - reported}.`,
    `• IP sources · ${reported - loginOnly} from network reports, ${loginOnly} from login history only.`,
    `• Address families · ${reported - ipv6} accounts with IPv4, ${ipv6} with IPv6.`,
    `• Distinct public IPs · ${distinct}. Shared by multiple accounts · ${shared} (${sharing} accounts).`,
    'Each customer counts once, using the latest device report, the legacy network report if there is no device, or the last recorded login IP if the report lacks an address.',
  ].join('\n');
  return { answer, sources };
}
