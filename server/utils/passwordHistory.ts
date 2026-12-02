import bcrypt from 'bcryptjs';

export async function isPasswordReused(
  password: string,
  currentPasswordHash: string | undefined,
  passwordHistory: readonly string[] = []
): Promise<boolean> {
  const hashes = [...new Set([currentPasswordHash, ...passwordHistory].filter(
    (hash): hash is string => Boolean(hash)
  ))];
  for (const hash of hashes) {
    if (await bcrypt.compare(password, hash)) return true;
  }
  return false;
}
