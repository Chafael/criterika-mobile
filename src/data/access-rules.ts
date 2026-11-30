/**
 * Sign-up rules from Figma 1:76 (password requirements 47:1110, age note 16:11)
 * and the privacy notice 17c (51:1164, "Solo para mayores de edad").
 */

export type PasswordRequirement = {
  id: 'length' | 'uppercase' | 'number' | 'special';
  label: string;
  isMet: (password: string) => boolean;
};

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
export const ADULT_AGE = 18;

/** Length counts Unicode code points, as the server does; nothing is trimmed or normalized. */
function passwordLength(password: string): number {
  return Array.from(password).length;
}

/**
 * The only password policy for creating or changing a password (registration
 * and recovery use it unchanged). Login does not apply it: earlier passwords
 * stay valid. Mirrors the server policy: 12 to 128 code points, an uppercase
 * letter (Lu), a number (N) and a special character (not a letter, number or
 * space; spaces are allowed but do not count).
 */
export const passwordRequirements: readonly PasswordRequirement[] = [
  {
    id: 'length',
    label: 'Entre 12 y 128 caracteres',
    isMet: (password) => {
      const length = passwordLength(password);
      return length >= PASSWORD_MIN_LENGTH && length <= PASSWORD_MAX_LENGTH;
    },
  },
  {
    id: 'uppercase',
    label: 'Al menos una letra mayúscula',
    isMet: (password) => /\p{Lu}/u.test(password),
  },
  {
    id: 'number',
    label: 'Al menos un número',
    isMet: (password) => /\p{N}/u.test(password),
  },
  {
    id: 'special',
    label: 'Al menos un carácter especial (!@#$…)',
    isMet: (password) => /[^\p{L}\p{N}\s]/u.test(password),
  },
];

export function countMetRequirements(password: string): number {
  return passwordRequirements.filter((requirement) => requirement.isMet(password)).length;
}

/** The four requirements, and no NUL character (the server rejects it). */
export function isStrongPassword(password: string): boolean {
  return countMetRequirements(password) === passwordRequirements.length && !password.includes('\0');
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

/** Keeps only digits and inserts the slashes of "dd/mm/aaaa" while typing. */
export function formatBirthDateInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 8);
  const parts = [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 8)].filter(Boolean);
  return parts.join('/');
}

/** Parses "dd/mm/aaaa" into a local date. Returns null if the date does not exist. */
export function parseBirthDate(value: string): Date | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!match) {
    return null;
  }
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(year, month - 1, day);
  const exists =
    date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
  return exists ? date : null;
}

export function ageOn(birthDate: Date, today: Date): number {
  let age = today.getFullYear() - birthDate.getFullYear();
  const birthdayPending =
    today.getMonth() < birthDate.getMonth() ||
    (today.getMonth() === birthDate.getMonth() && today.getDate() < birthDate.getDate());
  if (birthdayPending) {
    age -= 1;
  }
  return age;
}

export function isAdult(birthDate: Date, today: Date = new Date()): boolean {
  return birthDate.getTime() <= today.getTime() && ageOn(birthDate, today) >= ADULT_AGE;
}
