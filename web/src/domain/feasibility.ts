/**
 * Compatibility facade for existing booking, agent and schedule callers.
 * New integrations should use the typed @/engine boundary. See engine/README.md for responsibility and
 * extension rules. No AI decisions or booking writes live in the feasibility engine.
 */
export * from "@/engine";
