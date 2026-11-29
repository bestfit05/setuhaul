import { auth } from "./auth";
import { one, q, withTx } from "./db";
import type { Role } from "./staff";

/** Create (or update) a staff login with role and facility scope. Used by the admin UI and bootstrap script. */
export async function upsertStaffUser(input: {
  email: string;
  name: string;
  password?: string;
  role: Role;
  facilities: string[];
}) {
  const ctx = await auth.$context;
  let user = await one<{ id: string }>(`SELECT id FROM "user" WHERE lower(email) = lower($1)`, [input.email]);
  if (!user) {
    if (!input.password || input.password.length < 10)
      throw new Error("A password of at least 10 characters is required for a new user");
    const created = await ctx.internalAdapter.createUser(
      { email: input.email.toLowerCase(), name: input.name, emailVerified: true },
      { method: "admin" },
    );
    await ctx.internalAdapter.linkAccount({
      userId: created.id,
      providerId: "credential",
      accountId: created.id,
      password: await ctx.password.hash(input.password),
    });
    user = { id: created.id };
  } else if (input.password) {
    const hash = await ctx.password.hash(input.password);
    await q(`UPDATE account SET password = $2 WHERE "userId" = $1 AND "providerId" = 'credential'`, [user.id, hash]);
  }
  await withTx(async (tx) => {
    await q(
      `INSERT INTO staff_roles(user_id, role, display_name) VALUES ($1,$2,$3)
             ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role, display_name = EXCLUDED.display_name, active = TRUE`,
      [user!.id, input.role, input.name],
      tx,
    );
    await q(`DELETE FROM staff_facility_scopes WHERE user_id = $1`, [user!.id], tx);
    for (const f of input.facilities)
      await q(`INSERT INTO staff_facility_scopes(user_id, facility_id) VALUES ($1,$2)`, [user!.id, f], tx);
  });
  return user.id;
}
