import mongoose, { type ClientSession, type Types } from 'mongoose';
import { ForbiddenError, AppError } from '../utils/errors';
import { detachSecurityBlocks, preserveVpnBlocks } from './vpnSecurity';
import { UserDevice } from '../models/UserDevice';
import { UserNetwork } from '../models/UserNetwork';
import { emitAccountDeletionsChanged } from './realtime';
import { randomUUID } from 'crypto';
import { AccountDeletionReauth, AccountDeletionRequest, Otp, User } from '../models';
import { IAccountDeletionRequest } from '../models/AccountDeletionRequest';
import type { IUser } from '../models/User';
import { PasswordResetToken } from '../models/passwordResetToken';
import { StorePurchase } from '../models/StorePurchase';
import { SubscriptionPurchase } from '../models/SubscriptionPurchase';
import {
  blockDeletionForPolicy,
  claimNextDeletionRequest,
  completeDeletionCheckpoint,
  recordDeletionFailure,
  renewDeletionLease,
} from './accountDeletion';

const DEFAULT_LEASE_MS = 5 * 60 * 1000;
const DEFAULT_INTERVAL_MS = 30 * 1000;
const MAX_BATCH = 10;

type DeletionWorkerResult = 'processed' | 'idle' | 'blocked' | 'failed';

function matchedCount(result: unknown): number {
  const value = result as { matchedCount?: number; n?: number };
  return value.matchedCount ?? value.n ?? 0;
}

function deletionErrorCode(error: unknown): string {
  const code = error && typeof error === 'object' && 'code' in error
    ? String((error as { code?: unknown }).code)
    : '';
  return code.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 64) || 'WORKER_STEP_FAILED';
}

/** Ensure the durable account marker is present even if the API process
 * crashed after creating the request and before its compare-and-set. */
async function ensurePendingAccount(request: IAccountDeletionRequest): Promise<void> {
  const result = await User.updateOne(
    {
      _id: request.userId,
      ...(request.source === 'admin' ? { role: 'user' } : { blocked: { $ne: true } }),
      $or: [
        { deletionState: 'pending' },
        { deletionState: 'active' },
        { deletionState: { $exists: false } },
      ],
    },
    { $set: { deletionState: 'pending', deletionRequestedAt: request.requestedAt } },
  );
  if (!matchedCount(result)) {
    throw Object.assign(new Error('Account is unavailable for deletion'), {
      code: 'ACCOUNT_NOT_ELIGIBLE',
      retryable: false,
    });
  }
}

async function cleanupAuthArtifacts(request: IAccountDeletionRequest): Promise<void> {
  await UserDevice.deleteMany({ userId: request.userId });
  await UserNetwork.deleteMany({ userId: request.userId });
  await PasswordResetToken.deleteMany({ userId: request.userId });
  await AccountDeletionReauth.deleteMany({ userId: request.userId });

  // Otp predates userId and is keyed by the normalized email/phone identifier.
  // The User document remains present and pending throughout this stage, so a
  // unique identifier cannot be reassigned to a new account concurrently.
  const user = await User.findById(request.userId).select('email phoneNumber deletionState blocked vpnDetectionCount +vpnInstallationKeys');
  if (!user || user.deletionState !== 'pending') {
    throw Object.assign(new Error('Account deletion marker is no longer pending'), {
      code: 'ACCOUNT_NOT_PENDING',
      retryable: false,
    });
  }
  await preserveVpnBlocks(user);
  const credentialCleanup = await User.updateOne(
    { _id: request.userId, deletionState: 'pending', password: { $exists: true } },
    { $unset: { password: 1, activeLoginSessionId: 1, loginHistory: 1, vpnHistory: 1, vpnLastIp: 1 }, $inc: { sessionVersion: 1 } },
  );
  if (!matchedCount(credentialCleanup) && !(await User.exists({
    _id: request.userId,
    deletionState: 'pending',
    password: { $exists: false },
  }))) {
    throw Object.assign(new Error('Account deletion marker is no longer pending'), {
      code: 'ACCOUNT_NOT_PENDING',
      retryable: false,
    });
  }
  const identifiers = [user.email, user.phoneNumber].filter(
    (value): value is string => typeof value === 'string' && value.trim().length > 0,
  );
  if (identifiers.length > 0) await Otp.deleteMany({ identifier: { $in: identifiers } });
}

async function cleanupPreferencesAndDevices(request: IAccountDeletionRequest): Promise<void> {
  const result = await User.updateOne(
    { _id: request.userId, deletionState: 'pending' },
    {
      // These are user-owned, non-financial records. Entitlement removal runs
      // in its own ordered checkpoint after profile/contact cleanup.
      $set: { bookCollection: [], happyBiteCollection: [], favourites: [], fcmTokens: [] },
      $unset: { loginHistory: 1, activeLoginSessionId: 1 },
    },
  );
  if (!matchedCount(result)) {
    throw Object.assign(new Error('Account deletion marker is no longer pending'), {
      code: 'ACCOUNT_NOT_PENDING',
      retryable: false,
    });
  }
}

async function anonymizeProfile(request: IAccountDeletionRequest): Promise<void> {
  const result = await User.updateOne(
    { _id: request.userId, deletionState: 'pending' },
    { $set: { name: 'Deleted account', role: 'user', languagePreference: 'all' } },
  );
  if (!matchedCount(result)) {
    throw Object.assign(new Error('Account deletion marker is no longer pending'), {
      code: 'ACCOUNT_NOT_PENDING', retryable: false,
    });
  }
}

async function eraseContactFields(request: IAccountDeletionRequest): Promise<void> {
  const result = await User.updateOne(
    { _id: request.userId, deletionState: 'pending' },
    { $unset: { email: 1, phoneNumber: 1, googleId: 1, googleLinked: 1, profileImageUrl: 1 } },
  );
  if (!matchedCount(result)) {
    throw Object.assign(new Error('Account deletion marker is no longer pending'), {
      code: 'ACCOUNT_NOT_PENDING', retryable: false,
    });
  }
}

async function revokeHappiNotesEntitlements(request: IAccountDeletionRequest): Promise<void> {
  const result = await User.updateOne(
    { _id: request.userId, deletionState: 'pending' },
    { $set: { purchasedBooks: [] }, $unset: { subscription: 1 } },
  );
  if (!matchedCount(result)) {
    throw Object.assign(new Error('Account deletion marker is no longer pending'), {
      code: 'ACCOUNT_NOT_PENDING', retryable: false,
    });
  }
}

/** Remove direct account and content/offer links while retaining only
 * provisional transaction evidence. Legal/finance disposition remains gated. */
async function detachPurchaseLedgers(userId: Types.ObjectId, session?: ClientSession): Promise<void> {
  await StorePurchase.updateMany(
    { userId },
    { $unset: { userId: 1, bookId: 1, __v: 1 } },
    { session },
  );
  await SubscriptionPurchase.updateMany(
    { userId },
    { $unset: { userId: 1, planKey: 1, priceVersion: 1, __v: 1 } },
    { session },
  );
}

const erasureFields = 'role email phoneNumber blocked vpnDetectionCount +vpnInstallationKeys';
const cleanupBusy = () => new AppError('Account cleanup is running. Retry when it finishes.', 409);

// Delete only unclaimed requests. A racing worker either wins its lease and
// blocks erasure, or finds that its request has already been removed.
async function removeDeletionRequests(userId: Types.ObjectId, session?: ClientSession) {
  await AccountDeletionRequest.deleteMany({
    userId,
    $nor: [{ status: 'processing', $expr: { $gt: ['$leaseUntil', '$$NOW'] } }],
  }, { session });
  if (await AccountDeletionRequest.exists({ userId }).session(session ?? null)) throw cleanupBusy();
}

async function eraseCustomerOtps(user: IUser, session?: ClientSession) {
  const identifiers = [user.email, user.phoneNumber].filter(Boolean);
  if (!identifiers.length) return;
  const filter = { identifier: { $in: identifiers } };
  if (session) {
    await Otp.deleteMany(filter, { session });
    return;
  }
  // OTPs have no user ID. Fence a stalled attempt from touching codes issued
  // to a later account that registered with the same email or phone.
  const ids = await Otp.distinct('_id', filter);
  if (!await User.exists({ _id: user._id, adminErasureLeaseUntil: user.adminErasureLeaseUntil })) throw cleanupBusy();
  await Otp.deleteMany({ _id: { $in: ids } });
}

async function eraseRelatedData(user: IUser, session?: ClientSession) {
  const owner = { userId: user._id };
  await UserDevice.deleteMany(owner, { session });
  await UserNetwork.deleteMany(owner, { session });
  await PasswordResetToken.deleteMany(owner, { session });
  await AccountDeletionReauth.deleteMany(owner, { session });
  await eraseCustomerOtps(user, session);

  await detachPurchaseLedgers(user._id, session);
  await preserveVpnBlocks(user, session);
  await detachSecurityBlocks(user._id, session);
}

async function eraseStandaloneCustomer(userId: string) {
  // Reserve the identifiers and block authenticated writes until every cleanup
  // succeeds. A crashed process leaves a pending account that an admin can retry.
  if (await AccountDeletionRequest.exists({ userId, status: 'processing', $expr: { $gt: ['$leaseUntil', '$$NOW'] } })) {
    throw cleanupBusy();
  }
  const user = await User.findOneAndUpdate({
    _id: userId,
    role: 'user',
    $expr: { $lte: [{ $ifNull: ['$adminErasureLeaseUntil', new Date(0)] }, '$$NOW'] },
  }, [{ $set: {
    deletionState: 'pending',
    adminErasureLeaseUntil: { $add: ['$$NOW', DEFAULT_LEASE_MS] },
  } }], { new: true }).select(erasureFields + ' +adminErasureLeaseUntil');
  if (!user) {
    const current = await User.findById(userId).select('role');
    if (!current) return;
    if (current.role !== 'user') throw new ForbiddenError('Only customer accounts can be deleted here.');
    throw cleanupBusy();
  }

  const claim = { _id: user._id, role: 'user', adminErasureLeaseUntil: user.adminErasureLeaseUntil };
  try {
    await removeDeletionRequests(user._id);
    await eraseRelatedData(user);
    if (!(await User.deleteOne(claim)).deletedCount) throw cleanupBusy();
  } catch (error) {
    // Release our lease for an immediate retry. Keep the marker so a late
    // child write cannot recreate data already removed by this attempt.
    await User.updateOne(claim, { $set: { adminErasureLeaseUntil: new Date(0) } });
    if (error instanceof AppError) throw error;
    throw new AppError('Account deletion was interrupted. Retry Delete user to finish cleanup.', 503);
  }
}

/** The admin confirms permanent erasure separately from the self-service review workflow. */
export async function eraseCustomerData(userId: string): Promise<void> {
  const topology = await mongoose.connection.db!.admin().command({ hello: 1 });
  if (!topology.setName && topology.msg !== 'isdbgrid') {
    await eraseStandaloneCustomer(userId);
    return;
  }
  await mongoose.connection.transaction(async session => {
    const user = await User.findById(userId).select(erasureFields).session(session);
    if (!user) return; // Retrying after a committed delete is safe.
    if (user.role !== 'user') throw new ForbiddenError('Only customer accounts can be deleted here.');
    await removeDeletionRequests(user._id, session);
    await eraseRelatedData(user, session);
    await User.deleteOne({ _id: user._id, role: 'user' }, { session });
  });
}

/** Execute one claimed request. Each step is idempotent and recorded only
 * while the current worker still owns the lease. */
export async function processClaimedDeletionRequest(
  request: IAccountDeletionRequest,
  leaseOwner: string,
): Promise<DeletionWorkerResult> {
  let leaseLost = false;
  let heartbeatInFlight: Promise<void> | null = null;
  const renewLease = async (): Promise<void> => {
    try {
      if (!(await renewDeletionLease(request._id, leaseOwner, DEFAULT_LEASE_MS))) leaseLost = true;
    } catch {
      leaseLost = true;
    }
  };
  const heartbeatInterval = setInterval(() => {
    if (leaseLost || heartbeatInFlight) return;
    heartbeatInFlight = renewLease().finally(() => { heartbeatInFlight = null; });
  }, Math.max(1000, Math.floor(DEFAULT_LEASE_MS / 3)));
  heartbeatInterval.unref();

  const assertLeaseOwned = async (): Promise<void> => {
    if (heartbeatInFlight) await heartbeatInFlight;
    if (leaseLost || !(await renewDeletionLease(request._id, leaseOwner, DEFAULT_LEASE_MS))) {
      leaseLost = true;
      throw Object.assign(new Error('Deletion worker lease expired'), { code: 'LEASE_EXPIRED' });
    }
  };

  try {
    await assertLeaseOwned();
    await ensurePendingAccount(request);

    if (request.checkpoints?.authArtifacts !== 'complete') {
      await assertLeaseOwned();
      await cleanupAuthArtifacts(request);
      await assertLeaseOwned();
      if (!(await completeDeletionCheckpoint(request._id, leaseOwner, 'authArtifacts'))) {
        throw Object.assign(new Error('Deletion worker lease expired'), { code: 'LEASE_EXPIRED' });
      }
    }

    if (request.checkpoints?.preferencesAndDevices !== 'complete') {
      await assertLeaseOwned();
      await cleanupPreferencesAndDevices(request);
      await assertLeaseOwned();
      if (!(await completeDeletionCheckpoint(request._id, leaseOwner, 'preferencesAndDevices'))) {
        throw Object.assign(new Error('Deletion worker lease expired'), { code: 'LEASE_EXPIRED' });
      }
    }

    if (request.checkpoints?.profileAnonymization !== 'complete') {
      await assertLeaseOwned();
      await anonymizeProfile(request);
      await assertLeaseOwned();
      if (!(await completeDeletionCheckpoint(request._id, leaseOwner, 'profileAnonymization'))) {
        throw Object.assign(new Error('Deletion worker lease expired'), { code: 'LEASE_EXPIRED' });
      }
    }

    if (request.checkpoints?.contactCleanup !== 'complete') {
      await assertLeaseOwned();
      await eraseContactFields(request);
      await assertLeaseOwned();
      if (!(await completeDeletionCheckpoint(request._id, leaseOwner, 'contactCleanup'))) {
        throw Object.assign(new Error('Deletion worker lease expired'), { code: 'LEASE_EXPIRED' });
      }
    }

    if (request.checkpoints?.premiumEntitlement !== 'complete') {
      await assertLeaseOwned();
      await revokeHappiNotesEntitlements(request);
      await assertLeaseOwned();
      if (!(await completeDeletionCheckpoint(request._id, leaseOwner, 'premiumEntitlement'))) {
        throw Object.assign(new Error('Deletion worker lease expired'), { code: 'LEASE_EXPIRED' });
      }
    }

    if (request.checkpoints?.purchaseLedgerDetachment !== 'complete') {
      await assertLeaseOwned();
      await detachPurchaseLedgers(request.userId);
      await assertLeaseOwned();
      if (!(await completeDeletionCheckpoint(request._id, leaseOwner, 'purchaseLedgerDetachment'))) {
        throw Object.assign(new Error('Deletion worker lease expired'), { code: 'LEASE_EXPIRED' });
      }
    }

    // Detached transaction evidence (including provider identifiers/state),
    // support, provider, logs, backups and the minimal audit disposition remain
    // policy-dependent. Stop explicitly instead of claiming completion.
    await assertLeaseOwned();
    if (!(await blockDeletionForPolicy(request._id, leaseOwner))) {
      throw Object.assign(new Error('Deletion worker lease expired'), { code: 'LEASE_EXPIRED' });
    }
    return 'blocked';
  } catch (error) {
    const retryable = !error || typeof error !== 'object' || (error as { retryable?: boolean }).retryable !== false;
    await recordDeletionFailure(
      request._id,
      leaseOwner,
      deletionErrorCode(error),
      error instanceof Error ? error.message : 'Deletion worker failed',
      retryable,
      retryable ? 60 * 1000 : undefined,
    );
    return 'failed';
  } finally {
    emitAccountDeletionsChanged();
    clearInterval(heartbeatInterval);
    if (heartbeatInFlight) await heartbeatInFlight;
  }
}

/** Run a bounded batch. The lease owner is unique per process, while Mongo's
 * atomic claim prevents another replica from processing the same request. */
export async function runAccountDeletionWorkerOnce(
  leaseOwner = `account-deletion:${randomUUID()}`,
  maxBatch = MAX_BATCH,
): Promise<number> {
  let processed = 0;
  for (let index = 0; index < maxBatch; index += 1) {
    const request = await claimNextDeletionRequest(leaseOwner, DEFAULT_LEASE_MS);
    if (!request) break;
    processed += 1;
    await processClaimedDeletionRequest(request, leaseOwner);
  }
  return processed;
}

/** Start the worker inside the existing backend process. Every replica may
 * run this safely because request claims are lease-guarded. Set the flag to
 * `false` only for an intentionally worker-disabled non-production process. */
export function startAccountDeletionWorker(): () => void {
  if (process.env.ACCOUNT_DELETION_WORKER_ENABLED?.trim().toLowerCase() === 'false') {
    return () => undefined;
  }
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runAccountDeletionWorkerOnce();
    } catch {
      // A later tick retries eligible requests; request-level failures are
      // recorded by processClaimedDeletionRequest with a lease guard.
      console.error('Account deletion worker tick failed; will retry');
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(() => { void tick(); }, DEFAULT_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}

