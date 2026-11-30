import { NextResponse } from "next/server";
import { requireAdminInDbMode } from "@/lib/admin/guard";
import { getEvents, getExperiences, getJournals } from "@/lib/content";

export async function GET(request: Request) {
  const denied = await requireAdminInDbMode(request);
  if (denied) return denied;
  const [experiences, events, journals] = await Promise.all([getExperiences(), getEvents(), getJournals()]);

  return NextResponse.json({
    products: experiences.length,
    ongoingEvents: events.filter((event) => event.status === "ongoing").length,
    endedEvents: events.filter((event) => event.status === "ended").length,
    journals: journals.length,
  });
}
