import "server-only";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { hasDatabaseConfig } from "@/lib/db";
import { withStrictDatabase } from "@/lib/db-strict";
import { getAdminSessionUser } from "@/lib/session";
import {
  getAdminMembers,
  getAdminQuoteRequests,
  getAdminReservations,
  getCategories,
  getCollections,
  getDiscountTiers,
  getEvents,
  getExperiences,
  getHeroSlides,
  getJournals,
  getPackageCtas,
  getPackageOptions,
  getPackagePrograms,
  getProductReviews,
} from "@/lib/content";
import {
  getAdminBanners,
  getAdminCategories,
  getAdminCollections,
  getAdminJournals,
  getAdminEvents,
  getAdminProducts,
  getAdminReviews,
  getAdminSchedules,
} from "@/lib/admin/content";

/**
 * 관리자 화면이 실제 데이터를 읽기 전에 부른다.
 * 빌드 시점 결과를 굳히지 않게 하고(요청마다 렌더링), proxy의 검사에만 기대지 않도록 DB의 role로 관리자를 다시 확인한다.
 */
export async function ensureAdminPage() {
  await connection();
  if (hasDatabaseConfig() && !(await getAdminSessionUser())) redirect("/admin/login");
}

export async function loadAdminData() {
  await ensureAdminPage();
  const [
    experiences,
    events,
    journals,
    reservations,
    quoteRequests,
    members,
    programs,
    packageOptions,
    discountTiers,
    heroSlides,
    packageCtas,
    collections,
    categories,
    adminProducts,
    adminSchedules,
    adminBanners,
    adminCollections,
    adminEvents,
    adminReviews,
    adminJournals,
    adminCategories,
  ] = await withStrictDatabase(() => Promise.all([
    getExperiences(),
    getEvents(),
    getJournals(),
    getAdminReservations(),
    getAdminQuoteRequests(),
    getAdminMembers(),
    getPackagePrograms(),
    getPackageOptions(),
    getDiscountTiers(),
    getHeroSlides(),
    getPackageCtas(),
    getCollections(),
    getCategories(),
    getAdminProducts(),
    getAdminSchedules(),
    getAdminBanners(),
    getAdminCollections(),
    getAdminEvents(),
    getAdminReviews(),
    getAdminJournals(),
    getAdminCategories(),
  ]));
  const productReviews = await withStrictDatabase(() =>
    Promise.all(experiences.slice(0, 4).map((experience) => getProductReviews(experience.slug))),
  );

  return {
    // 관리자 목록 전용(비노출·마감 포함, DB 행 id 포함)
    adminBanners,
    adminCategories,
    adminCollections,
    adminEvents,
    adminJournals,
    adminProducts,
    adminReviews,
    adminSchedules,
    categories,
    collections,
    discountTiers,
    events,
    experiences,
    flatReviews: productReviews.flat(),
    heroSlides,
    journals,
    members,
    packageCtas,
    packageOptions,
    programs,
    quoteRequests,
    reservations,
  };
}

export type AdminData = Awaited<ReturnType<typeof loadAdminData>>;
