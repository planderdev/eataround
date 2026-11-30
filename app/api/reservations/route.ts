import { revalidateSite } from "@/lib/admin/revalidate";
import { NextResponse } from "next/server";
import type { RowDataPacket } from "@/lib/db";
import { getPool, hasDatabaseConfig } from "@/lib/db";
import { isRateLimited, recordRateEvents, tooManyRequests } from "@/lib/rate-limit";
import { getSessionUser } from "@/lib/session";

type ScheduleReservationRow = RowDataPacket & {
  id: number;
  product_id: number;
  capacity: number;
  booked: number;
  max_teams: number;
  reserved_teams: number;
  reservation_type: "instant" | "approval" | "inquiry";
  approval_required: number;
  status: "open" | "closed";
};

const MAX_PEOPLE = 500;
const MAX_AMOUNT = 100_000_000;

function bad(message: string, status = 400) {
  return NextResponse.json({ ok: false, message }, { status });
}

export async function POST(request: Request) {
  const payload = ((await request.json().catch(() => null)) ?? {}) as {
    productSlug?: unknown;
    date?: unknown;
    timeLabel?: unknown;
    people?: unknown;
    totalAmount?: unknown;
    reservationType?: unknown;
    approvalRequired?: unknown;
  };

  // 지난 날짜 회차로는 예약을 받지 않는다(서울 기준 오늘부터). "상시 협의" 같은 문의 일정은 그대로 둔다.
  const todayInSeoul = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
  if (payload.date && /^\d{4}-\d{2}-\d{2}$/.test(payload.date) && payload.date < todayInSeoul) {
    return NextResponse.json({ ok: false, message: "지난 날짜의 회차는 예약할 수 없습니다. 다른 일정을 선택해 주세요." }, { status: 409 });
  }

  if (hasDatabaseConfig()) {
    // 예약은 좌석을 잡으므로 로그인한 회원만 넣을 수 있다. 누가 넣었는지 남겨야 운영자가 연락할 수 있다.
    const session = await getSessionUser(request);
    if (!session) return bad("로그인 후 예약할 수 있습니다.", 401);

    const productSlug = typeof payload.productSlug === "string" ? payload.productSlug.trim() : "";
    const date = typeof payload.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(payload.date) ? payload.date : null;
    const timeLabel = typeof payload.timeLabel === "string" && payload.timeLabel.length <= 80 ? payload.timeLabel : null;
    const people = typeof payload.people === "number" ? payload.people : Number.NaN;
    const totalAmount = typeof payload.totalAmount === "number" ? payload.totalAmount : 0;

    if (!productSlug || productSlug.length > 120) return bad("상품 정보가 올바르지 않습니다.");
    if (!Number.isInteger(people) || people < 1 || people > MAX_PEOPLE) return bad("인원을 다시 확인해 주세요.");
    if (!Number.isInteger(totalAmount) || totalAmount < 0 || totalAmount > MAX_AMOUNT) return bad("결제 예정 금액을 다시 확인해 주세요.");
    const requestedType = payload.reservationType === "instant" || payload.reservationType === "inquiry" ? payload.reservationType : "approval";

    // 한 회원이 한 시간에 예약 요청 20건까지. 좌석을 일부러 소진시키는 것을 막는다.
    const rules = [{ bucket: "reservation:user", key: String(session.id), limit: 20, windowSeconds: 60 * 60 }];
    if (await isRateLimited(rules)) return tooManyRequests("예약 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.");

    const pool = getPool();
    const [productRows] = await pool.query<{ id: number }[]>("select id from products where slug = ? and is_visible = 1 limit 1", [productSlug]);
    const product = productRows[0];
    if (!product) return bad("예약할 수 없는 상품입니다.", 404);

    await recordRateEvents(rules);
    const connection = await pool.getConnection();

    try {
      await connection.beginTransaction();

      const [scheduleRows] = await connection.query<ScheduleReservationRow[]>(
        `select ps.id, ps.product_id, ps.capacity, ps.booked, ps.max_teams, ps.reserved_teams,
                ps.reservation_type, ps.approval_required, ps.status
           from product_schedules ps
           join products p on p.id = ps.product_id
          where p.slug = ?
            and ps.schedule_date = ?
            and ps.schedule_label = ?
          order by (ps.status = 'open') desc, ps.id asc
          limit 1
          for update of ps`,
        [productSlug, date, timeLabel],
      );

      const schedule = scheduleRows[0];
      // 관리자가 마감한 회차는 일정 없는 문의 예약으로 흘려보내지 않고 거절한다.
      if (schedule && schedule.status === "closed") {
        await connection.rollback();
        return NextResponse.json({ ok: false, message: "마감된 회차입니다. 다른 일정을 선택해 주세요." }, { status: 409 });
      }
      if (schedule && schedule.capacity - schedule.booked < people) {
        await connection.rollback();
        return NextResponse.json({ ok: false, message: "선택한 회차의 남은 좌석이 부족합니다." }, { status: 409 });
      }

      if (schedule && schedule.max_teams - schedule.reserved_teams < 1) {
        await connection.rollback();
        return NextResponse.json({ ok: false, message: "선택한 회차의 팀 재고가 마감되었습니다." }, { status: 409 });
      }

      await connection.execute(
        `insert into reservations
          (user_id, product_id, product_slug, schedule_id, schedule_date, schedule_label, people, total_amount, reservation_type, approval_required, status)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'requested')`,
        [
          session.id,
          product.id,
          productSlug,
          schedule?.id ?? null,
          date,
          timeLabel,
          people,
          totalAmount,
          schedule?.reservation_type ?? requestedType,
          schedule ? schedule.approval_required : payload.approvalRequired === false ? 0 : 1,
        ],
      );

      if (schedule) {
        await connection.execute(
          `update product_schedules
              set booked = booked + ?,
                  reserved_teams = least(max_teams, reserved_teams + 1)
            where id = ?`,
          [people, schedule.id],
        );
      }

      await connection.commit();
    } catch (error) {
      await connection.rollback().catch(() => undefined);
      throw error;
    } finally {
      connection.release();
    }
  }

  // 예약이 들어오면 회차의 잔여 좌석이 바뀌므로 정적으로 만들어 둔 상세 화면을 다시 만들게 한다.
  if (hasDatabaseConfig()) revalidateSite();

  return NextResponse.json({
    ok: true,
    message: "예약 요청이 접수되었습니다.",
  });
}
