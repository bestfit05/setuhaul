import { requireWorkspaceAccess } from "@/lib/staff";
import { DemoWorkspace } from "@/features/demo/components/demo-workspace";

export const dynamic = "force-dynamic";

/** Public simulator access uses its own isolated session API, never staff mutations. */
export default async function Simulator({ searchParams }: PageProps<"/simulator">) {
  await requireWorkspaceAccess();
  const params = await searchParams;
  const initialScenario = typeof params.scenario === "string" ? params.scenario : undefined;
  return <DemoWorkspace initialScenario={initialScenario} />;
}
