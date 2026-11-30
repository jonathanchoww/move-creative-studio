import type { Metadata } from "next";

import { SectionPlaceholder } from "@/components/ui/section-placeholder";

export const metadata: Metadata = { title: "Asset Library" };

export default function Page() {
  return <SectionPlaceholder section="asset-library" />;
}
