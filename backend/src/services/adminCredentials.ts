import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Types } from 'mongoose';
import { AdminCredential } from '../models/AdminCredential';
import { AppError, BadRequestError, NotFoundError } from '../utils/errors';

const builtIn = { id: 'github', name: 'GitHub' };
const unavailable = () => new AppError('Credential storage is unavailable. Check the backend credential configuration.', 503);
const missing = () => new NotFoundError('Credential not found.');
const duplicate = () => new AppError('A credential with this name already exists.', 409);

function hasGitHubCredential(): boolean {
  return Boolean(process.env.ADMIN_GITHUB_TOKEN?.trim() || process.env.ADMIN_GITHUB_TOKEN_FILE?.trim());
}

async function configuredSecret(name: 'ADMIN_CREDENTIAL_ENCRYPTION_KEY' | 'ADMIN_GITHUB_TOKEN') {
  const direct = process.env[name]?.trim();
  if (direct) return direct;
  const file = process.env[name + '_FILE']?.trim();
  if (file) {
    try {
      const value = (await readFile(file, 'utf8')).trim();
      if (value) return value;
    } catch { /* Return the public configuration error below. */ }
  }
  throw unavailable();
}

async function encryptionKey() {
  const text = await configuredSecret('ADMIN_CREDENTIAL_ENCRYPTION_KEY');
  const key = Buffer.from(text, 'base64');
  if (key.length !== 32 || key.toString('base64') !== text) throw unavailable();
  return key;
}

function binding(owner: string, id: Types.ObjectId, name: string) {
  // Binding the ciphertext to its record prevents swapping stored values between credentials.
  return Buffer.from(JSON.stringify([owner, id.toHexString(), name]), 'utf8');
}

export async function listCredentials(owner: string) {
  const rows = await AdminCredential.find({ owner }).select('_id name').sort({ name: 1 }).lean();
  const credentials = rows.map(row => ({ id: row._id.toHexString(), name: row.name }));
  if (hasGitHubCredential()) credentials.unshift(builtIn);
  return credentials;
}

export async function addCredential(owner: string, rawName: unknown, value: unknown) {
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/u.test(name)) {
    throw new BadRequestError('Enter a credential name of up to 80 characters.');
  }
  if (typeof value !== 'string' || !value.trim() || Buffer.byteLength(value, 'utf8') > 16384) {
    throw new BadRequestError('Enter a credential value of up to 16 KiB.');
  }
  if (hasGitHubCredential() && name.toLowerCase() === builtIn.name.toLowerCase()) throw duplicate();

  const id = new Types.ObjectId();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', await encryptionKey(), iv);
  cipher.setAAD(binding(owner, id, name));
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const sealedValue = Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
  await AdminCredential.init();
  try {
    await AdminCredential.create({ _id: id, owner, name, sealedValue });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 11000) throw duplicate();
    throw error;
  }
  return { id: id.toHexString(), name };
}

export async function copyCredential(owner: string, id: string) {
  if (id === builtIn.id) {
    if (!hasGitHubCredential()) throw missing();
    return configuredSecret('ADMIN_GITHUB_TOKEN');
  }
  if (!/^[a-f\d]{24}$/i.test(id)) throw missing();
  const row = await AdminCredential.findOne({ _id: id, owner }).select('+sealedValue').lean();
  if (!row) throw missing();

  const key = await encryptionKey();
  try {
    const packed = Buffer.from(row.sealedValue, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key, packed.subarray(0, 12));
    decipher.setAAD(binding(owner, row._id, row.name));
    decipher.setAuthTag(packed.subarray(12, 28));
    return Buffer.concat([decipher.update(packed.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    throw unavailable();
  }
}
