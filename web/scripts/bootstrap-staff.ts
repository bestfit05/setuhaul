/**
 * Create the demo staff accounts with a password taken from SEED_DEMO_PASSWORD (never printed).
 *   npm run db:bootstrap
 */
import { upsertStaffUser } from "../src/lib/staff-admin";
import { getPool } from "../src/lib/db";

const ACCOUNTS = [
  {
    email: "admin@setuhaul.demo",
    name: "Asha (Admin)",
    role: "ADMIN" as const,
    facilities: ["FAC-JAI-01", "FAC-GGN-01"],
  },
  {
    email: "planner.jaipur@setuhaul.demo",
    name: "Priya (Planner, Jaipur)",
    role: "PLANNER" as const,
    facilities: ["FAC-JAI-01"],
  },
  {
    email: "planner.gurugram@setuhaul.demo",
    name: "Gaurav (Planner, Gurugram)",
    role: "PLANNER" as const,
    facilities: ["FAC-GGN-01"],
  },
  {
    email: "coordinator@setuhaul.demo",
    name: "Kabir (Coordinator)",
    role: "COORDINATOR" as const,
    facilities: ["FAC-JAI-01", "FAC-GGN-01"],
  },
];

async function main() {
  const password = process.env.SEED_DEMO_PASSWORD;
  if (!password || password.length < 10) throw new Error("Set SEED_DEMO_PASSWORD (10+ chars) in the environment first");
  if (process.env.SETUHAUL_ENV === "production" && process.env.ALLOW_DEMO_ACCOUNTS !== "true") {
    throw new Error("Demo accounts are refused in production unless ALLOW_DEMO_ACCOUNTS=true");
  }
  for (const a of ACCOUNTS) {
    await upsertStaffUser({ ...a, password });
    console.log(`ready: ${a.email} (${a.role}, ${a.facilities.join(", ")})`);
  }
  await getPool().end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
