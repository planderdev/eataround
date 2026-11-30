import { NextResponse } from "next/server";
import { requireAdminInDbMode } from "@/lib/admin/guard";
import { adminApiData, paginated } from "@/lib/admin/api-data";

export async function GET(request: Request) {
  const denied = await requireAdminInDbMode(request);
  if (denied) return denied;
  return NextResponse.json(paginated(request, adminApiData.reviews));
}
