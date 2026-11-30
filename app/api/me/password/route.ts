import { NextResponse } from "next/server";
import { getPool, hasDatabaseConfig } from "@/lib/db";
import { hashPassword, meetsPasswordRule, PASSWORD_MAX_LENGTH, PASSWORD_RULE_MESSAGE, verifyPassword } from "@/lib/password";
import { isRateLimited, recordRateEvents, tooManyRequests } from "@/lib/rate-limit";
import { getSessionUser, SESSION_COOKIE } from "@/lib/session";
import { createSessionToken, verifySessionToken } from "@/lib/session-token";

export const runtime = "nodejs";

function bad(message: string, status = 400) {
  return NextResponse.json({ ok: false, message }, { status });
}

function readCookie(request: Request, name: string) {
  const entry = request.headers.get("cookie")?.split(/;\s*/).find((item) => item.startsWith(`${name}=`));
  return entry ? decodeURIComponent(entry.slice(name.length + 1)) : undefined;
}

/** 로그인한 회원의 비밀번호를 바꾼다. 바꾸면 다른 기기의 기존 세션은 모두 끊긴다. */
export async function POST(request: Request) {
  const payload = ((await request.json().catch(() => null)) ?? {}) as { currentPassword?: unknown; nextPassword?: unknown };
  const { currentPassword, nextPassword } = payload;

  if (typeof currentPassword !== "string" || typeof nextPassword !== "string" || !currentPassword || currentPassword.length > PASSWORD_MAX_LENGTH) {
    return bad("현재 비밀번호와 새 비밀번호를 입력해 주세요.");
  }
  if (!meetsPasswordRule(nextPassword)) return bad(PASSWORD_RULE_MESSAGE);

  // DB가 없는 샘플 모드에는 바꿀 계정이 없다. 화면 확인용 응답만 돌려준다.
  if (!hasDatabaseConfig()) {
    return NextResponse.json({ ok: true, message: "샘플 모드에서는 비밀번호가 실제로 바뀌지 않습니다." });
  }

  const session = await getSessionUser(request);
  if (!session) return bad("로그인이 필요합니다.", 401);

  // 현재 비밀번호를 15분에 5번 틀리면 막는다(로그인된 기기를 잠깐 쓴 사람이 대입하는 것을 막는다).
  const rules = [{ bucket: "password-change-fail", key: String(session.id), limit: 5, windowSeconds: 15 * 60 }];
  if (await isRateLimited(rules)) return tooManyRequests("시도가 너무 많습니다. 15분 뒤에 다시 시도해 주세요.");

  const pool = getPool();
  const [rows] = await pool.query<{ password_hash: string }[]>("select password_hash from users where id = ? limit 1", [session.id]);
  if (!rows[0] || !verifyPassword(currentPassword, rows[0].password_hash)) {
    await recordRateEvents(rules);
    return bad("현재 비밀번호가 맞지 않습니다.", 403);
  }
  if (currentPassword === nextPassword) return bad("새 비밀번호는 현재 비밀번호와 달라야 합니다.");

  // 변경 시각을 초 단위로 남기고, 그 시각 이후에 발급한 세션만 인정한다.
  const changedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
  await pool.execute("update users set password_hash = ?, password_changed_at = ? where id = ?", [hashPassword(nextPassword), changedAt, session.id]);

  // 이 기기는 로그인 상태를 유지하도록 남은 기간만큼 세션을 새로 발급한다.
  const current = verifySessionToken(readCookie(request, SESSION_COOKIE));
  const remaining = Math.max((current?.exp ?? 0) - Math.floor(Date.now() / 1000), 60);
  const response = NextResponse.json({ ok: true, message: "비밀번호가 변경되었습니다. 다른 기기에서는 다시 로그인해야 합니다." });
  response.cookies.set(SESSION_COOKIE, createSessionToken(session.email, remaining, session.role), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    sameSite: "lax",
    maxAge: remaining,
  });
  return response;
}
