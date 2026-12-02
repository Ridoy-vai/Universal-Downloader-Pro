import bcrypt from 'bcryptjs';
import { getPasswordPolicyErrors } from '../../shared/passwordPolicy';
import { isPasswordReused } from './passwordHistory';

export type NewPasswordHashResult =
  | { ok: true; passwordHash: string }
  | { ok: false; error: string };

export async function createNewPasswordHash(
  password: string,
  currentPasswordHash?: string,
  passwordHistory: readonly string[] = []
): Promise<NewPasswordHashResult> {
  const policyError = getPasswordPolicyErrors(password)[0];
  if (policyError) return { ok: false, error: policyError };

  if (await isPasswordReused(password, currentPasswordHash, passwordHistory)) {
    return { ok: false, error: 'You cannot reuse a previously used password.' };
  }

  return {
    ok: true,
    passwordHash: await bcrypt.hash(password, 12),
  };
}
