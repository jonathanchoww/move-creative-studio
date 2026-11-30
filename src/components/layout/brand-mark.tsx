import Link from "next/link";

/** Text wordmark. Replace with the approved MOVE logo file once supplied. */
export function BrandMark() {
  return (
    <Link
      href="/dashboard"
      className="flex flex-col gap-0.5 rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
    >
      <span className="text-[15px] font-semibold tracking-[0.28em] text-sidebar-strong">MOVE</span>
      <span className="text-xs text-sidebar-muted">Creative Studio</span>
    </Link>
  );
}
