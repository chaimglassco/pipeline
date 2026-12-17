import { addDaysIso } from "@/features/dashboard/domain/ppc-dashboard-state";
import { ScaleInsightsDataError } from "@/features/dashboard/data/scale-insights-performance";
import {
  ScaleInsightsAuthorizationRequiredError,
  ScaleInsightsConfigurationError,
  withScaleInsightsClient,
} from "@/features/dashboard/data/scale-insights-server";
import { loadTermHistory, loadTermTargeting } from "@/features/dashboard/data/scale-insights-term-history";
import type { TermHistoryPart } from "@/features/dashboard/domain/term-history";
import { getPipelineOrigin, verifyPipelineRequest } from "@/lib/pipeline-auth-server";
import { withPpcBasePath } from "@/lib/glassco-apps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const NO_STORE_HEADERS = { "Cache-Control": "no-store, max-age=0" };

function errorResponse(error: string, status: number) {
  return Response.json({ error }, { status, headers: NO_STORE_HEADERS });
}

export async function GET(request: Request) {
  const verified = await verifyPipelineRequest(request);
  if (verified instanceof Response) return verified;
  if (!verified.user.id) return errorResponse("The verified Pipeline user is missing a stable identity.", 503);

  const search = new URL(request.url).searchParams;
  const asin = (search.get("asin") || "").trim().toUpperCase();
  const kind = search.get("kind");
  const part = search.get("part");
  if (!/^[A-Z0-9]{10}$/.test(asin)) return errorResponse("A valid ASIN is required.", 400);
  if (kind !== "str" && kind !== "targets" && kind !== "campaigns") return errorResponse("Choose search terms, targets or campaigns.", 400);

  const targeting = kind === "str" && part === "targeting";
  if (!targeting && part !== "totals" && part !== "recent" && part !== "earlier" && part !== "oldest") return errorResponse("Choose totals or daily history.", 400);

  // Amazon US reports on Pacific time; its last complete day is yesterday there.
  const endDate = addDaysIso(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date()), -1);
  try {
    const history = await withScaleInsightsClient({
      userId: verified.user.id,
      issuer: getPipelineOrigin(),
      callbackUrl: new URL(withPpcBasePath("/dashboard"), request.url).toString(),
    }, async callTool => targeting
      ? { slices: [], rows: [], currency: "", dataAsOf: "", targeting: await loadTermTargeting({ asin, country: "US", endDate }, callTool) }
      : loadTermHistory({ asin, country: "US", kind, part: part as TermHistoryPart, endDate }, callTool));
    return Response.json({ history }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    if (error instanceof ScaleInsightsAuthorizationRequiredError) {
      return Response.json({ error: "Connect Scale Insights to see search terms and targets.", authorizationRequired: true, authorizationUrl: error.authorizationUrl }, { status: 409, headers: NO_STORE_HEADERS });
    }
    if (error instanceof ScaleInsightsConfigurationError) return errorResponse("Scale Insights is not configured on this server.", 503);
    if (error instanceof ScaleInsightsDataError) return errorResponse(error.message, 502);
    return errorResponse("Scale Insights is temporarily unavailable. Try again.", 502);
  }
}
