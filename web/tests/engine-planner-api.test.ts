import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const access = vi.hoisted(() => ({ currentStaff: vi.fn(), publicDemoEnabled: vi.fn() }));
vi.mock("@/lib/staff", () => access);
import { GET } from "@/app/api/engine/route";

beforeEach(() => {
  vi.resetAllMocks();
  access.currentStaff.mockResolvedValue(null);
  access.publicDemoEnabled.mockReturnValue(true);
});

describe("read-only engine API", () => {
  it("serves fictional public planning with explicit no-store caching", async () => {
    const response = await GET(new NextRequest("http://localhost:3000/api/engine?shipment=SHP1006"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ shipment: { id: "SHP1006", driver: "Manoj Sharma" }, error: null });
  });

  it("requires authentication when the public preview is disabled", async () => {
    access.publicDemoEnabled.mockReturnValue(false);
    const response = await GET(new NextRequest("http://localhost:3000/api/engine"));
    expect(response.status).toBe(401);
    expect((await response.json()).error).toMatch(/Sign in/);
  });

  it("keeps staff facility scope even when the public preview is enabled", async () => {
    access.currentStaff.mockResolvedValue({ facilities: ["FAC-GGN-01"] });
    const response = await GET(
      new NextRequest("http://localhost:3000/api/engine?shipment=SHP1006&facility=FAC-JAI-01"),
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.shipments.map((shipment: { id: string }) => shipment.id)).toEqual(["SHP1021"]);
    expect(body.timeline).toBeNull();
    expect(body.options).toEqual([]);
  });

  it("returns recoverable validation data and rejects repeated timing inputs", async () => {
    const invalid = await GET(
      new NextRequest("http://localhost:3000/api/engine?shipment=SHP1006&eta=25%3A00&latestFinish=17%3A20"),
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ etaInput: "25:00", latestFinishInput: "17:20", options: [] });
    const repeated = await GET(new NextRequest("http://localhost:3000/api/engine?eta=11%3A00&eta=12%3A00"));
    expect(repeated.status).toBe(400);
    expect((await repeated.json()).error).toMatch(/Provide one/);
  });

  it("does not expose authentication or database details on failure", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    access.currentStaff.mockRejectedValue(new Error("postgres://private-user:private-password@private-host"));
    try {
      const response = await GET(new NextRequest("http://localhost:3000/api/engine"));
      expect(response.status).toBe(503);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(JSON.stringify(await response.json())).not.toMatch(/private-user|private-password|private-host/);
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/private-user|private-password|private-host/);
    } finally {
      log.mockRestore();
    }
  });
});
