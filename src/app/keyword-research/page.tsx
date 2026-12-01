import type { Metadata } from "next";
import { KeywordResearchWorkspace } from "@/features/keyword-research/keyword-research-workspace";

export const metadata: Metadata = { title: "Keyword Research", description: "Sort Helium 10 keywords into a keyword bank." };

export default function KeywordResearchPage() {
  return <KeywordResearchWorkspace />;
}
