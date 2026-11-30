import { NextResponse } from "next/server";
import type { RowDataPacket } from "@/lib/db";
import { getPool, hasDatabaseConfig } from "@/lib/db";
import { burnPasswordCheck, LOGIN_LIMIT_MESSAGE, loginFailureRules, readCredentials } from "@/lib/login-guard";
import { verifyPassword } from "@/lib/password";
import { isRateLimited, recordRateEvents, tooManyRequests } from "@/lib/rate-limit";
import { SESSION_COOKIE } from "@/lib/session";
import { createSessionToken, isSessionSigningReady } from "@/lib/session-token";
import type { AuthLoginPayload } from "@/types/api";

export const runtime = "nodejs";

type UserRow = RowDataPacket & {
  id: number;
  email: string;
  name: string;
  password_hash: string;
  member_type: "personal" | "company";
  role: "user" | "admin";
};

export async function POST(request: Request) {
  const payload = (await request.json().catch(() => ({}))) as Partial<AuthLoginPayload>;

  const credentials = readCredentials(payload);
  if (!credentials) {
    return NextResponse.json({ ok: false, message: "이메일과 비밀번호를 입력해 주세요." }, { status: 400 });
  }

  if (!isSessionSigningReady()) {
    console.error("SESSION_SECRET is missing or shorter than 32 characters. Login is disabled.");
    return NextResponse.json({ ok: false, message: "로그인을 일시적으로 사용할 수 없습니다. 잠시 후 다시 시도해 주세요." }, { status: 503 });
  }

  let userId = "user-preview";
  let userName = "이더라운드 회원";
  let userRole: "user" | "admin" = "user";

  let sessionEmail = credentials.email;

  if (hasDatabaseConfig()) {
    const rules = loginFailureRules(request, credentials.email);
    if (await isRateLimited(rules)) return tooManyRequests(LOGIN_LIMIT_MESSAGE);

    const pool = getPool();
    const [rows] = await pool.query<UserRow[]>(
      "select id, email, name, password_hash, member_type, role from users where lower(email) = ? limit 1",
      [credentials.email],
    );
    const user = rows[0];

    if (!user) burnPasswordCheck(credentials.password);
    if (!user || !verifyPassword(credentials.password, user.password_hash)) {
      await recordRateEvents(rules);
      return NextResponse.json({ ok: false, message: "이메일 또는 비밀번호를 확인해 주세요." }, { status: 401 });
    }

    userId = String(user.id);
    userName = user.name;
    userRole = user.role;
    sessionEmail = user.email;
  }

  const response = NextResponse.json({
    ok: true,
    message: "로그인되었습니다.",
    user: {
      id: userId,
      name: userName,
      email: sessionEmail,
      role: userRole,
    },
  });
  const maxAge = payload.keepSignedIn ? 60 * 60 * 24 * 14 : 60 * 60 * 6;
  response.cookies.set(SESSION_COOKIE, createSessionToken(sessionEmail, maxAge, userRole), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    sameSite: "lax",
    maxAge,
  });

  return response;
}
