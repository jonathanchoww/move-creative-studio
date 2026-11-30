import type { IconName } from "@/components/icons/nav-icons";

/**
 * Primary navigation for the application shell.
 *
 * This is the single source of truth for section names, routes and
 * descriptions. The sidebar, page headers and placeholder pages all read
 * from it, so a section is renamed or reordered here and nowhere else.
 */

export type NavSectionId =
  | "dashboard"
  | "campaigns"
  | "creative-studio"
  | "asset-library"
  | "coaches"
  | "brand-intelligence"
  | "approvals"
  | "settings";

export type NavItem = {
  id: NavSectionId;
  label: string;
  href: `/${string}`;
  icon: IconName;
  /** One-line summary shown in the page header. */
  description: string;
  /** What the section will do once built. Shown on placeholder pages only. */
  plannedCapabilities: string[];
};

export type NavGroup = {
  label: string;
  items: NavItem[];
};

export const navGroups: NavGroup[] = [
  {
    label: "Overview",
    items: [
      {
        id: "dashboard",
        label: "Dashboard",
        href: "/dashboard",
        icon: "dashboard",
        description: "A summary of campaigns, creative work and approvals in progress.",
        plannedCapabilities: [
          "Active campaigns and their current stage",
          "Creatives awaiting review or approval",
          "Advertising performance highlights",
        ],
      },
    ],
  },
  {
    label: "Create",
    items: [
      {
        id: "campaigns",
        label: "Campaigns",
        href: "/campaigns",
        icon: "campaigns",
        description: "Plan campaigns from brief through to approved creative.",
        plannedCapabilities: [
          "Campaign briefs and objectives",
          "AI-assisted creative concept generation",
          "Links to the creatives and approvals for each campaign",
        ],
      },
      {
        id: "creative-studio",
        label: "Creative Studio",
        href: "/creative-studio",
        icon: "creative",
        description: "Produce and revise creative and copy for MOVE campaigns.",
        plannedCapabilities: [
          "Copywriting and creative generation",
          "Canva-based production",
          "Revision history for every creative",
        ],
      },
      {
        id: "asset-library",
        label: "Asset Library",
        href: "/asset-library",
        icon: "assets",
        description: "One library for MOVE's approved creative assets.",
        plannedCapabilities: [
          "Approved imagery, video and brand files",
          "Search and tagging",
          "Usage restrictions on each asset",
        ],
      },
    ],
  },
  {
    label: "Manage",
    items: [
      {
        id: "coaches",
        label: "Coaches",
        href: "/coaches",
        icon: "coaches",
        description: "The record of MOVE coaches and their approved photography.",
        plannedCapabilities: [
          "Coach records with active or inactive status",
          "Approved photography for each coach",
          "Eligibility checks before a coach appears in any creative",
        ],
      },
      {
        id: "brand-intelligence",
        label: "Brand Intelligence",
        href: "/brand-intelligence",
        icon: "brand",
        description: "MOVE's brand guidelines, tone of voice and knowledge base.",
        plannedCapabilities: [
          "Brand guidelines and tone of voice",
          "Knowledge retrieval for AI-generated work",
        ],
      },
      {
        id: "approvals",
        label: "Approvals",
        href: "/approvals",
        icon: "approvals",
        description: "Review, revise and approve creative before it goes live.",
        plannedCapabilities: [
          "Review queues and decisions",
          "A full history of every approval",
          "Required human sign-off before any live advertising change",
        ],
      },
    ],
  },
  {
    label: "System",
    items: [
      {
        id: "settings",
        label: "Settings",
        href: "/settings",
        icon: "settings",
        description: "Workspace, team and integration settings.",
        plannedCapabilities: [
          "Team members and roles",
          "Integration connections (Canva, Meta)",
        ],
      },
    ],
  },
];

export const navItems: NavItem[] = navGroups.flatMap((group) => group.items);

export function getNavItem(id: NavSectionId): NavItem {
  const item = navItems.find((candidate) => candidate.id === id);
  if (!item) {
    throw new Error(`Unknown navigation section: ${id}`);
  }
  return item;
}

/** True when `pathname` is the item's route or a route nested under it. */
export function isNavItemActive(item: NavItem, pathname: string): boolean {
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}
