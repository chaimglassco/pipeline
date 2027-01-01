import { saveAssets } from "@/features/campaign-builder/account-assets";
import type { AuditPortfolio } from "../domain/ppc-audit";
import type { AuditImportRequest, AuditImportResult } from "./audit-import-job";

// shortcut: kept in this browser only, move to the shared dashboard stores when the team needs one list.
const PORTFOLIOS_KEY = "glassco.ppcPortfolios.v1";

/** Portfolios of the last Amazon bulk file imported in this browser. */
export function savedPortfolios(): AuditPortfolio[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PORTFOLIOS_KEY) || "[]");
    return Array.isArray(saved) ? saved.filter((item): item is AuditPortfolio => typeof item?.id === "string" && typeof item?.name === "string") : [];
  } catch { return []; }
}

/** Reads a report. A bulk file also refreshes the saved portfolio list and the SKU, portfolio and campaign name lists of the campaign form. */
export async function importAuditReport(request: AuditImportRequest, signal?: AbortSignal, progress?: (message: string) => void): Promise<AuditImportResult> {
  const result = await readReport(request, signal, progress);
  if (result.kind === "ppc" && result.portfolios) try { localStorage.setItem(PORTFOLIOS_KEY, JSON.stringify(result.portfolios)); } catch { /* The report itself still imports. */ }
  // Only a file with Sponsored Products ads: one without them would empty the lists.
  if (result.kind === "ppc" && result.assets?.skus.length) saveAssets(result.assets);
  return result;
}

function readReport(request: AuditImportRequest, signal?: AbortSignal, progress: (message: string) => void = () => {}): Promise<AuditImportResult> {
  if (signal?.aborted) return Promise.reject(new DOMException("Import cancelled", "AbortError"));
  // Tests and non-browser renderers do not have a Worker implementation.
  if (typeof Worker === "undefined") return import("./audit-import-job").then(({runAuditImportJob}) => runAuditImportJob(request, progress));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./audit-import.worker.ts", import.meta.url), { type: "module" });
    const cleanup = () => { worker.terminate(); signal?.removeEventListener("abort", abort); };
    const abort = () => { cleanup(); reject(new DOMException("Import cancelled", "AbortError")); };
    signal?.addEventListener("abort", abort, { once: true });
    worker.onmessage = (event: MessageEvent<{ progress?: string; result?: AuditImportResult; error?: string }>) => {
      if (event.data.progress) { progress(event.data.progress); return; }
      cleanup();
      if (event.data.result) resolve(event.data.result);
      else reject(new Error(event.data.error || "Could not read this report."));
    };
    worker.onerror = () => { cleanup(); reject(new Error("Report processing failed. Try a fresh export or a smaller report.")); };
    try { worker.postMessage(request); } catch (error) { cleanup(); reject(error); }
  });
}
