import "server-only";
import { getPool, hasDatabaseConfig } from "@/lib/db";

// DB에 기록하는 간단한 요청 제한. 로그인 비밀번호 대입과 가입·문의·예약 도배를 막는 데 쓴다.
// 서버리스에서는 인스턴스마다 메모리가 따로라, 횟수를 DB(rate_limit_events)에 남긴다.
// DB가 없는 샘플 모드에서는 제한하지 않는다. 테이블 조회가 실패하면 요청을 막지 않고 로그만 남긴다.

export type RateRule = {
  /** 무엇을 세는지. 예: "login-fail:ip" */
  bucket: string;
  /** 누구를 세는지. 예: IP, 이메일 */
  key: string;
  /** 허용 횟수. 창 안에 이만큼 쌓였으면 막는다. */
  limit: number;
  windowSeconds: number;
};

const KEY_MAX = 200;
const RETENTION_SECONDS = 60 * 60 * 24;

function clip(key: string) {
  return key.slice(0, KEY_MAX);
}

/** 요청을 보낸 쪽의 IP. Vercel은 x-forwarded-for를 플랫폼 값으로 덮어써서 위조할 수 없다. */
export function clientIp(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip")?.trim() || "unknown";
}

/** 규칙 중 하나라도 한도에 닿았으면 true. */
export async function isRateLimited(rules: RateRule[]) {
  if (!hasDatabaseConfig()) return false;
  try {
    for (const rule of rules) {
      const [rows] = await getPool().query<{ n: number }[]>(
        `select count(*) as n from rate_limit_events
          where bucket = ? and key = ? and created_at > now() - (? * interval '1 second')`,
        [rule.bucket, clip(rule.key), rule.windowSeconds],
      );
      if (Number(rows[0]?.n ?? 0) >= rule.limit) return true;
    }
  } catch (error) {
    console.error("[rate-limit] 횟수를 확인하지 못했습니다.", error);
  }
  return false;
}

/** 규칙마다 한 건씩 기록한다. 오래된 기록은 가끔 지운다. */
export async function recordRateEvents(rules: Pick<RateRule, "bucket" | "key">[]) {
  if (!hasDatabaseConfig()) return;
  try {
    for (const rule of rules) {
      await getPool().execute("insert into rate_limit_events (bucket, key) values (?, ?)", [rule.bucket, clip(rule.key)]);
    }
    if (Math.random() < 0.02) {
      await getPool().execute("delete from rate_limit_events where created_at < now() - (? * interval '1 second')", [RETENTION_SECONDS]);
    }
  } catch (error) {
    console.error("[rate-limit] 횟수를 기록하지 못했습니다.", error);
  }
}

export function tooManyRequests(message = "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.") {
  return Response.json({ ok: false, message }, { status: 429, headers: { "Retry-After": "600" } });
}
