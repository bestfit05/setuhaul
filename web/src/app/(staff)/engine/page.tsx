import type { Metadata } from "next";
import { requireWorkspaceAccess } from "@/lib/staff";
import { buildEnginePlannerView } from "@/features/engine-inspector/view";
import type { EngineInspectorQuery } from "@/features/engine-inspector/model";
import { EnginePlanner } from "@/features/engine-inspector/components/engine-planner";

export const metadata: Metadata = { title: "Slot planner | SetuHaul" };
export const dynamic = "force-dynamic";

export default async function EnginePage({ searchParams }: { searchParams: Promise<EngineInspectorQuery> }) {
  const access = await requireWorkspaceAccess();
  const query = await searchParams;
  const view = buildEnginePlannerView(query, access.facilities);
  return <EnginePlanner key={JSON.stringify(query)} initialView={view} />;
}
