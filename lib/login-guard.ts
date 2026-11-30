import "server-only";
import { hashPassword, verifyPassword } from "@/lib/password";
import { clientIp, type RateRule } from "@/lib/rate-limit";

// 로그인 요청의 입력 확인과 비밀번호 대입 방지 규칙. 회원 로그인과 관리자 로그인이 함께 쓴다.

const EMAIL_MAX = 190;
const PASSWORD_MAX = 200;
const WINDOW_SECONDS = 15 * 60;

/** 이메일은 소문자로 맞추고, 문자열이 아니거나 너무 긴 값은 받지 않는다. */
export function readCredentials(payload: { email?: unknown; password?: unknown }) {
  if (typeof payload.email !== "string" || typeof payload.password !== "string") return null;
  const email = payload.email.trim().toLowerCase();
  if (!email || email.length > EMAIL_MAX || !payload.password || payload.password.length > PASSWORD_MAX) return null;
  return { email, password: payload.password };
}

/**
 * 15분 동안의 로그인 실패 한도.
 * 같은 IP에서 같은 계정 5회, 같은 IP 전체 20회, 한 계정에 대해 전체 30회.
 */
export function loginFailureRules(request: Request, email: string): RateRule[] {
  const ip = clientIp(request);
  return [
    { bucket: "login-fail:pair", key: `${ip}|${email}`, limit: 5, windowSeconds: WINDOW_SECONDS },
    { bucket: "login-fail:ip", key: ip, limit: 20, windowSeconds: WINDOW_SECONDS },
    { bucket: "login-fail:email", key: email, limit: 30, windowSeconds: WINDOW_SECONDS },
  ];
}

let dummyHash: string | null = null;

/** 없는 계정일 때도 비밀번호 계산을 한 번 해서, 응답 시간으로 가입 여부를 알아낼 수 없게 한다. */
export function burnPasswordCheck(password: string) {
  dummyHash ??= hashPassword("eataround-dummy-password");
  verifyPassword(password, dummyHash);
}

export const LOGIN_LIMIT_MESSAGE = "로그인 시도가 너무 많습니다. 15분 뒤에 다시 시도해 주세요.";
