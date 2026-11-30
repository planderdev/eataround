import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const keyLength = 64;

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, keyLength).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, storedHash: string) {
  const [algorithm, salt, hash] = storedHash.split("$");
  if (algorithm !== "scrypt" || !salt || !hash) return false;

  const testHash = scryptSync(password, salt, keyLength);
  const stored = Buffer.from(hash, "hex");
  return stored.length === testHash.length && timingSafeEqual(stored, testHash);
}

export const PASSWORD_MAX_LENGTH = 200;
export const PASSWORD_RULE_MESSAGE = "비밀번호는 10자 이상이며 영문, 숫자, 특수문자 중 2종 이상을 포함해야 합니다.";

/** 가입과 비밀번호 변경이 함께 쓰는 규칙. 통과하면 true. */
export function meetsPasswordRule(password: string) {
  const kinds = [/[A-Za-z]/, /\d/, /[^A-Za-z0-9]/].filter((rule) => rule.test(password)).length;
  return password.length >= 10 && password.length <= PASSWORD_MAX_LENGTH && kinds >= 2;
}
