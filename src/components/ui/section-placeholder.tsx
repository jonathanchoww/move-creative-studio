import { NavIcon } from "@/components/icons/nav-icons";
import { PageHeader } from "@/components/layout/page-header";
import { getNavItem, type NavSectionId } from "@/config/navigation";

/**
 * Temporary page body for sections that have not been built yet.
 * Each section replaces this with its real UI in its own milestone.
 */
export function SectionPlaceholder({ section }: { section: NavSectionId }) {
  const item = getNavItem(section);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title={item.label} description={item.description} />

      <section
        aria-labelledby={`${item.id}-planned`}
        className="rounded-2xl border border-line bg-surface p-7 sm:p-9"
      >
        <div className="flex items-start gap-4">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <NavIcon name={item.icon} className="size-5" />
          </span>
          <div className="flex flex-col gap-1">
            <h2 id={`${item.id}-planned`} className="text-base font-semibold text-ink">
              Not built yet
            </h2>
            <p className="text-sm text-ink-muted">
              This section comes in a later milestone. What it will cover:
            </p>
          </div>
        </div>

        <ul className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {item.plannedCapabilities.map((capability) => (
            <li
              key={capability}
              className="rounded-xl border border-line bg-canvas px-4 py-3.5 text-sm text-ink-soft"
            >
              {capability}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
