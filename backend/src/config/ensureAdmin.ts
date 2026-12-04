import bcrypt from "bcryptjs";
import { User } from "../models";
import { env } from "./env";
const BCRYPT_ROUNDS = 12;

export function normalizeAdminEmail(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error(
      "ADMIN_EMAIL must be configured with a valid email address",
    );
  }
  const email = value.trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error(
      "ADMIN_EMAIL must be configured with a valid email address",
    );
  }
  return email;
}
export async function ensureAdminUser(): Promise<void> {
  const email = normalizeAdminEmail(env.ADMIN_EMAIL);

  try {
    const existing = await User.findOne({ email }).select("+password");

    if (existing) {
      if (existing.role !== "admin") {
        throw new Error(
          "ADMIN_EMAIL belongs to an existing non-admin account. Choose an administrator email or promote the account manually before restarting.",
        );
      }
      return;
    } else {
      if (!env.ADMIN_BOOTSTRAP_PASSWORD) {
        throw new Error(
          "Configured administrator does not exist. Set ADMIN_BOOTSTRAP_PASSWORD for one startup, then remove it.",
        );
      }
      const hashedPassword = await bcrypt.hash(
        env.ADMIN_BOOTSTRAP_PASSWORD,
        BCRYPT_ROUNDS,
      );
      await User.create({
        name: "Admin",
        email,
        password: hashedPassword,
        role: "admin",
      });
    }
  } catch (err: unknown) {
    const isDuplicateKey =
      err !== null &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code: number }).code === 11000;
    if (isDuplicateKey) {
      const concurrent = await User.findOne({ email }).select("+password");
      if (concurrent?.role === "admin") return;
      throw new Error(
        "ADMIN_EMAIL belongs to an existing non-admin account. Choose an administrator email or promote the account manually before restarting.",
      );
    }
    throw err;
  }
}
