import { readAuditFile, xlsxGeneratedAt } from "./ppc-audit-files";
import { parseAuditAds, parseAuditBusiness, parseAuditPortfolios, type AuditAd, type AuditBusiness, type AuditPortfolio } from "../domain/ppc-audit";
import { hasAssets, sbAssets, type SbAssets } from "@/features/campaign-builder/account-assets";
import { detectAuditReportPeriod, type AuditReportPeriod } from "../domain/audit-report-period";

export type AuditImportRequest = { kind: "ppc" | "business"; file: File; today: string };
/** `generatedAt`: when Amazon made the workbook (xlsx only). Its numbers are a snapshot from that moment. */
export type PpcImportResult = { kind: "ppc"; ads: AuditAd[]; period: AuditReportPeriod | null; repeatedRows?: number; generatedAt?: string; portfolios?: AuditPortfolio[]; assets?: SbAssets };
export type BusinessImportResult = { kind: "business"; business: AuditBusiness[] };
export type AuditImportResult = PpcImportResult | BusinessImportResult;
export async function runAuditImportJob(request: AuditImportRequest, progress: (message: string) => void = () => {}): Promise<AuditImportResult> {
  progress(`Reading ${request.kind === "ppc" ? "PPC" : "Business"} report…`);
  const sheets = await readAuditFile(request.file);
  progress("Preparing report metrics…");
  if (request.kind === "ppc") {
    let repeatedRows = 0;
    const ads = parseAuditAds(sheets, () => { repeatedRows++; });
    const generatedAt = /\.xlsx$/i.test(request.file.name) ? xlsxGeneratedAt(await request.file.arrayBuffer()) : null;
    const portfolios = parseAuditPortfolios(sheets);
    const assets = sbAssets(sheets);
    return { kind: "ppc", period: detectAuditReportPeriod(sheets, request.file.name, request.today), ads, repeatedRows, ...(generatedAt ? { generatedAt } : {}), ...(portfolios.length ? { portfolios } : {}), ...(hasAssets(assets) ? { assets } : {}) };
  }
  return { kind: "business", business: parseAuditBusiness(sheets) };
}
