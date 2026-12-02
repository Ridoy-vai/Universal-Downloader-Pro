export const PASSWORD_MIN_LENGTH = 6;
export const BCRYPT_MAX_BYTES = 72;

export function getPasswordPolicyErrors(password: string): string[] {
  const errors: string[] = [];

  if (Array.from(password).length < PASSWORD_MIN_LENGTH) {
    errors.push('Password must contain at least 6 characters.');
  }
  if (!/[A-Z]/.test(password)) {
    errors.push('Include at least one uppercase letter (A-Z).');
  }
  if (!/[a-z]/.test(password)) {
    errors.push('Include at least one lowercase letter (a-z).');
  }
  if (!/[0-9]/.test(password)) {
    errors.push('Include at least one number (0-9).');
  }
  if (!/[\p{P}\p{S}]/u.test(password)) {
    errors.push('Include at least one special character.');
  }
  if (new TextEncoder().encode(password).length > BCRYPT_MAX_BYTES) {
    errors.push('Password must not exceed bcrypt’s 72-byte limit.');
  }

  return errors;
}

export function isPasswordPolicyValid(password: string): boolean {
  return getPasswordPolicyErrors(password).length === 0;
}
