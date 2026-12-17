/** Same card shapes as the list that follows: no moving layout while local data loads. */
export function ListSkeleton({ count = 6 }: { count?: number }) {
  return <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Loading items" aria-busy="true">{Array.from({ length: count }, (_, i) => <div key={i} className="surface-card min-h-32"><div className="skeleton h-3 w-1/3"/><div className="skeleton mt-3 h-4 w-4/5"/><div className="skeleton mt-2 h-3 w-full"/><div className="skeleton mt-1 h-3 w-2/3"/></div>)}</div>;
}
