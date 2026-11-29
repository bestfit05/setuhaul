"use client";
import { useFormStatus } from "react-dom";

/** Submit button that disables itself and shows progress while its server action runs. */
export function Submit({
  children,
  pending,
  tone = "primary",
  size = "md",
  className = "",
}: {
  children: React.ReactNode;
  pending?: React.ReactNode;
  tone?: "primary" | "success" | "danger" | "ghost";
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const { pending: busy } = useFormStatus();
  const cls = {
    primary: "bg-indigo-600 text-white hover:bg-indigo-700 shadow-sm",
    success: "bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm",
    danger: "bg-rose-600 text-white hover:bg-rose-700 shadow-sm",
    ghost: "bg-white text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50",
  }[tone];
  const sz = { sm: "px-2.5 py-1 text-xs", md: "px-3.5 py-2 text-sm", lg: "px-5 py-2.5 text-sm" }[size];
  return (
    <button
      type="submit"
      disabled={busy}
      aria-busy={busy}
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition disabled:cursor-wait disabled:opacity-70 ${cls} ${sz} ${className}`}
    >
      {busy && (
        <span
          aria-hidden
          className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-r-transparent"
        />
      )}
      {busy ? (pending ?? "Working…") : children}
    </button>
  );
}
