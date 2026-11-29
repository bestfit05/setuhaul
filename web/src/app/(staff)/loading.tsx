/** Stable placeholders preserve the workspace while a server page is loading. */
export default function LoadingWorkspace() {
  return (
    <div role="status" aria-label="Loading workspace" className="space-y-7">
      <div>
        <div className="app-skeleton h-9 w-56" />
        <div className="app-skeleton mt-3 h-4 max-w-lg" />
      </div>
      <div className="grid gap-5 md:grid-cols-3">
        {[0, 1, 2].map((item) => (
          <div key={item} className="app-card h-36 p-6">
            <div className="app-skeleton h-4 w-28" />
            <div className="app-skeleton mt-5 h-9 w-20" />
          </div>
        ))}
      </div>
      <div className="app-card space-y-5 p-6">
        <div className="app-skeleton h-5 w-44" />
        {[0, 1, 2, 3].map((item) => (
          <div key={item} className="app-skeleton h-12 w-full" />
        ))}
      </div>
      <span className="sr-only">Loading workspace. Please wait.</span>
    </div>
  );
}
