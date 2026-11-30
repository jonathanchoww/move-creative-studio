import type { Metadata } from "next";

import { SectionPlaceholder } from "@/components/ui/section-placeholder";

export const metadata: Metadata = { title: "Coaches" };

export default function Page() {
  return <SectionPlaceholder section="coaches" />;
}
