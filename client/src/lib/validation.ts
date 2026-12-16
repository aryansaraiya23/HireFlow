export type UserRole = 'candidate' | 'recruiter';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateEmail(email: string): string | null {
  const trimmed = email.trim();
  if (!trimmed) return 'Email address is required.';
  if (!EMAIL_REGEX.test(trimmed)) return 'Enter a valid email address.';
  return null;
}

export function validatePassword(
  password: string,
  options: { requireStrength?: boolean } = {},
): string | null {
  if (!password) return 'Password is required.';
  if (password.length < 8) return 'Password must be at least 8 characters.';
  if (options.requireStrength) {
    if (!/[A-Z]/.test(password)) return 'Include at least one uppercase letter.';
    if (!/[a-z]/.test(password)) return 'Include at least one lowercase letter.';
    if (!/[0-9]/.test(password)) return 'Include at least one number.';
  }
  return null;
}

export function validateConfirmPassword(password: string, confirm: string): string | null {
  if (!confirm) return 'Please confirm your password.';
  if (password !== confirm) return 'Passwords do not match.';
  return null;
}

export function validateRequired(value: string, fieldLabel: string): string | null {
  if (!value.trim()) return `${fieldLabel} is required.`;
  return null;
}

export function validateOptionalUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return 'URL must start with http:// or https://.';
    }
    return null;
  } catch {
    return 'Enter a valid URL (e.g. https://company.com).';
  }
}

export function validateOptionalPhone(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^[+]?[\d\s\-()]{7,20}$/.test(trimmed)) {
    return 'Enter a valid phone number (7–20 digits/characters).';
  }
  return null;
}

export function validateMinLength(value: string, min: number, fieldLabel: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return `${fieldLabel} is required.`;
  if (trimmed.length < min) return `${fieldLabel} must be at least ${min} characters.`;
  return null;
}
