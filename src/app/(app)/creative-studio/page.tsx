import type { Metadata } from "next";

import { SectionPlaceholder } from "@/components/ui/section-placeholder";

export const metadata: Metadata = { title: "Creative Studio" };

export default function Page() {
  return <SectionPlaceholder section="creative-studio" />;
}
