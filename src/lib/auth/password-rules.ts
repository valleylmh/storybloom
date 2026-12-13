export const MIN_PASSWORD_LENGTH = 8;
export const OTP_CODE_LENGTH = 6;

export type PasswordStrengthLevel = "empty" | "weak" | "medium" | "strong";

export type PasswordEvaluation = {
  length: number;
  meetsMinLength: boolean;
  hasLetter: boolean;
  hasNumber: boolean;
  hasSymbol: boolean;
  hasLetterAndNumber: boolean;
  score: 0 | 1 | 2 | 3;
  level: PasswordStrengthLevel;
  canSubmit: boolean;
};

export function evaluatePassword(password: string): PasswordEvaluation {
  const length = password.length;
  const meetsMinLength = length >= MIN_PASSWORD_LENGTH;
  const hasLetter = /[A-Za-z]/.test(password);
  const hasNumber = /[0-9]/.test(password);
  const hasSymbol = /[^A-Za-z0-9\s]/.test(password);
  const hasLetterAndNumber = hasLetter && hasNumber;

  if (length === 0) {
    return {
      length,
      meetsMinLength,
      hasLetter,
      hasNumber,
      hasSymbol,
      hasLetterAndNumber,
      score: 0,
      level: "empty",
      canSubmit: false,
    };
  }

  const classes = Number(hasLetter) + Number(hasNumber) + Number(hasSymbol);
  let score: 0 | 1 | 2 | 3 = 1;
  if (!meetsMinLength) {
    score = 1;
  } else if ((length >= 10 && classes >= 3) || (length >= 12 && classes >= 2)) {
    score = 3;
  } else if (classes >= 2 || length >= 10) {
    score = 2;
  } else {
    score = 1;
  }

  const level: PasswordStrengthLevel =
    score === 3 ? "strong" : score === 2 ? "medium" : "weak";

  return {
    length,
    meetsMinLength,
    hasLetter,
    hasNumber,
    hasSymbol,
    hasLetterAndNumber,
    score,
    level,
    canSubmit: meetsMinLength,
  };
}

export function sanitizeOtpDigits(raw: string, maxLength = OTP_CODE_LENGTH): string {
  return raw.replace(/\D/g, "").slice(0, maxLength);
}

export function isValidEmailAddress(email: string): boolean {
  const trimmed = email.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}
