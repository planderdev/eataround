import { NextResponse } from "next/server";
import { getPool, hasDatabaseConfig } from "@/lib/db";
import { clientIp, isRateLimited, recordRateEvents, tooManyRequests } from "@/lib/rate-limit";
import { getSessionUser } from "@/lib/session";
import type { InquiryPayload } from "@/types/api";

export const runtime = "nodejs";

const ALLOWED_TYPES = ["product", "event", "package", "general"] as const;

/** 문자열이면 다듬어 돌려주고, 아니거나 비었으면 null. */
function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function bad(message: string) {
  return NextResponse.json({ ok: false, message }, { status: 400 });
}

export async function POST(request: Request) {
  const payload = ((await request.json().catch(() => null)) ?? {}) as Partial<Record<keyof InquiryPayload, unknown>>;
  const name = text(payload.name);
  const phone = text(payload.phone);
  const message = text(payload.message);
  const productSlug = text(payload.productSlug);
  const preferredDate = text(payload.preferredDate);
  const people = typeof payload.people === "number" && Number.isInteger(payload.people) && payload.people > 0 && payload.people <= 10000 ? payload.people : null;

  if (!name || !phone || !message) return bad("이름, 연락처, 문의 내용을 입력해 주세요.");
  // 누구나 보낼 수 있는 양식이라 길이를 제한한다. 제목 컬럼(190자)에 들어가는 값은 더 짧게 받는다.
  if (name.length > 80) return bad("이름은 80자까지 입력할 수 있습니다.");
  if (phone.length > 40) return bad("연락처 형식을 확인해 주세요.");
  if (message.length > 4000) return bad("문의 내용은 4,000자까지 입력할 수 있습니다.");
  if (productSlug && productSlug.length > 120) return bad("상품 정보가 올바르지 않습니다.");
  if (preferredDate && preferredDate.length > 40) return bad("희망 일정 형식을 확인해 주세요.");

  const inquiryType = ALLOWED_TYPES.includes(payload.inquiryType as (typeof ALLOWED_TYPES)[number])
    ? (payload.inquiryType as (typeof ALLOWED_TYPES)[number])
    : "general";
  const session = await getSessionUser(request);
  const title = productSlug ? `[${productSlug}] ${name}님의 문의` : `${name}님의 문의`;
  const body = [
    `연락처: ${phone}`,
    preferredDate ? `희망일정: ${preferredDate}` : null,
    people ? `인원: ${people}명` : null,
    productSlug ? `상품: ${productSlug}` : null,
    "",
    message,
  ]
    .filter((line) => line !== null)
    .join("\n");

  if (hasDatabaseConfig()) {
    // 한 IP에서 한 시간에 문의 10건까지.
    const rules = [{ bucket: "inquiry:ip", key: clientIp(request), limit: 10, windowSeconds: 60 * 60 }];
    if (await isRateLimited(rules)) return tooManyRequests("문의가 너무 많이 접수되었습니다. 잠시 후 다시 시도해 주세요.");
    await recordRateEvents(rules);

    const pool = getPool();
    try {
      await pool.execute(
        `insert into inquiries (user_id, inquiry_type, title, body, status)
         values (?, ?, ?, ?, 'open')`,
        [session?.id ?? null, inquiryType, title, body],
      );
    } catch (error) {
      if ((error as { code?: string }).code !== "ER_BAD_FIELD_ERROR") throw error;
    }
  }

  return NextResponse.json({
    ok: true,
    message: "문의가 접수되었습니다.",
  });
}
