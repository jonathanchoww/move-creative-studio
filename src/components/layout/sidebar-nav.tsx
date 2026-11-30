"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

import { NavIcon } from "@/components/icons/nav-icons";
import { navGroups, navItems, isNavItemActive } from "@/config/navigation";

/**
 * Client component: only the active-link state needs the browser.
 * Everything else in the shell is a server component.
 */

export function SidebarNav() {
  const pathname = usePathname();

  return (
    <nav aria-label="Primary" className="flex flex-col gap-7">
      {navGroups.map((group) => (
        <div key={group.label}>
          <p className="px-3 pb-2 text-[11px] font-medium tracking-[0.14em] text-sidebar-muted uppercase">
            {group.label}
          </p>
          <ul className="flex flex-col gap-0.5">
            {group.items.map((item) => {
              const active = isNavItemActive(item, pathname);
              return (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={[
                      "group flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors duration-150",
                      "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                      active
                        ? "bg-sidebar-active text-sidebar-strong"
                        : "text-sidebar-text hover:bg-sidebar-hover hover:text-sidebar-strong",
                    ].join(" ")}
                  >
                    <NavIcon
                      name={item.icon}
                      className={[
                        "size-[18px] shrink-0 transition-colors duration-150",
                        active ? "text-accent" : "text-sidebar-muted group-hover:text-sidebar-text",
                      ].join(" ")}
                    />
                    <span>{item.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** Compact horizontal navigation used below the `lg` breakpoint. */
export function MobileNav() {
  const pathname = usePathname();
  const navRef = useRef<HTMLElement>(null);

  // Keep the active section visible in the horizontally scrolling list.
  useEffect(() => {
    navRef.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [pathname]);

  return (
    <nav ref={navRef} aria-label="Primary" className="-mx-4 overflow-x-auto px-4">
      <ul className="flex w-max gap-1 pb-3">
        {navItems.map((item) => {
          const active = isNavItemActive(item, pathname);
          return (
            <li key={item.id}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={[
                  "flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm whitespace-nowrap transition-colors duration-150",
                  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                  active
                    ? "bg-sidebar-active text-sidebar-strong"
                    : "text-sidebar-text hover:bg-sidebar-hover hover:text-sidebar-strong",
                ].join(" ")}
              >
                <NavIcon
                  name={item.icon}
                  className={["size-4", active ? "text-accent" : "text-sidebar-muted"].join(" ")}
                />
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
