import { redirect } from "next/navigation";

/** The public entry point no longer presents a sign-in screen. */
export default function LoginPage() {
  redirect("/dashboard");
}
