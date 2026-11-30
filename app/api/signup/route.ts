import { NextResponse } from "next/server";
import { getPool, hasDatabaseConfig } from "@/lib/db";
import { hashPassword, meetsPasswordRule, PASSWORD_RULE_MESSAGE } from "@/lib/password";
import { clientIp, isRateLimited, recordRateEvents, tooManyRequests } from "@/lib/rate-limit";

export const runtime = "nodejs";

type SignupPayload = {
  memberType?: "personal" | "company";
  email?: string;
  password?: string;
  name?: string;
  phone?: string;
  organizationName?: string;
  businessNumber?: string;
  marketingConsent?: boolean;
};

function normalize(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// DB 컬럼 길이에 맞춘 상한. 넘는 값은 잘라 저장하지 않고 거절한다.
const LIMITS = { email: 190, name: 80, phone: 40, organizationName: 160, businessNumber: 40 };

function bad(message: string) {
  return NextResponse.json({ ok: false, message }, { status: 400 });
}

export async function POST(request: Request) {
  const payload = ((await request.json().catch(() => null)) ?? {}) as SignupPayload;
  const email = normalize(payload.email)?.toLowerCase() ?? null;
  // 비밀번호는 앞뒤 공백을 다듬지 않고 받은 그대로 쓴다. 문자열이 아니면 받지 않는다.
  const password = typeof payload.password === "string" ? payload.password : null;
  const name = normalize(payload.name);
  const memberType = payload.memberType === "company" ? "company" : "personal";
  const phone = normalize(payload.phone);
  const organizationName = normalize(payload.organizationName);
  const businessNumber = normalize(payload.businessNumber);

  if (!email || !password || !name) return bad("이름, 이메일, 비밀번호를 입력해 주세요.");
  if (email.length > LIMITS.email || !EMAIL_PATTERN.test(email)) return bad("이메일 형식을 확인해 주세요.");
  if (name.length > LIMITS.name) return bad(`이름은 ${LIMITS.name}자까지 입력할 수 있습니다.`);
  if (phone && phone.length > LIMITS.phone) return bad("연락처 형식을 확인해 주세요.");
  if (organizationName && organizationName.length > LIMITS.organizationName) return bad(`기관명은 ${LIMITS.organizationName}자까지 입력할 수 있습니다.`);
  if (businessNumber && businessNumber.length > LIMITS.businessNumber) return bad("사업자등록번호 형식을 확인해 주세요.");
  if (!meetsPasswordRule(password)) return bad(PASSWORD_RULE_MESSAGE);

  if (memberType === "company" && (!organizationName || !businessNumber)) {
    return NextResponse.json({ ok: false, message: "기업·기관 회원은 기관명과 사업자등록번호를 입력해 주세요." }, { status: 400 });
  }

  if (hasDatabaseConfig()) {
    // 한 IP에서 한 시간에 가입 10건까지. 가입 도배와 가입 여부 대량 조회를 막는다.
    const rules = [{ bucket: "signup:ip", key: clientIp(request), limit: 10, windowSeconds: 60 * 60 }];
    if (await isRateLimited(rules)) return tooManyRequests("가입 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.");
    await recordRateEvents(rules);

    const pool = getPool();
    // 이메일은 대소문자를 구분하지 않는다. 예전에 대문자로 가입한 계정과도 겹치지 않게 확인한다.
    const [existing] = await pool.query<{ id: number }[]>("select id from users where lower(email) = ? limit 1", [email]);
    if (existing.length) {
      return NextResponse.json({ ok: false, message: "이미 가입된 이메일입니다." }, { status: 409 });
    }
    try {
      await pool.execute(
        `insert into users
          (member_type, email, password_hash, name, phone, organization_name, business_number, company_approved)
         values (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          memberType,
          email,
          hashPassword(password),
          name,
          phone,
          memberType === "company" ? organizationName : null,
          memberType === "company" ? businessNumber : null,
          memberType === "company" ? 0 : 1,
        ],
      );
    } catch (error) {
      if ((error as { code?: string }).code === "ER_DUP_ENTRY") {
        return NextResponse.json({ ok: false, message: "이미 가입된 이메일입니다." }, { status: 409 });
      }
      throw error;
    }
  }

  return NextResponse.json({
    ok: true,
    message: hasDatabaseConfig()
      ? memberType === "company"
        ? "기업·기관 가입 신청이 접수되었습니다. 담당자가 확인 후 안내드립니다."
        : "회원가입이 완료되었습니다."
      : "가입 신청이 접수되었습니다.",
  });
}
