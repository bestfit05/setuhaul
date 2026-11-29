import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSession: vi.fn(), one: vi.fn(), q: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: mocks.getSession } } }));
vi.mock("@/lib/db", () => ({ one: mocks.one, q: mocks.q }));

import { currentStaff, requireStaff, requireWorkspaceAccess } from "@/lib/staff";
import { GET as exportData } from "@/app/api/export/route";
import LoginPage from "@/app/login/page";

describe("public demo access boundaries", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("PUBLIC_DEMO_MODE", "true");
    mocks.getSession.mockResolvedValue(null);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("opens public page reads without granting a staff identity or querying private data", async () => {
    expect(await requireWorkspaceAccess()).toEqual({
      name: "Demo visitor",
      role: "VIEWER",
      facilities: ["FAC-JAI-01", "FAC-GGN-01"],
      isDemo: true,
    });
    expect(await currentStaff()).toBeNull();
    expect(mocks.one).not.toHaveBeenCalled();
    expect(mocks.q).not.toHaveBeenCalled();
  });

  it("still requires authentication for actions and private pages when the preview is enabled", async () => {
    await expect(requireStaff()).rejects.toThrow("redirect:/staff/sign-in");
    await expect(requireStaff(["PLANNER", "ADMIN"])).rejects.toThrow("redirect:/staff/sign-in");
  });

  it("requires staff access to public page readers when the deployment flag is disabled", async () => {
    vi.stubEnv("PUBLIC_DEMO_MODE", "false");
    await expect(requireWorkspaceAccess()).rejects.toThrow("redirect:/staff/sign-in");
  });

  it("preserves a signed-in planner's assigned role and facility scope", async () => {
    mocks.getSession.mockResolvedValue({ user: { id: "planner-id", email: "planner@example.test" } });
    mocks.one.mockResolvedValue({ role: "PLANNER", display_name: "Planner", active: true });
    mocks.q.mockResolvedValue([{ facility_id: "FAC-JAI-01" }]);
    expect(await requireWorkspaceAccess()).toEqual({
      userId: "planner-id",
      email: "planner@example.test",
      name: "Planner",
      role: "PLANNER",
      facilities: ["FAC-JAI-01"],
      isDemo: false,
    });
    await expect(requireStaff(["ADMIN"])).rejects.toThrow("redirect:/dashboard?denied=1");
  });

  it("does not turn an inactive staff account into an authenticated actor", async () => {
    mocks.getSession.mockResolvedValue({ user: { id: "inactive-id" } });
    mocks.one.mockResolvedValue({ active: false });
    await expect(requireStaff()).rejects.toThrow("redirect:/staff/sign-in");
  });

  it("keeps the data export forbidden to anonymous visitors", async () => {
    const response = await exportData();
    expect(response.status).toBe(403);
    expect(mocks.q).not.toHaveBeenCalled();
  });

  it("replaces the old login entry with the dashboard", () => {
    expect(() => LoginPage()).toThrow("redirect:/dashboard");
  });
});
