/**
 * Staff authentication (better-auth, email + password). Self sign-up is disabled: accounts are created by an
 * administrator or the bootstrap script. Roles and facility scopes live in staff_roles / staff_facility_scopes.
 */
import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import { getPool } from "./db";

export const auth = betterAuth({
  database: getPool(),
  emailAndPassword: {
    enabled: true,
    // Staff accounts are created by an administrator (or the bootstrap script), not by public sign-up.
    disableSignUp: process.env.ALLOW_PUBLIC_SIGNUP !== "true",
    minPasswordLength: 10,
  },
  session: { expiresIn: 60 * 60 * 12, updateAge: 60 * 60 },
  plugins: [nextCookies()],
});
