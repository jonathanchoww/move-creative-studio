import type { Metadata } from "next";

import { SectionPlaceholder } from "@/components/ui/section-placeholder";

export const metadata: Metadata = { title: "Approvals" };

export default function Page() {
  return <SectionPlaceholder section="approvals" />;
}
