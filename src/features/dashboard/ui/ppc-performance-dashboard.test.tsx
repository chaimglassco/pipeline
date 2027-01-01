import { PPC_BULK_UNTARGETED_KEY } from "../domain/bulk-untargeted-sales";
import { PPC_UNTARGETED_OPPORTUNITIES_CACHE_KEY } from "../domain/untargeted-sales-opportunities";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Workbook } from "exceljs";
import { PPC_DASHBOARD_CATALOG_STORAGE_KEY } from "../domain/ppc-dashboard-catalog";
import { PPC_DASHBOARD_STORAGE_KEY, addDaysIso, createWeeklyPpcReport } from "../domain/ppc-dashboard-state";
import { termHistorySlices } from "../domain/term-history";
import { PPC_PERFORMANCE_CACHE_KEY } from "../domain/ppc-performance-cache";
import { PPC_WORKSPACE_SELECTION_KEY } from "../domain/ppc-workspace-selection";
import { attachDashboardStorage, SharedDashboardStorage, type DashboardResponses } from "../state/shared-dashboard-client";
import { PpcPerformanceDashboard } from "./ppc-performance-dashboard";

describe("PpcPerformanceDashboard", () => {
  const writeText = vi.fn<(value: string) => Promise<void>>();
  // Scale Insights is not asked on its own for a week with no saved numbers; a pull has to be requested.
  const pullSelectedWeek = async () => {
    await screen.findByRole("table", { name: "Six-week performance" });
    fireEvent.click(screen.getByRole("button", { name: "Refresh Data" }));
  };

  beforeEach(() => {
    window.localStorage.clear();
    writeText.mockReset();
    writeText.mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: { writeText } });
    vi.stubGlobal("fetch", vi.fn(async input => String(input).includes("/api/dashboard/performance?")
      ? { ok: false, status: 503, json: async () => ({ error: "Scale Insights is not configured on this server." }) }
      : {
        ok: true,
        status: 200,
        json: async () => ({
          products: [{ id: "product-1", name: "Glass Cleaner", asin: "B012345678", sku: "GC-01", stageId: "launch", status: "Active" }],
        }),
      }));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("collapses reporting periods and restores the selected week without changing data", async()=>{
    render(<PpcPerformanceDashboard initialToday="2026-10-26"/>);
    const week=await screen.findByRole("button",{name:"October 14 to October 20 reporting period"});
    fireEvent.click(week);
    expect(week).toHaveAttribute("aria-pressed","true");
    fireEvent.click(screen.getByRole("button",{name:"Hide reporting periods"}));
    expect(screen.getByRole("button",{name:"Show reporting periods"})).toHaveAttribute("aria-expanded","false");
    expect(screen.queryByRole("button",{name:"October 14 to October 20 reporting period"})).not.toBeInTheDocument();
    expect(screen.getByRole("heading",{name:"Six-Week Metrics"})).toBeVisible();
    fireEvent.click(screen.getByRole("button",{name:"Show reporting periods"}));
    expect(screen.getByRole("button",{name:"October 14 to October 20 reporting period"})).toHaveAttribute("aria-pressed","true");
    expect(screen.getByRole("button",{name:"Hide reporting periods"})).toHaveAttribute("aria-expanded","true");
  },30_000);

  it("shows manual weeks that have ended as completed, but keeps the ongoing week partial", async()=>{
    const manual=(week:string)=>({...createWeeklyPpcReport("product-1",week),manualPerformance:{version:1 as const,asin:"B012345678",metrics:{spend:31,ppcSales:338,totalSales:990,ppcOrders:15,totalOrders:20},dataState:"Partial" as const,updatedAt:"2026-10-20T00:00:00.000Z"}});
    localStorage.setItem(PPC_DASHBOARD_STORAGE_KEY,JSON.stringify({version:1,reports:{"product-1:2026-10-14":manual("2026-10-14"),"product-1:2026-10-21":manual("2026-10-21")}}));
    render(<PpcPerformanceDashboard initialToday="2026-10-23"/>);
    const ended=await screen.findByRole("button",{name:"October 14 to October 20 reporting period"});
    await waitFor(()=>expect(within(ended).getByText("Manual · Completed")).toBeVisible());
    expect(within(screen.getByRole("button",{name:"October 21 to October 27 reporting period"})).getByText("Manual · Partial")).toBeVisible();
  });

  it("saves per-week manual overrides over imported data and restores them after reload", async()=>{
    const week="2026-10-21";
    const existing={...createWeeklyPpcReport("product-1",week),weeklyBudget:100,notes:"Keep the weekly note"};
    localStorage.setItem(PPC_DASHBOARD_STORAGE_KEY,JSON.stringify({version:1,reports:{["product-1:"+week]:existing}}));
    localStorage.setItem(PPC_PERFORMANCE_CACHE_KEY,JSON.stringify({version:1,entries:{saved:{asin:"B012345678",country:"US",startDate:week,endDate:"2026-10-23",metricsRevision:4,currency:"USD",metrics:{spend:32,ppcSales:270,totalSales:1000,ppcOrders:11,totalOrders:30,ppcClicks:80},freshness:{adsDataAsOf:"2026-10-23",salesDataAsOf:"2026-10-23",salesDataThrough:"2026-10-23"},warnings:[]}}}));
    const view=render(<PpcPerformanceDashboard initialToday="2026-10-23"/>);
    fireEvent.click(await screen.findByRole("button",{name:"Enter metrics"}));
    const dialog=screen.getByRole("dialog",{name:"Manual weekly metrics"});
    expect(within(dialog).getByRole("spinbutton",{name:"Ad Spend"})).toHaveValue(32);
    fireEvent.change(within(dialog).getByRole("spinbutton",{name:"Ad Spend"}),{target:{value:"123.45"}});
    fireEvent.change(within(dialog).getByRole("spinbutton",{name:"PPC Sales"}),{target:{value:"500"}});
    fireEvent.click(within(dialog).getByRole("button",{name:"Save manual metrics"}));
    expect(await screen.findByRole("button",{name:"Edit manual metrics"})).toBeEnabled();
    expect(screen.getByRole("button",{name:"Refresh Data"})).toBeEnabled(); // refreshes Scale Insights sections; manual totals stay
    const saved=JSON.parse(localStorage.getItem(PPC_DASHBOARD_STORAGE_KEY)!).reports["product-1:"+week];
    expect(saved).toMatchObject({spend:123.45,ppcSales:500,weeklyBudget:100,manualPerformance:{asin:"B012345678",dataState:"Partial",metrics:{spend:123.45}}});
    expect(JSON.parse(localStorage.getItem(PPC_PERFORMANCE_CACHE_KEY)!).entries.saved.metrics.spend).toBe(32);
    view.unmount();render(<PpcPerformanceDashboard initialToday="2026-10-23"/>);
    fireEvent.click(await screen.findByRole("button",{name:"Edit manual metrics"}));
    expect(screen.getByRole("spinbutton",{name:"Ad Spend"})).toHaveValue(123.45);
    fireEvent.click(screen.getByRole("button",{name:"Use Scale Insights"}));
    expect(await screen.findByRole("button",{name:"Enter metrics"})).toBeEnabled();
    expect(screen.getByRole("textbox",{name:"Actual spend"})).toHaveValue("32");
  },30_000);

  it("adds missing weeks through today when restoring an older month selection",async()=>{
    localStorage.setItem(PPC_WORKSPACE_SELECTION_KEY,JSON.stringify({version:1,productId:"product-1",weekStart:"2026-08-26",selectedMonths:["2026-08"]}));
    render(<PpcPerformanceDashboard initialToday="2026-10-23"/>);
    const current=await screen.findByRole("button",{name:"October 21 to October 27 reporting period"});
    expect(screen.getByRole("button",{name:"October 7 to October 13 reporting period"})).toBeVisible();
    expect(screen.getByRole("button",{name:"October 14 to October 20 reporting period"})).toBeVisible();
    expect(screen.queryByRole("button",{name:"October 28 to November 3 reporting period"})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Current week"}));expect(current).toHaveAttribute("aria-pressed","true");
  },30_000);
  it("adds, renames, reorders, formats, and removes summary topics and restores them after reload", async () => {
    const view = render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    const summary = await screen.findByRole("region", { name: "Current Week Summary" }, { timeout: 8000 });
    const add = within(summary).getByRole("button", { name: "Add summary topic" });
    expect(add).toHaveTextContent("");
    expect(within(summary).getAllByRole("textbox", { name: /Topic title/ }).map(input => (input as HTMLInputElement).value)).toEqual(["Good", "Bad"]);
    expect(within(summary).getByRole("region", { name: "Summary topic Good" }).className).toMatch(/summaryTopicGood/);
    expect(within(summary).getByRole("region", { name: "Summary topic Bad" }).className).toMatch(/summaryTopicBad/);
    fireEvent.click(add);
    fireEvent.change(within(summary).getByRole("textbox", { name: "Topic title 3" }), { target: { value: "Next Week" } });
    const notes = within(summary).getByRole("textbox", { name: "Next Week documentation" });
    Object.defineProperty(notes, "scrollHeight", { configurable: true, value: 180 });
    fireEvent.focus(notes);
    fireEvent.change(notes, { target: { value: "Raise bids carefully" } });
    expect(notes).toHaveStyle({ height: "180px" });
    (notes as HTMLTextAreaElement).setSelectionRange(0, 5);
    fireEvent.click(within(summary).getByRole("button", { name: "Bold Next Week" }));
    expect(notes).toHaveValue("**Raise** bids carefully");
    fireEvent.click(within(summary).getByRole("button", { name: "Move Next Week up" }));
    fireEvent.click(within(summary).getByRole("button", { name: "Remove topic Good" }));
    await waitFor(() => {
      const stored = JSON.parse(localStorage.getItem(PPC_DASHBOARD_STORAGE_KEY)!);
      expect(stored.reports["product-1:2026-08-26"].summaryTopics.map((topic: { title: string }) => topic.title)).toEqual(["Next Week", "Bad"]);
      expect(stored.reports["product-1:2026-08-26"].notes).toBe("## Next Week\n**Raise** bids carefully");
    }, { timeout: 3000 });
    view.unmount();
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    expect(await screen.findByRole("textbox", { name: "Next Week documentation" })).toHaveValue("**Raise** bids carefully");
    expect(screen.getByRole("textbox", { name: "Topic title 1" })).toHaveValue("Next Week");
    expect(screen.queryByRole("textbox", { name: "Good documentation" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /August 19 to August 25/ }));
    expect(await screen.findByRole("textbox", { name: "Good documentation" })).toHaveValue("");
    expect(screen.queryByRole("textbox", { name: "Next Week documentation" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /August 26 to September 1/ }));
    expect(await screen.findByRole("textbox", { name: "Next Week documentation" })).toHaveValue("**Raise** bids carefully");
  }, 30_000);

  it("leaves empty weeks alone, refreshes a saved old-format week, and keeps the selected week at the right edge", async () => {
    const metricsCalls: string[] = [];
    window.localStorage.setItem(PPC_PERFORMANCE_CACHE_KEY, JSON.stringify({ version: 1, entries: { legacy: {
      asin: "B012345678", country: "US", startDate: "2026-08-19", endDate: "2026-08-25", currency: "USD",
      metrics: { spend: 50, ppcSales: 250, ppcOrders: 10, totalSales: 500, totalOrders: 20 },
      freshness: { adsDataAsOf: "ads", salesDataAsOf: "sales", salesDataThrough: "2026-08-25" }, warnings: [],
    } } }));
    vi.mocked(fetch).mockImplementation(async input => {
      const url = String(input);
      if (!url.includes("/api/dashboard/performance?")) return { ok: true, status: 200, json: async () => ({ products: [{ id: "product-1", name: "Glass Cleaner", asin: "B012345678", sku: "GC-01", stageId: "launch", status: "Active" }] }) } as Response;
      metricsCalls.push(url);
      const startDate = new URL(url, "http://localhost").searchParams.get("weekStart")!;
      return { ok: true, status: 200, json: async () => ({ performance: {
        metricsRevision: 3, asin: "B012345678", country: "US", startDate, endDate: addDaysIso(startDate, 6), currency: "USD",
        metrics: { spend: 81.75, ppcSales: 481.75, ppcOrders: 23, ppcClicks: 48, ppcImpressions: 1200, ppcUnits: 31, totalUnits: 59, totalSales: 1317.35, totalOrders: 59, totalSessions: 122 },
        freshness: { adsDataAsOf: "ads", salesDataAsOf: "sales", salesDataThrough: startDate }, warnings: [],
      } }) } as Response;
    });
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    const table = await screen.findByRole("table", { name: "Six-week performance" });
    // Only the saved week in an old format is refreshed without being asked; the five empty weeks are not requested.
    await waitFor(() => expect(metricsCalls).toHaveLength(1));
    expect(metricsCalls[0]).toContain("weekStart=2026-08-19");
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(metricsCalls).toHaveLength(1);
    await pullSelectedWeek();
    // The selected week is pulled once, on request. (This fake keeps answering in the old format, so its saved week may be refreshed again.)
    await waitFor(() => expect(metricsCalls.filter(url => url.includes("weekStart=2026-08-26"))).toHaveLength(1));
    expect(metricsCalls.every(url => url.includes("weekStart=2026-08-19") || url.includes("weekStart=2026-08-26"))).toBe(true);
    expect(within(table).getAllByRole("columnheader")).toHaveLength(7);
    expect(within(table).getByRole("columnheader", { name: /Aug 26, 2026 to Sep 01, 2026, selected week/ })).toBeVisible();
    expect(within(table).getAllByRole("rowheader").map(row => row.textContent)).toEqual([
      "Total Sales", "Total Orders", "Total Units", "Spend", "PPC Sales", "Organic Sales", "PPC Orders", "Organic Orders", "ACOS", "TACOS", "Impressions", "Clicks", "CPC",
    ]);
    expect(within(table).getAllByRole("row", { name: /section$/ }).map(row => row.textContent)).toEqual([
      "TOTAL", "SALES", "ORDERS", "EFFICIENCY", "TRAFFIC",
    ]);
    expect(within(table).getByRole("row", { name: /Spend/ })).toHaveTextContent("$82");
    expect(within(table).getByRole("row", { name: /CPC/ })).toHaveTextContent("$2");
    expect(within(table).queryByRole("row", { name: /Organic Units|PPC Units/ })).not.toBeInTheDocument();
    expect(within(table).getByRole("row", { name: /Total Sales/ })).toHaveTextContent("$1,317");
    expect(within(table).getByRole("row", { name: /Total Orders/ })).toHaveTextContent("59");
    expect(within(table).getByRole("row", { name: /Total Units/ })).toHaveTextContent("59");
    await waitFor(() => expect(JSON.parse(localStorage.getItem(PPC_PERFORMANCE_CACHE_KEY)!).entries["US:B012345678:2026-08-26"]?.metrics.ppcImpressions).toBe(1200));
  }, 15_000);
  it("shows unavailable click data without inventing a chart value", async () => {
    const missingClicksWarning = "Scale Insights did not include PPC Clicks for this reporting period; PPC Conversion Rate is unavailable.";
    vi.mocked(fetch).mockImplementation(async input => {
      const url = String(input);
      if (url.includes("/api/dashboard/performance?")) {
        const startDate = new URL(url, "http://localhost").searchParams.get("weekStart")!;
        return { ok: true, status: 200, json: async () => ({ performance: {
          metricsRevision: 3, asin: "B012345678", country: "US", startDate, endDate: addDaysIso(startDate, 6), currency: "USD",
          metrics: { spend: 82, ppcSales: 482, ppcOrders: 23, totalSales: 1317, totalOrders: 59 },
          freshness: { adsDataAsOf: "ads", salesDataAsOf: "sales", salesDataThrough: addDaysIso(startDate, 6) }, warnings: [missingClicksWarning],
        } }) } as Response;
      }
      return { ok: true, status: 200, json: async () => ({ products: [{ id: "product-1", name: "Glass Cleaner", asin: "B012345678", sku: "GC-01", stageId: "launch", status: "Active" }] }) } as Response;
    });
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    await pullSelectedWeek();
    expect(await screen.findByText(missingClicksWarning, {}, { timeout: 8000 })).toBeInTheDocument();
    const table = within(screen.getByRole("region", { name: "Six-Week Metrics" })).getByRole("table", { name: "Six-week performance" });
    expect(table).toBeVisible();
    expect(within(table).getByRole("row", { name: /^Clicks/ })).toHaveTextContent("—");
    expect(within(table).getByRole("row", { name: /^Clicks/ })).not.toHaveTextContent(/\d/);
  }, 15_000);
  it("leaves out the removed report cards but keeps the PPC clicks their saved reports supplied", async () => {
    localStorage.setItem(PPC_PERFORMANCE_CACHE_KEY, JSON.stringify({ version: 1, entries: { "US:B012345678:2026-08-26": {
      metricsRevision: 4, asin: "B012345678", country: "US", startDate: "2026-08-26", endDate: "2026-09-01", currency: "USD",
      metrics: { spend: 82, ppcSales: 482, ppcOrders: 23, totalSales: 1317, totalOrders: 59 },
      freshness: { adsDataAsOf: "ads", salesDataAsOf: "sales", salesDataThrough: "2026-09-01" }, warnings: [],
    } } }));
    localStorage.setItem(PPC_UNTARGETED_OPPORTUNITIES_CACHE_KEY, JSON.stringify({ version: 1, entries: { "US:B012345678:2026-08-26": {
      asin: "B012345678", country: "US", currency: "USD", dataState: "Final", ppcClicks: 137, period: { startDate: "2026-08-26", endDate: "2026-09-01" },
      freshness: { searchDataAsOf: "2026-09-02", coverageDataAsOf: "2026-09-02" }, opportunities: [], warnings: [],
    } } }));
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    const table = await screen.findByRole("table", { name: "Six-week performance" });
    await waitFor(() => expect(within(table).getByRole("row", { name: /^Clicks/ })).toHaveTextContent("137"));
    expect(screen.queryByText(/Campaign Week-over-Week Comparison|Untargeted Sales Opportunities|Search Query Performance/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Refresh Data" }));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input).includes("/api/dashboard/performance?"))).toBe(true));
    expect(vi.mocked(fetch).mock.calls.filter(([input]) => /opportunities|search-query|sqp/i.test(String(input)))).toHaveLength(0);

    // The untargeted report reads imported bulk files only; an older Scale Insights report is not shown and nothing is requested.
    const heading = screen.getByRole("heading", { name: "Six-Week Metrics" }).parentElement!;
    expect(within(heading).getAllByRole("button").map(button => button.textContent)).toEqual(["STR", "Targets", "Untargeted", "Campaigns"]);
    const openPopup = () => { fireEvent.click(within(heading).getByRole("button", { name: "Untargeted" })); return screen.getByRole("dialog", { name: "Untargeted Sales Opportunities" }); };
    const requests = vi.mocked(fetch).mock.calls.length;
    expect(within(openPopup()).getByText(/No bulk file search terms are saved/)).toBeVisible();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Untargeted Sales Opportunities" })).toBeNull());
    fireEvent.click(within(openPopup()).getByRole("button", { name: "Import bulk file" }));
    expect(screen.queryByRole("dialog", { name: "Untargeted Sales Opportunities" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Import week from CSV" })).toBeVisible();
    expect(vi.mocked(fetch).mock.calls).toHaveLength(requests);
  }, 15_000);

  it("loads a Pipeline product and automatically saves the selected weekly report", async () => {
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);

    expect(await screen.findByRole("heading", { name: "Glass Cleaner" }, { timeout: 8000 })).toBeVisible();
    // The ASIN can be copied from the product's row in the list and from the header.
    const [rowCopy, copyAsin] = screen.getAllByRole("button", { name: "Copy ASIN B012345678" });
    expect(rowCopy.closest("article")).toHaveTextContent("Glass Cleaner");
    expect(copyAsin.closest("header")).not.toBeNull();
    fireEvent.click(copyAsin);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("B012345678"));
    expect(await screen.findByRole("button", { name: "Copied ASIN B012345678" })).toHaveAttribute("title", "Copied");
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/api/dashboard/products"), expect.any(Object));
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open current week" })).not.toBeInTheDocument();
    const currentPeriod = screen.getByRole("button", { name: /August 26 to September 1 reporting period/ });
    expect(within(currentPeriod).getByText("Aug 26 – Sep 1, 2026")).toBeVisible();
    expect(within(currentPeriod).getByText("Week 35").parentElement?.className).toMatch(/periodMeta/);
    expect(within(currentPeriod).getByText("In Review")).toBeVisible();
    expect(within(currentPeriod).getByText("Current").className).toMatch(/currentBadge/);
    expect(within(currentPeriod).getByText("Partial").className).toMatch(/partialStatus/);
    expect(within(currentPeriod).getByText("PPC Sales")).toBeVisible();
    expect(within(currentPeriod).getByText("T-Sales")).toBeVisible();
    // A partial week is not colored against the previous week yet.
    expect(within(currentPeriod).getByText("PPC Sales").parentElement).not.toHaveAttribute("data-trend");
    expect(within(currentPeriod).getByText("T-Sales").parentElement).not.toHaveAttribute("data-trend");
    expect(within(currentPeriod).getByText("Orders")).toBeVisible();
    expect(within(currentPeriod).getByText("ACoS")).toBeVisible();
    expect(within(currentPeriod).queryByText("ROAS")).not.toBeInTheDocument();
    expect(currentPeriod).toHaveAttribute("aria-pressed", "true");
    expect(within(screen.getByLabelText("Reporting periods")).getAllByRole("button")[0]).toBe(currentPeriod);

    expect(within(screen.getByRole("region", { name: "Current Week Summary" })).queryByText("Draft", { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save Draft" })).not.toBeInTheDocument();
    const monthTrigger = screen.getByRole("button", { name: "Choose reporting months, July–September 2026" });
    expect(monthTrigger.querySelector("svg")).not.toBeNull();
    expect(within(screen.getByRole("group", { name: "Month navigation" })).queryByRole("button", { name: /Choose reporting months/i })).not.toBeInTheDocument();
    fireEvent.click(monthTrigger);
    const monthDialog = screen.getByRole("dialog", { name: "Choose months" });
    expect(within(monthDialog).getByRole("button", { name: "August 2026" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(monthDialog).getByRole("button", { name: "July 2026" }));
    expect(within(monthDialog).getByRole("button", { name: "July 2026" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("dialog", { name: "Choose months" })).toBeVisible();
    fireEvent.click(within(monthDialog).getByRole("button", { name: "Apply months" }));
    expect(screen.getByRole("button", { name: "Choose reporting months, July–September 2026" })).toBeVisible();
    expect(within(screen.getByLabelText("Reporting periods")).getAllByRole("button")[0]).toHaveTextContent("Current");
    fireEvent.click(screen.getByRole("button", { name: /Choose reporting months/i }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Choose months" })).not.toBeInTheDocument();

    const weeklyLimit = screen.getByRole("textbox", { name: "Weekly limit" });
    fireEvent.focus(weeklyLimit);
    fireEvent.change(weeklyLimit, { target: { value: "1500" } });
    fireEvent.blur(weeklyLimit);
    expect(screen.queryByText(/of 7 .*elapsed/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Budget History", { selector: "summary" }));
    const budgetHistory = screen.getByRole("table", { name: "Budget change history" });
    expect(within(budgetHistory).getByRole("columnheader", { name: "Date of Change" })).toBeVisible();
    expect(within(budgetHistory).getByRole("columnheader", { name: "From" })).toBeVisible();
    expect(within(budgetHistory).getByRole("columnheader", { name: "To" })).toBeVisible();
    expect(within(budgetHistory).getByText("$0")).toBeVisible();
    expect(within(budgetHistory).getByText("$1,500")).toBeVisible();
    fireEvent.change(screen.getByRole("textbox", { name: "Actual spend" }), { target: { value: "350" } });
    expect(screen.getByText((_, element) => element?.tagName === "STRONG" && element.textContent === "$1,150")).toBeVisible();
    expect(screen.getByText("$116.67 / day")).toBeVisible();
    expect(screen.getByText("23%")).toBeVisible();
    expect(screen.queryByText("Burn Rate Progress")).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Good documentation" }), { target: { value: "Scale the best converting exact-match campaign." } });
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Current Week Summary" })).getByText("Saved locally")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();

    const stored = JSON.parse(window.localStorage.getItem(PPC_DASHBOARD_STORAGE_KEY) || "{}");
    expect(stored.version).toBe(1);
    expect(stored.reports["product-1:2026-08-26"]).toMatchObject({
      productId: "product-1",
      weekStart: "2026-08-26",
      weeklyBudget: 1500,
      dailyBudget: 214.29,
      budgetHistory: [expect.objectContaining({ from: 0, to: 1500 })],
      spend: 350,
      notes: "## Good\nScale the best converting exact-match campaign.",
      status: "Draft",
    });
  }, 30_000);

  it("carries earlier weeks' budget changes into the selected week's history", async () => {
    window.localStorage.setItem(PPC_DASHBOARD_STORAGE_KEY, JSON.stringify({
      version: 1,
      reports: {
        "product-1:2026-08-12": { productId: "product-1", weekStart: "2026-08-12", budgetHistory: [{ id: "old", changedAt: "2026-08-13T12:00:00.000Z", from: 0, to: 40 }] },
        "product-1:2026-08-19": { productId: "product-1", weekStart: "2026-08-19", budgetHistory: [{ id: "mid", changedAt: "2026-08-20T12:00:00.000Z", from: 40, to: 60 }] },
        "product-1:2026-08-26": { productId: "product-1", weekStart: "2026-08-26", budgetHistory: [] },
        "product-1:2026-09-02": { productId: "product-1", weekStart: "2026-09-02", budgetHistory: [{ id: "later", changedAt: "2026-09-03T12:00:00.000Z", from: 60, to: 999 }] },
      },
    }));
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    expect(await screen.findByRole("heading", { name: "Glass Cleaner" })).toBeVisible();
    fireEvent.click(screen.getByText("Budget History", { selector: "summary" }));
    const rows = within(screen.getByRole("table", { name: "Budget change history" })).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Aug 20, 2026Aug 19 – 25, 2026$40$60");
    expect(rows[1]).toHaveTextContent("Aug 13, 2026Aug 12 – 18, 2026$0$40");
  });

  it("shows five budget changes per page and paginates the remaining history", async () => {
    const budgetHistory = Array.from({ length: 7 }, (_, index) => ({
      id: `change-${index + 1}`,
      changedAt: `2026-08-${String(28 - index).padStart(2, "0")}T12:00:00.000Z`,
      from: index * 10,
      to: (index + 1) * 10,
    }));
    window.localStorage.setItem(PPC_DASHBOARD_STORAGE_KEY, JSON.stringify({
      version: 1,
      reports: {
        "product-1:2026-08-26": { productId: "product-1", weekStart: "2026-08-26", budgetHistory },
      },
    }));

    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);

    expect(await screen.findByRole("heading", { name: "Glass Cleaner" })).toBeVisible();
    fireEvent.click(screen.getByText("Budget History", { selector: "summary" }));
    const table = screen.getByRole("table", { name: "Budget change history" });
    expect(within(table).getAllByRole("row")).toHaveLength(6);
    expect(within(table).getAllByText("$10")).toHaveLength(2);
    expect(within(table).getByText("$50")).toBeVisible();
    expect(within(table).queryByText("$70")).not.toBeInTheDocument();

    const secondPage = screen.getByRole("button", { name: "Budget history page 2" });
    fireEvent.click(secondPage);
    expect(secondPage).toHaveAttribute("aria-current", "page");
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(within(table).getByText("$70")).toBeVisible();
    expect(screen.getByRole("button", { name: "Next budget history page" })).toBeDisabled();
  });

  it("keeps unavailable current metrics visible as dashes without false comparisons", async () => {
    window.localStorage.setItem(PPC_DASHBOARD_STORAGE_KEY, JSON.stringify({ version: 1, reports: { "product-1:2026-08-19": {
      productId: "product-1", weekStart: "2026-08-19", spend: 56, ppcSales: 163, totalSales: 339, ppcOrders: 14, totalOrders: 24, acos: 34, tacos: 16,
    } } }));
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    const table = await screen.findByRole("table", { name: "Six-week performance" });
    expect(within(table).getByRole("row", { name: /Spend/ })).toHaveTextContent("—");
    expect(within(table).getByRole("row", { name: /Organic Sales/ })).toHaveTextContent("—");
    expect(within(table).queryByText(/100%/)).not.toBeInTheDocument();
  });

  it("retrieves the selected week and keeps imported table values read-only", async () => {
    vi.mocked(fetch).mockImplementation(async input => {
      const url = String(input);
      if (!url.includes("/api/dashboard/performance?")) return { ok: true, status: 200, json: async () => ({ products: [{ id: "product-1", name: "Glass Cleaner", asin: "B012345678", sku: "GC-01", stageId: "launch", status: "Active" }] }) } as Response;
      const startDate = new URL(url, "http://localhost").searchParams.get("weekStart")!;
      return { ok: true, status: 200, json: async () => ({ performance: {
        metricsRevision: 3, asin: "B012345678", country: "US", startDate, endDate: addDaysIso(startDate, 6), currency: "USD",
        metrics: { spend: 81.75, ppcSales: 481.75, ppcOrders: 23, ppcClicks: 48, ppcImpressions: 1200, ppcUnits: 31, totalUnits: 59, totalSales: 1317.35, totalOrders: 59 },
        freshness: { adsDataAsOf: "ads", salesDataAsOf: "sales", salesDataThrough: addDaysIso(startDate, 6) }, warnings: [],
      } }) } as Response;
    });
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    await pullSelectedWeek();
    expect(await screen.findByText("Scale Insights synced through 2026-09-01.", {}, { timeout: 8000 })).toBeVisible();
    const table = screen.getByRole("table", { name: "Six-week performance" });
    expect(within(table).getByRole("columnheader", { name: /Aug 26, 2026 to Sep 01, 2026, selected week/ })).toBeVisible();
    expect(within(table).getByRole("row", { name: /Spend/ })).toHaveTextContent("$82");
    expect(within(table).getByRole("row", { name: /CPC/ })).toHaveTextContent("$2");
    expect(within(table).queryByRole("textbox", { name: "Spend" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Actual spend" })).toHaveValue("82");
    expect(screen.getByRole("textbox", { name: "Actual spend" })).toHaveAttribute("readonly");
  }, 30_000);
  it("switches between the Products workspace, account Dashboard, and Compare", async () => {
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    const productsTab = screen.getByRole("tab", { name: /Products/ });
    const dashboardTab = screen.getByRole("tab", { name: "Dashboard" });
    const compareTab = screen.getByRole("tab", { name: "Compare" });
    expect(productsTab).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("heading", { name: "Products" })).toBeVisible();

    fireEvent.click(dashboardTab);
    expect(dashboardTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("heading", { name: "Performance Overview" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Today" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "ASIN Velocity & Performance Ranking" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Products" })).not.toBeInTheDocument();

    fireEvent.click(compareTab);
    expect(compareTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("heading", { name: "Campaign Spend Comparison" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Performance Overview" })).not.toBeInTheDocument();

    fireEvent.click(productsTab);
    expect(productsTab).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("heading", { name: "Products" })).toBeVisible();
  });

  it("applies a confirmed remote report update without resetting the selected workspace tab", async () => {
    const view = render(<PpcPerformanceDashboard initialToday="2026-08-28" remoteSync={{ version: 0, keys: [] }} />);
    expect(await screen.findByRole("heading", { name: "Glass Cleaner" })).toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "Dashboard" }));
    const report = {
      ...createWeeklyPpcReport("product-1", "2026-08-26"),
      notes: "## Good\nRemote improvement",
      summaryTopics: [{ id: "remote-good", title: "Good", body: "Remote improvement" }],
    };
    localStorage.setItem(PPC_DASHBOARD_STORAGE_KEY, JSON.stringify({ version: 1, reports: { "product-1:2026-08-26": report } }));

    view.rerender(<PpcPerformanceDashboard initialToday="2026-08-28" remoteSync={{ version: 1, keys: [PPC_DASHBOARD_STORAGE_KEY] }} />);

    expect(screen.getByRole("tab", { name: "Dashboard" })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(screen.getByRole("tab", { name: /Products/ }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Good documentation" })).toHaveValue("Remote improvement"));
  });

  it("marks live goal actuals partial while the reporting week is incomplete", async () => {
    const report = createWeeklyPpcReport("product-1", "2026-08-26");
    report.goals = [{ id: "test-acos", title: "ACOS", metric: "acos", unit: "percentage", target: "25", actual: "", status: "On Track" }];
    localStorage.setItem(PPC_DASHBOARD_STORAGE_KEY, JSON.stringify({ version: 1, reports: { "product-1:2026-08-26": report } }));
    vi.mocked(fetch).mockImplementation(async input => {
      const url = String(input);
      if (!url.includes("/api/dashboard/performance?")) return {
        ok: true, status: 200,
        json: async () => ({ products: [{ id: "product-1", name: "Glass Cleaner", asin: "B012345678", sku: "GC-01", stageId: "launch", status: "Active" }] }),
      } as Response;
      const startDate = new URL(url, "http://localhost").searchParams.get("weekStart")!;
      const isActiveWeek = startDate === "2026-08-26";
      const endDate = isActiveWeek ? "2026-08-28" : addDaysIso(startDate, 6);
      return {
        ok: true, status: 200,
        json: async () => ({ performance: {
          metricsRevision: 3, asin: "B012345678", country: "US", startDate, endDate, currency: "USD",
          metrics: { spend: 50, ppcSales: 200, ppcOrders: 10, totalSales: 500, totalOrders: 25 },
          freshness: { adsDataAsOf: endDate, salesDataAsOf: endDate, salesDataThrough: endDate }, warnings: [],
        } }),
      } as Response;
    });

    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);

    await pullSelectedWeek();
    expect(await screen.findByText("Scale Insights synced through 2026-08-28.", {}, { timeout: 5000 })).toBeVisible();
    expect(within(screen.getByRole("button", { name: /August 26 to September 1/ })).getByText("Partial")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "ACOS actual" })).toHaveValue("25%");
    expect(within(screen.getByRole("textbox", { name: "ACOS actual" }).closest("[class*=goalRow]")!).getByText("Partial")).toBeVisible();
  }, 10_000);

  it("offers hosted Scale Insights consent without storing credentials in the browser", async () => {
    vi.mocked(fetch).mockImplementation(async input => String(input).includes("/api/dashboard/performance?")
      ? ({
        ok: false,
        status: 409,
        json: async () => ({
          error: "Authorize Scale Insights to retrieve weekly performance.",
          authorizationRequired: true,
          authorizationUrl: "https://vercel.com/api/v1/connect/authorize/scl_test",
        }),
      } as Response)
      : ({
        ok: true,
        status: 200,
        json: async () => ({ products: [{ id: "product-1", name: "Glass Cleaner", asin: "B012345678", sku: "GC-01", stageId: "launch", status: "Active" }] }),
      } as Response));

    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);

    await pullSelectedWeek();
    const connect = await screen.findByRole("link", { name: "Connect Scale Insights" }, { timeout: 5000 });
    expect(connect).toHaveAttribute("href", "https://vercel.com/api/v1/connect/authorize/scl_test");
    expect(screen.getByText("Connect Scale Insights once to retrieve weekly performance.")).toBeVisible();
    expect(window.localStorage.getItem("SCALE_INSIGHTS_MCP_ACCESS_TOKEN")).toBeNull();
  });

  it("shows the six-week table alongside goals, budget, summaries, and actions", async () => {
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    expect(await screen.findByRole("heading", { name: "Glass Cleaner" })).toBeVisible();
    const table = within(screen.getByRole("region", { name: "Six-Week Metrics" })).getByRole("table", { name: "Six-week performance" });
    expect(within(table).getAllByRole("rowheader").map(row => row.textContent)).toEqual([
      "Total Sales", "Total Orders", "Total Units", "Spend", "PPC Sales", "Organic Sales", "PPC Orders", "Organic Orders", "ACOS", "TACOS", "Impressions", "Clicks", "CPC",
    ]);
    const goalsCard = screen.getByRole("region", { name: "Weekly Goals" });
    const budgetCard = screen.getByRole("region", { name: "Budget Utilization" });
    const actionCard = screen.getByRole("region", { name: "Action Items" });
    expect(goalsCard.closest("[role=dialog]")).toHaveAccessibleName("Strategic Goals");
    expect(actionCard.closest("[role=dialog]")).toHaveAccessibleName("Action Items");
    expect(budgetCard.parentElement?.tagName).toBe("HEADER");
    expect(screen.getAllByRole("region", { name: "Budget Utilization" })).toHaveLength(1);
    const goalHistory = within(goalsCard).getByRole("button", { name: "Goal History" });
    const addGoal = within(goalsCard).getByRole("button", { name: "Add Goal" });
    expect(addGoal).toBeVisible();
    expect(goalHistory.parentElement).toBe(addGoal.parentElement);
    expect(within(goalsCard).queryByRole("combobox", { name: /status/i })).not.toBeInTheDocument();
    expect(within(budgetCard).getByRole("textbox", { name: "Weekly limit" })).toBeVisible();
    expect(within(budgetCard).queryByRole("heading", { name: "Budget Pacing" })).not.toBeInTheDocument();
    expect(within(goalsCard).getByRole("heading", { name: "Strategic Goals" })).toBeVisible();
    expect(within(budgetCard).queryByText("Burn Rate Progress")).not.toBeInTheDocument();
    expect(within(actionCard).getByRole("button", { name: "Add Action Item" })).toBeVisible();
    expect(within(actionCard).getByRole("button", { name: "Add Action Item" })).toHaveTextContent("Add Item");
    expect(within(actionCard).queryByText("Operational tasks generated from this week’s performance analysis")).not.toBeInTheDocument();
    fireEvent.click(within(actionCard).getByRole("button", { name: "Add Action Item" }));
    expect(within(actionCard).queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(actionCard).queryByLabelText("Assignee unavailable")).not.toBeInTheDocument();
    expect(within(actionCard).getByRole("button", { name: "Remove New action item" })).toHaveAttribute("title", "Delete action item");
    fireEvent.change(within(budgetCard).getByRole("textbox", { name: "Weekly limit" }), { target: { value: "50" } });
    fireEvent.change(within(budgetCard).getByRole("textbox", { name: "Actual spend" }), { target: { value: "75" } });
    expect(within(budgetCard).getByText("Daily Budget").parentElement).toHaveTextContent("$7.14 / day");
    expect(within(budgetCard).queryByText("Over Budget")).not.toBeInTheDocument();
    const summary = screen.getByRole("region", { name: "Current Week Summary" });
    expect(within(summary).getByRole("button", { name: "Add summary topic" })).toBeVisible();
    expect(actionCard).toBeVisible();
  });

  it("keeps an Action Item when the dashboard reloads immediately after editing", async () => {
    const view = render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    const actionCard = await screen.findByRole("region", { name: "Action Items" });
    fireEvent.click(within(actionCard).getByRole("button", { name: "Add Action Item" }));
    fireEvent.change(within(actionCard).getByRole("textbox", { name: "Action item" }), { target: { value: "Review PPC bids" } });
    expect(JSON.parse(localStorage.getItem(PPC_DASHBOARD_STORAGE_KEY)!).reports["product-1:2026-08-26"].actions[0].title).toBe("Review PPC bids");
    view.unmount();
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    expect(await screen.findByRole("textbox", { name: "Action item" })).toHaveValue("Review PPC bids");
  });

  it("restores the product and prior week containing an Action Item after refresh", async () => {
    const view = render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    await screen.findByRole("region", { name: "Action Items" });
    fireEvent.click(screen.getByRole("button", { name: /August 19 to August 25/ }));
    const actionCard = screen.getByRole("region", { name: "Action Items" });
    fireEvent.click(within(actionCard).getByRole("button", { name: "Add Action Item" }));
    fireEvent.change(within(actionCard).getByRole("textbox", { name: "Action item" }), { target: { value: "Review last week" } });
    expect(JSON.parse(localStorage.getItem(PPC_WORKSPACE_SELECTION_KEY)!).weekStart).toBe("2026-08-19");
    view.unmount();

    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    expect(await screen.findByRole("textbox", { name: "Action item" })).toHaveValue("Review last week");
    expect(screen.getByRole("button", { name: /August 19 to August 25/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("does not allow a viewer to create an unsavable Action Item", async () => {
    render(<PpcPerformanceDashboard initialToday="2026-08-28" canEdit={false} />);
    const actionCard = await screen.findByRole("region", { name: "Action Items" });
    expect(within(actionCard).getByRole("button", { name: "Add Action Item" })).toBeDisabled();
    expect(screen.getAllByText("View-only access").length).toBeGreaterThan(0);
  });

  it("restores a queued cloud Action Item when refreshed before the upload starts", async () => {
    const remote: DashboardResponses = new Map([[PPC_DASHBOARD_STORAGE_KEY, { document: null, etag: null, canEdit: true }]]);
    const firstStorage = new SharedDashboardStorage(remote, vi.fn());
    const detachFirst = attachDashboardStorage(firstStorage);
    const view = render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    const actionCard = await screen.findByRole("region", { name: "Action Items" });
    fireEvent.click(within(actionCard).getByRole("button", { name: "Add Action Item" }));
    fireEvent.change(within(actionCard).getByRole("textbox", { name: "Action item" }), { target: { value: "Protect unsent action" } });
    expect(Array.from({ length: localStorage.length }, (_, index) => localStorage.getItem(localStorage.key(index) || "") || "")
      .some(value => value.includes("Protect unsent action"))).toBe(true);

    view.unmount();
    detachFirst();
    const restoredStorage = new SharedDashboardStorage(remote, vi.fn());
    const detachRestored = attachDashboardStorage(restoredStorage);
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    expect(await screen.findByRole("textbox", { name: "Action item" })).toHaveValue("Protect unsent action");
    detachRestored();
  });

  it("carries the latest earlier weekly budget across a missing week and keeps a manual override", async () => {
    window.localStorage.setItem(PPC_DASHBOARD_STORAGE_KEY, JSON.stringify({
      version: 1,
      reports: {
        "product-1:2026-08-12": { productId: "product-1", weekStart: "2026-08-12", weeklyBudget: 700, dailyBudget: 100 },
        "product-1:2026-08-26": { productId: "product-1", weekStart: "2026-08-26", weeklyBudget: 0, dailyBudget: 0 },
      },
    }));

    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);

    expect(await screen.findByRole("textbox", { name: "Weekly limit" })).toHaveValue("700");
    const weeklyLimit = screen.getByRole("textbox", { name: "Weekly limit" });
    fireEvent.focus(weeklyLimit);
    fireEvent.change(weeklyLimit, { target: { value: "840" } });
    fireEvent.blur(weeklyLimit);
    fireEvent.click(screen.getByRole("button", { name: /August 19 to August 25/ }));
    expect(screen.getByRole("textbox", { name: "Weekly limit" })).toHaveValue("700");
    fireEvent.click(screen.getByRole("button", { name: /August 26 to September 1/ }));
    expect(screen.getByRole("textbox", { name: "Weekly limit" })).toHaveValue("840");
  });
  it("starts with the first priority-tag product and omits its tag beside the workspace title", async () => {
    window.localStorage.setItem(PPC_DASHBOARD_CATALOG_STORAGE_KEY, JSON.stringify({
      version: 1,
      tags: [{ id: "tag-comp", name: "Complementary" }, { id: "tag-lead", name: "Lead Came" }],
      customProducts: [],
      productOverrides: {
        "product-comp": { name: "Plastic Fids", asin: "B000000002", sku: "PF-01", tagId: "tag-comp", imageDataUrl: "" },
        "product-lead": { name: "Lead Nippers", asin: "B000000001", sku: "LN-01", tagId: "tag-lead", imageDataUrl: "" },
      },
      hiddenPipelineProductIds: [],
    }));
    vi.mocked(fetch).mockImplementation(async input => String(input).includes("/api/dashboard/performance?")
      ? { ok: false, status: 503, json: async () => ({ error: "Unavailable" }) } as Response
      : { ok: true, status: 200, json: async () => ({ products: [
        { id: "product-comp", name: "Plastic Fids", asin: "B000000002", sku: "PF-01", stageId: "launch", status: "Active" },
        { id: "product-lead", name: "Lead Nippers", asin: "B000000001", sku: "LN-01", stageId: "launch", status: "Active" },
      ] }) } as Response);

    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);

    const workspaceTitle = await screen.findByRole("heading", { name: "Lead Nippers" });
    expect(workspaceTitle.parentElement).toHaveTextContent(/^Lead Nippers$/);
    const productsPanel = screen.getByRole("heading", { name: "Products" }).closest("aside")!;
    const leadProduct = within(productsPanel).getByRole("button", { name: /Lead Nippers/ });
    const complementaryProduct = within(productsPanel).getByRole("button", { name: /Plastic Fids/ });
    expect(leadProduct.compareDocumentPosition(complementaryProduct) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(leadProduct).toHaveAttribute("aria-pressed", "true");
  });

  it("shows auto-save with a refresh control and no manual save or export control", async () => {
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    expect(await screen.findByRole("heading", { name: "Glass Cleaner" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Export" })).not.toBeInTheDocument();
    const refresh = screen.getByRole("button", { name: "Refresh Data" });
    expect(refresh).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("carries the previous week's result documentation into an existing blank next week", async () => {
    window.localStorage.setItem(PPC_DASHBOARD_STORAGE_KEY, JSON.stringify({
      version: 1,
      reports: {
        "product-1:2026-08-19": { productId: "product-1", weekStart: "2026-08-19", previousWeekResult: "Keep the winning exact campaign." },
        "product-1:2026-08-26": { productId: "product-1", weekStart: "2026-08-26", previousWeekResult: "" },
      },
    }));

    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);

    expect(await screen.findByRole("heading", { name: "Glass Cleaner" })).toBeVisible();
    const previousSummary = screen.getByRole("region", { name: "Previous Week Summary" });
    expect(within(previousSummary).getByRole("region", { name: "Previous summary topic General Summary" })).toHaveTextContent("Keep the winning exact campaign.");
    expect(within(previousSummary).queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Carry-forward result and lessons" })).not.toBeInTheDocument();
  });

  it("shows the previous week's Good and Bad topics as read-only colored summary cards", async () => {
    window.localStorage.setItem(PPC_DASHBOARD_STORAGE_KEY, JSON.stringify({
      version: 1,
      reports: {
        "product-1:2026-08-19": {
          productId: "product-1", weekStart: "2026-08-19",
          summaryTopics: [
            { id: "good", title: "Good", body: "PPC orders increased." },
            { id: "bad", title: "Bad", body: "ACOS increased." },
          ],
        },
        "product-1:2026-08-26": { productId: "product-1", weekStart: "2026-08-26" },
      },
    }));

    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);

    const previousSummary = await screen.findByRole("region", { name: "Previous Week Summary" });
    expect(within(previousSummary).getByRole("region", { name: "Previous summary topic Good" })).toHaveTextContent("PPC orders increased.");
    expect(within(previousSummary).getByRole("region", { name: "Previous summary topic Bad" })).toHaveTextContent("ACOS increased.");
    expect(within(previousSummary).queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("shows only selected-month weeks, including their boundary overlap", async () => {
    render(<PpcPerformanceDashboard initialToday="2026-09-03" />);
    expect(await screen.findByRole("heading", { name: "Glass Cleaner" })).toBeVisible();

    const periods = within(screen.getByLabelText("Reporting periods")).getAllByRole("button");
    expect(periods[0]).toHaveTextContent("Sep 2 – 8, 2026");
    expect(periods[1]).toHaveTextContent("Aug 26 – Sep 1, 2026");
    expect(periods).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Choose reporting months, August & September 2026" })).toBeVisible();
    expect(screen.queryByText("August 19 to August 25")).not.toBeInTheDocument();
    expect(screen.queryByText("September 30 to October 6")).not.toBeInTheDocument();
  });

  it("confirms before hiding a Pipeline product from the weekly portfolio", async () => {
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    expect(await screen.findByRole("heading", { name: "Glass Cleaner" })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Product actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Enable product editing" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete Glass Cleaner" }));
    const warning = screen.getByRole("alertdialog", { name: "Remove Glass Cleaner?" });
    expect(within(warning).getByText(/remains unchanged in Product Pipeline/i)).toBeVisible();
    fireEvent.click(within(warning).getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Delete Glass Cleaner" })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Delete Glass Cleaner" }));
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "Remove Glass Cleaner?" })).getByRole("button", { name: "Delete product" }));
    expect(screen.queryByRole("button", { name: "Delete Glass Cleaner" })).not.toBeInTheDocument();
    const stored = JSON.parse(window.localStorage.getItem(PPC_DASHBOARD_CATALOG_STORAGE_KEY) || "{}");
    expect(stored.hiddenPipelineProductIds).toEqual(["product-1"]);
  });

  it("creates a tag and dashboard product, exposes identifier links, edits it, and deletes it", async () => {
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    expect(await screen.findByRole("heading", { name: "Glass Cleaner" })).toBeVisible();
    expect(screen.queryByText("Active", { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit Glass Cleaner" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Product actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Add tag" }));
    const tagDialog = screen.getByRole("dialog", { name: "Add tag" });
    fireEvent.change(within(tagDialog).getByRole("textbox", { name: "Tag name" }), { target: { value: "Launch group" } });
    fireEvent.click(within(tagDialog).getByRole("button", { name: "Add tag" }));
    expect(screen.getByRole("combobox", { name: "Filter products by tag" })).toHaveDisplayValue("Launch group");

    fireEvent.click(screen.getByRole("button", { name: "Product actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Add product" }));
    const productDialog = screen.getByRole("dialog", { name: "Add product" });
    fireEvent.change(within(productDialog).getByRole("textbox", { name: "Product name" }), { target: { value: "Glass Polish" } });
    fireEvent.change(within(productDialog).getByRole("textbox", { name: "ASIN" }), { target: { value: "b012345679" } });
    fireEvent.change(within(productDialog).getByRole("textbox", { name: "SKU" }), { target: { value: "POLISH-01" } });
    fireEvent.change(within(productDialog).getByLabelText(/Product image/i), { target: { files: [new File(["image"], "polish.png", { type: "image/png" })] } });
    expect(await within(productDialog).findByAltText("Product preview")).toBeVisible();
    expect(within(productDialog).getByRole("combobox", { name: "Tag" })).toHaveDisplayValue("Launch group");
    fireEvent.click(within(productDialog).getByRole("button", { name: "Add product" }));

    expect(await screen.findByRole("heading", { name: "Glass Polish" })).toBeVisible();
    expect(screen.getAllByAltText("Glass Polish product")).toHaveLength(1);
    expect(screen.queryByRole("link", { name: "Open ASIN B012345679 on Amazon" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open SKU POLISH-01 in Seller Central" })).not.toBeInTheDocument();
    const headerAsinLink = screen.getByRole("link", { name: "Open selected product ASIN B012345679 on Amazon" });
    const headerSkuLink = screen.getByRole("link", { name: "Open selected product SKU POLISH-01 in Seller Central" });
    expect(headerAsinLink).toHaveAttribute("href", "https://www.amazon.com/dp/B012345679");
    expect(headerSkuLink).toHaveAttribute("href", "https://sellercentral.amazon.com/myinventory/inventory?searchField=sku&searchTerm=POLISH-01");
    expect(headerAsinLink).toHaveAttribute("target", "_blank");
    expect(headerSkuLink).toHaveAttribute("rel", "noopener noreferrer");
    expect(headerAsinLink.parentElement?.nextElementSibling).toContainElement(headerSkuLink);
    expect(headerAsinLink.parentElement?.parentElement).not.toHaveTextContent("August 26 to September 1");
    expect(headerAsinLink.parentElement?.parentElement).not.toHaveTextContent("Week 35");
    const asinNavigation = screen.getByRole("navigation", { name: "Scale Insights analysis for ASIN B012345679" });
    expect(within(asinNavigation).getAllByRole("link")).toHaveLength(12);
    expect(within(within(asinNavigation).getByRole("group", { name: "Performance reports" })).getAllByRole("link").map(link => link.textContent)).toEqual(["Campaigns", "Keyword Targeting", "Product Targeting", "Search Terms"]);
    expect(within(within(asinNavigation).getByRole("group", { name: "Targeting reports" })).getAllByRole("link").map(link => link.textContent)).toEqual(["Ad Types", "Match Types", "Placements", "Main Keywords"]);
    expect(within(asinNavigation).getByRole("link", { name: "Campaigns" })).toHaveAttribute("href", "https://portal.scaleinsights.com/Ads/Performance/Campaigns/Index?from=2026-08-26&to=2026-09-01&asinList=B012345679");
    expect(within(asinNavigation).getByRole("link", { name: "Keyword Targeting" })).toHaveAttribute("href", "https://portal.scaleinsights.com/Ads/Performance/Keywords/Index?from=2026-08-26&to=2026-09-01&asinList=B012345679");
    expect(within(asinNavigation).getByRole("link", { name: "Product Targeting" })).toHaveAttribute("href", "https://portal.scaleinsights.com/Ads/Performance/ProductAds/Index?from=2026-08-26&to=2026-09-01&asinList=B012345679");
    expect(within(asinNavigation).getByRole("link", { name: "Search Terms" })).toHaveAttribute("href", "https://portal.scaleinsights.com/Ads/SearchTerms/Index?from=2026-08-26&to=2026-09-01&asinList=B012345679");
    expect(within(asinNavigation).getByRole("link", { name: "Match Types" })).toHaveAttribute("href", "https://portal.scaleinsights.com/Ads/Performance/MatchTypes/Index?from=2026-08-26&to=2026-09-01&asinList=B012345679");
    expect(within(asinNavigation).getByRole("link", { name: "Placements" })).toHaveAttribute("href", "https://portal.scaleinsights.com/Ads/Performance/Placements/Index?from=2026-08-26&to=2026-09-01&asinList=B012345679");
    expect(within(asinNavigation).getByRole("link", { name: "Ad Types" })).toHaveAttribute("href", "https://portal.scaleinsights.com/Ads/Performance/AdTypes/Index?from=2026-08-26&to=2026-09-01&asinList=B012345679");
    expect(within(asinNavigation).getByRole("link", { name: "Main Keywords" })).toHaveAttribute("href", "https://portal.scaleinsights.com/Ads/MainKeywords/Index?from=2026-08-26&to=2026-09-01&asinList=B012345679");
    expect(within(asinNavigation).getByRole("link", { name: "Daily Performance" })).toHaveAttribute("href", "https://portal.scaleinsights.com/Sales/SalesTrend?cycles=7&daysPerCycle=1&to=2026-09-01&asinList=B012345679");
    expect(within(asinNavigation).getByRole("link", { name: "Weekly Performance" })).toHaveAttribute("href", "https://portal.scaleinsights.com/Sales/SalesTrend?cycles=7&daysPerCycle=7&to=2026-09-01&asinList=B012345679");
    expect(within(asinNavigation).getByRole("link", { name: "Monthly Performance" })).toHaveAttribute("href", "https://portal.scaleinsights.com/Sales/SalesTrend?cycles=7&daysPerCycle=30&to=2026-09-01&asinList=B012345679");
    expect(within(asinNavigation).getByRole("link", { name: "Day Parting" })).toHaveAttribute("href", "https://portal.scaleinsights.com/Sales/DayParting?weeks=4&to=2026-09-01&asinList=B012345679");
    const trendNavigation = within(asinNavigation).getByRole("group", { name: "Trend reports" });
    expect(within(trendNavigation).getAllByRole("link").map(link => link.textContent)).toEqual(["Daily Performance", "Weekly Performance", "Monthly Performance", "Day Parting"]);
    for (const link of within(asinNavigation).getAllByRole("link")) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
    expect(screen.getAllByText("Launch group").length).toBeGreaterThan(1);

    const productActions = screen.getByRole("button", { name: "Product actions" });
    fireEvent.click(productActions);
    fireEvent.click(screen.getByRole("button", { name: "Enable product editing" }));
    expect(productActions).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(productActions);
    expect(screen.getByRole("button", { name: "Exit product editing" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(productActions);
    fireEvent.click(screen.getByRole("button", { name: "Edit Glass Polish" }));
    const editDialog = screen.getByRole("dialog", { name: "Edit product" });
    fireEvent.change(within(editDialog).getByRole("textbox", { name: "Product name" }), { target: { value: "Glass Polish Pro" } });
    fireEvent.click(within(editDialog).getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("heading", { name: "Glass Polish Pro" })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Delete Glass Polish Pro" }));
    const deleteDialog = screen.getByRole("alertdialog", { name: "Remove Glass Polish Pro?" });
    fireEvent.click(within(deleteDialog).getByRole("button", { name: "Delete product" }));
    expect(screen.queryByRole("button", { name: "Edit Glass Polish Pro" })).not.toBeInTheDocument();

    const stored = JSON.parse(window.localStorage.getItem(PPC_DASHBOARD_CATALOG_STORAGE_KEY) || "{}");
    expect(stored.tags).toEqual([expect.objectContaining({ name: "Launch group" })]);
    expect(stored.customProducts).toEqual([]);
  });
it("refreshes every product at once so switching products needs no new Scale Insights request", async () => {
    const metricsCalls: string[] = [];
    vi.mocked(fetch).mockImplementation(async input => {
      const url = String(input);
      if (!url.includes("/api/dashboard/performance?")) return { ok: true, status: 200, json: async () => ({ products: [
        { id: "product-1", name: "Glass Cleaner", asin: "B012345678", sku: "GC-01", stageId: "launch", status: "Active" },
        { id: "product-2", name: "Lead Nippers", asin: "B012345679", sku: "LN-01", stageId: "launch", status: "Active" },
      ] }) } as Response;
      metricsCalls.push(url);
      const params = new URL(url, "http://localhost").searchParams;
      const asin = params.get("asin")!, startDate = params.get("weekStart")!;
      return { ok: true, status: 200, json: async () => ({ performance: {
        metricsRevision: 4, asin, country: "US", startDate, endDate: addDaysIso(startDate, 6), currency: "USD",
        metrics: { spend: asin === "B012345679" ? 20 : 81.75, ppcSales: 481.75, ppcOrders: 23, ppcClicks: 48, ppcImpressions: 1200, ppcUnits: 31, totalUnits: 59, totalSales: 1317.35, totalOrders: 59, totalSessions: 122 },
        freshness: { adsDataAsOf: "ads", salesDataAsOf: "sales", salesDataThrough: startDate }, warnings: [],
      } }) } as Response;
    });
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    await screen.findByRole("table", { name: "Six-week performance" });
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(metricsCalls).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Refresh Scale Insights data for all products" }));
    expect(await screen.findByText("All 2 products refreshed.")).toBeVisible();
    expect(metricsCalls.filter(url => url.includes("B012345679"))).toHaveLength(6);
    expect(metricsCalls.filter(url => url.includes("B012345678"))).toHaveLength(6);

    const callsBeforeSwitch = metricsCalls.length;
    const productsPanel = screen.getByRole("heading", { name: "Products" }).closest("aside")!;
    fireEvent.click(within(productsPanel).getByRole("button", { name: /Lead Nippers/ }));
    expect(await screen.findByRole("heading", { name: "Lead Nippers" })).toBeVisible();
    await waitFor(() => expect(within(screen.getByRole("table", { name: "Six-week performance" })).getByRole("row", { name: /Spend/ })).toHaveTextContent("$20"));
    expect(metricsCalls).toHaveLength(callsBeforeSwitch);
  });
  it("imports a week for every product from the two CSV exports without Scale Insights requests", async () => {
    const metricsCalls: string[] = [];
    vi.mocked(fetch).mockImplementation(async input => {
      const url = String(input);
      if (!url.includes("/api/dashboard/performance?")) return { ok: true, status: 200, json: async () => ({ products: [
        { id: "product-1", name: "Glass Cleaner", asin: "B012345678", sku: "GC-01", stageId: "launch", status: "Active" },
        { id: "product-2", name: "Lead Nippers", asin: "B012345679", sku: "LN-01", stageId: "launch", status: "Active" },
      ] }) } as Response;
      metricsCalls.push(url);
      return { ok: false, status: 502, json: async () => ({ error: "Scale Insights request limit reached." }) } as Response;
    });
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    await screen.findByRole("table", { name: "Six-week performance" });
    const csv = (name: string, text: string) => { const file = new File([text], name, { type: "text/csv" }); Object.defineProperty(file, "text", { value: async () => text }); return file; };
    const ads = csv("ProductStats.csv", "Type,ASIN,Impressions,Clicks,Orders,Units,Sales,Spent\nProducts,B012345679,900,30,4,4,120.00,33.50\nDisplay,B012345679,100,2,,,,1.50");
    const business = csv("BusinessReport.csv", "(Parent) ASIN,(Child) ASIN,Sessions - Total,Units Ordered,Ordered Product Sales,Total Order Items\nB012345679,B012345679,80,9,\"$1,250.00\",9");
    const choose = async (dialog: HTMLElement, slot: "PPC Report" | "Business Report", file: File) => {
      const input = within(dialog).getByLabelText(`Choose ${slot} CSV`);
      fireEvent.change(input, { target: { files: [file] } });
      await waitFor(() => expect(input.closest("label")).toHaveTextContent(file.name));
    };
    fireEvent.click(screen.getByRole("button", { name: "Import week from CSV files" }));
    let dialog = screen.getByRole("dialog", { name: "Import week from CSV" });
    expect(within(dialog).getByText("No uploads yet.")).toBeVisible();
    // A file in the wrong section is refused.
    fireEvent.change(within(dialog).getByLabelText("Choose PPC Report CSV"), { target: { files: [business] } });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("BusinessReport.csv is not a PPC Report export.");
    expect(within(dialog).getByRole("button", { name: "Import" })).toBeDisabled();
    await choose(dialog, "PPC Report", ads);
    await choose(dialog, "Business Report", business);
    fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
    expect(await within(dialog).findByText(/^Completed: 1 products updated for August 26 to September 1\. 1 not in the files kept their data\./)).toBeVisible();
    expect(within(dialog).getByRole("progressbar", { name: "Import progress" })).toHaveAttribute("aria-valuenow", "100");
    expect(within(dialog).getByRole("table")).toHaveTextContent("ProductStats.csv, BusinessReport.csv");
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: "Import week from CSV files" }));
    dialog = screen.getByRole("dialog", { name: "Import week from CSV" });
    // Each box names the file behind the saved numbers, instead of looking empty.
    expect(within(dialog).getByRole("region", { name: "PPC Report" })).toHaveTextContent(/ProductStats\.csvUploaded .+ · 1 products.*Replace file.*Delete/);
    expect(within(dialog).getByRole("region", { name: "Business Report" })).toHaveTextContent(/BusinessReport\.csvUploaded .+ · 1 products.*Replace file.*Delete/);
    expect(within(dialog).getByRole("region", { name: "SB Report" })).toHaveTextContent(/Choose file$/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Close import" }));

    const productsPanel = screen.getByRole("heading", { name: "Products" }).closest("aside")!;
    fireEvent.click(within(productsPanel).getByRole("button", { name: /Lead Nippers/ }));
    await waitFor(() => expect(within(screen.getByRole("table", { name: "Six-week performance" })).getByRole("row", { name: /Spend/ })).toHaveTextContent("$35"));
    expect(within(screen.getByRole("table", { name: "Six-week performance" })).getByRole("row", { name: /Total Sales/ })).toHaveTextContent("$1,250");
    expect(metricsCalls.filter(url => url.includes("asin=B012345679") && url.includes("weekStart=2026-08-26"))).toHaveLength(0);

    // Re-importing the same week replaces the saved numbers instead of adding to them.
    fireEvent.click(screen.getByRole("button", { name: "Import week from CSV files" }));
    dialog = screen.getByRole("dialog", { name: "Import week from CSV" });
    await choose(dialog, "PPC Report", csv("ProductStats.csv", "Type,ASIN,Impressions,Clicks,Orders,Units,Sales,Spent\nProducts,B012345679,500,10,2,2,60.00,10.00"));
    await choose(dialog, "Business Report", csv("BusinessReport.csv", "(Parent) ASIN,(Child) ASIN,Sessions - Total,Units Ordered,Ordered Product Sales,Total Order Items\nB012345679,B012345679,40,3,\"$300.00\",3"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
    await within(dialog).findByText(/^Completed: 1 products updated/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(within(screen.getByRole("table", { name: "Six-week performance" })).getByRole("row", { name: /Spend/ })).toHaveTextContent("$10"));
    expect(within(screen.getByRole("table", { name: "Six-week performance" })).getByRole("row", { name: /Total Sales/ })).toHaveTextContent("$300");
    expect(within(screen.getByRole("table", { name: "Six-week performance" })).getByRole("row", { name: /Total Sales/ })).not.toHaveTextContent("$1,550");

    // Files can be applied to another week without touching the selected one.
    fireEvent.click(screen.getByRole("button", { name: "Import week from CSV files" }));
    dialog = screen.getByRole("dialog", { name: "Import week from CSV" });
    expect(within(dialog).getByLabelText("Apply to week")).toHaveValue("2026-08-26");
    fireEvent.change(within(dialog).getByLabelText("Apply to week"), { target: { value: "2026-08-19" } });
    expect(within(dialog).queryByText("Replace file")).toBeNull();
    await choose(dialog, "PPC Report", csv("ProductStats.csv", "Type,ASIN,Impressions,Clicks,Orders,Units,Sales,Spent\nProducts,B012345679,500,10,2,2,80.00,77.00"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
    expect(await within(dialog).findByText(/^Completed: 1 products updated for August 19 to August 25\./)).toBeVisible();
    const cache = JSON.parse(localStorage.getItem(PPC_PERFORMANCE_CACHE_KEY)!).entries;
    expect(cache["US:B012345679:2026-08-19"].metrics.spend).toBe(77);
    expect(cache["US:B012345679:2026-08-26"].metrics.spend).toBe(10);
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));

    // Week cards tint sales tiles against the previous week: PPC Sales $60 < $80 (down), T-Sales $300 > $0 (up).
    const period = screen.getByRole("button", { name: /August 26 to September 1 reporting period/ });
    await waitFor(() => expect(within(period).getByText("PPC Sales").parentElement).toHaveAttribute("data-trend", "down"));
    expect(within(period).getByText("T-Sales").parentElement).toHaveAttribute("data-trend", "up");
    expect(within(period).getByText("Spend").parentElement).not.toHaveAttribute("data-trend");
  });

  it("opens goals, action items and the summary as slide panels from the header buttons", async () => {
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    expect(await screen.findByRole("heading", { name: "Glass Cleaner" })).toBeVisible();
    const openers = screen.getAllByRole("button").filter(button => button.getAttribute("aria-haspopup") === "dialog");
    expect(openers.map(button => button.textContent)).toEqual(["Goals0", "Action items0", "Summary", "STR", "Targets", "Untargeted", "Campaigns"]);
    // On laptop-size screens the first three fold into a three-dot menu that closes after a choice, Escape or a click elsewhere.
    const dots = screen.getByRole("button", { name: "Goals, action items and summary" });
    const menu = document.getElementById(dots.getAttribute("aria-controls")!)!;
    expect(within(menu).getAllByRole("button")).toEqual(openers.slice(0, 3));
    for (const close of [() => fireEvent.click(openers[0]), () => fireEvent.keyDown(window, { key: "Escape" }), () => fireEvent.pointerDown(document.body)]) {
      fireEvent.click(dots);
      expect(dots).toHaveAttribute("aria-expanded", "true");
      expect(menu).toHaveAttribute("data-open", "true");
      close();
      expect(dots).toHaveAttribute("aria-expanded", "false");
      fireEvent.keyDown(window, { key: "Escape" });
    }
    for (const [index, name] of ["Strategic Goals", "Action Items", "Weekly Summary"].entries()) {
      const panel = screen.getByRole("dialog", { name });
      expect(panel.className).toMatch(/planningPopupHidden/);
      fireEvent.click(openers[index]);
      expect(panel.className).toMatch(/planningPopupBackdrop/);
      fireEvent.keyDown(window, { key: "Escape" });
      expect(panel.className).toMatch(/planningPopupHidden/);
      fireEvent.click(openers[index]);
      fireEvent.click(within(panel).getByRole("button", { name: `Close ${name}` }));
      expect(panel.className).toMatch(/planningPopupHidden/);
      fireEvent.click(openers[index]);
      fireEvent.mouseDown(panel);
      expect(panel.className).toMatch(/planningPopupHidden/);
    }
  });

  it("turns ticked search terms into an Amazon bulk file", async () => {
    // jsdom has no modal dialogs.
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event("close")); };
    const files: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation(file => { files.push(file as Blob); return "blob:bulk"; });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const original = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (!String(input).includes("/api/dashboard/term-history?")) return original(input, init);
      const slices = termHistorySlices("2026-08-27", new URL(String(input), "http://localhost").searchParams.get("part") as "totals");
      const days = (value: number) => slices.map(() => value);
      return { ok: true, status: 200, json: async () => ({ history: { slices, currency: "USD", dataAsOf: "", targeting: {}, rows: ["hobby came", "b00hcmgoqs", "lead came"].map((name, index) => ({ id: name, name, detail: "", spend: days(9 - index), sales: days(20), orders: days(1), clicks: days(6), impressions: days(50), sources: [{ adType: "SP", campaignId: "11", campaign: "Auto", adGroupId: String(20 + index), adGroup: "Group", keyword: false, spend: days(9 - index), orders: days(index), clicks: days(6) }] })) } }) } as Response;
    });
    // Another day than the test below: loaded history is kept per product and day.
    render(<PpcPerformanceDashboard initialToday="2026-08-29" />);
    fireEvent.click(await screen.findByRole("button", { name: "STR" }));
    const panel = screen.getByRole("dialog", { name: "Search Terms" });
    fireEvent.click(await within(panel).findByRole("checkbox", { name: "Select hobby came" }));
    fireEvent.change(within(panel).getByRole("combobox", { name: "Show" }), { target: { value: "ASINs" } });
    // The header box ticks the rows shown only, and a filter keeps earlier ticks.
    fireEvent.click(within(panel).getByRole("checkbox", { name: "Select all search terms shown" }));
    expect(within(panel).getByText("2 selected").parentElement).toHaveTextContent("2 selected · 1 not shown here");
    fireEvent.click(within(panel).getByRole("button", { name: "Create campaign" }));

    const form = screen.getByRole("dialog", { name: "Create campaigns" });
    expect(form).toHaveTextContent("This product's SKU on the dashboard: GC-01");
    const button = within(form).getByRole("button", { name: "Download bulk file" });
    expect(button).toBeDisabled();
    expect(within(form).getByRole("alert")).toHaveTextContent("Type the SKU to advertise.");
    fireEvent.change(within(form).getByLabelText(/^SKUs to advertise/), { target: { value: "GC-01" } });
    expect(form).toHaveTextContent("2 campaigns from 2 keywords");
    // The portfolio list comes from an Amazon bulk file and is kept for the next time.
    const portfolio = within(form).getByRole("combobox", { name: /^Portfolio/ });
    expect(portfolio).toBeDisabled();
    const source = new Workbook();
    source.addWorksheet("Portfolios").addRows([["Product", "Entity", "Operation", "Portfolio ID", "Portfolio Name", "State (Informational only)"], ["Portfolios", "Portfolio", "", "237343413172486", "5/64 - Round U", "enabled"], ["Portfolios", "Portfolio", "", "111", "Old", "archived"], ["Portfolios", "Portfolio", "", "176116345869443", "Lead Vise", "enabled"]]);
    source.addWorksheet("Sponsored Products Campaigns").addRows([["Product", "Entity", "Campaign ID", "Campaign Name", "Impressions", "Clicks", "Spend", "Sales", "Orders"], ["Sponsored Products", "Campaign", "1", "Test", 10, 1, 1, 2, 1]]);
    const bulkBytes = new Uint8Array(await source.xlsx.writeBuffer() as ArrayBuffer).buffer, bulkFile = new File([bulkBytes], "bulk.xlsx");
    Object.defineProperty(bulkFile, "arrayBuffer", { value: async () => bulkBytes });
    fireEvent.change(within(form).getByLabelText("Amazon bulk file with portfolios"), { target: { files: [bulkFile] } });
    await waitFor(() => expect(portfolio).toBeEnabled());
    expect(within(portfolio).getAllByRole("option").map(option => option.textContent)).toEqual(["No portfolio", "5/64 - Round U", "Lead Vise"]);
    expect(localStorage.getItem("glassco.ppcPortfolios.v1")).toContain("237343413172486");
    fireEvent.change(portfolio, { target: { value: "237343413172486" } });
    fireEvent.click(button);
    await waitFor(() => expect(download).toHaveBeenCalled());
    const buffer = await new Promise<ArrayBuffer>(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result as ArrayBuffer); reader.readAsArrayBuffer(files[0]); });
    const workbook = new Workbook();
    await workbook.xlsx.load(buffer);
    const sheet = workbook.getWorksheet("Sponsored Products Campaigns")!;
    const column = (header: string) => { const at = (sheet.getRow(1).values as string[]).indexOf(header); return (sheet.getColumn(at).values as string[]).slice(2).filter(Boolean); };
    expect(column("Keyword Text")).toEqual(["hobby came"]);
    expect(column("Product Targeting Expression")).toEqual(['asin="B00HCMGOQS"']);
    expect(column("SKU")).toEqual(["GC-01", "GC-01"]);
    expect(column("Portfolio ID")).toEqual(["237343413172486", "237343413172486"]);

    // Escape in the form must not close the panel behind it.
    fireEvent.keyDown(form, { key: "Escape" });
    expect(panel).toBeInTheDocument();
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Create campaigns" })).toBeNull();
    // The same ticks can be negated in the ad groups they came from.
    fireEvent.click(within(panel).getByRole("button", { name: "Negate" }));
    const negate = screen.getByRole("dialog", { name: "Negate search terms" });
    expect(negate).toHaveTextContent("2 negatives ready");
    expect(within(negate).getByRole("alert")).toHaveTextContent("1 of these had orders");
    fireEvent.click(within(negate).getByRole("checkbox", { name: /^Negate b00hcmgoqs in Auto/ }));
    expect(within(negate).queryByRole("alert")).toBeNull();
    fireEvent.click(within(negate).getByRole("button", { name: "Download bulk file" }));
    await waitFor(() => expect(files).toHaveLength(2));
    fireEvent.click(within(negate).getByRole("button", { name: "Cancel" }));
    // The downloaded terms count as targeted in every date range, also after reopening the panel.
    const created = { name: /^Campaign file made Aug 29/ };
    expect(within(panel).getAllByRole("img", created)).toHaveLength(1);
    fireEvent.change(within(panel).getByRole("combobox", { name: "Show" }), { target: { value: "All" } });
    for (const days of ["60", "90", "30"]) {
      fireEvent.change(within(panel).getByRole("combobox", { name: "Date range" }), { target: { value: days } });
      fireEvent.change(within(panel).getByRole("combobox", { name: "Targeting" }), { target: { value: "Targeted" } });
      expect(within(panel).getAllByRole("rowheader").map(cell => cell.textContent)).toEqual(["hobby came", "b00hcmgoqs"]);
    }
    expect(JSON.parse(localStorage.getItem("glassco.ppcCreatedTargets.v1")!)).toEqual({ B012345678: { "hobby came": "2026-08-29", b00hcmgoqs: "2026-08-29" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Remove blue check" }));
    expect(within(panel).queryAllByRole("rowheader")).toHaveLength(0);
    fireEvent.change(within(panel).getByRole("combobox", { name: "Targeting" }), { target: { value: "All" } });

    // A saved performance rule is used at once and stays on when the panel is opened again.
    const rulePicker = () => screen.getByRole("combobox", { name: "Search term rule" });
    expect(rulePicker()).toBeDisabled();
    fireEvent.click(within(panel).getByRole("button", { name: "Search term rules" }));
    const rules = screen.getByRole("dialog", { name: "Search term rules" });
    fireEvent.change(within(rules).getByLabelText("Rule name"), { target: { value: "Spend up to 8" } });
    fireEvent.click(within(rules).getByRole("button", { name: "Save rules" }));
    expect(within(rules).getByRole("alert")).toHaveTextContent("fill at least one");
    fireEvent.change(within(rules).getByLabelText("Spend ($) max"), { target: { value: "8" } });
    fireEvent.click(within(rules).getByRole("button", { name: "Save rules" }));
    expect(screen.queryByRole("dialog", { name: "Search term rules" })).toBeNull();
    // Saved rules open collapsed with their limits in view.
    fireEvent.click(within(panel).getByRole("button", { name: "Search term rules" }));
    const savedRule = screen.getByRole("button", { name: /Spend up to 8.*≤ 8/ });
    expect(screen.queryByLabelText("Rule name")).toBeNull();
    fireEvent.click(savedRule);
    expect(screen.getByLabelText("Rule name")).toHaveValue("Spend up to 8");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    const shown = () => screen.getAllByRole("rowheader").filter(cell => panel.contains(cell) || cell.closest("[aria-label='Search Terms']")).map(cell => cell.textContent);
    expect(shown()).toEqual(["b00hcmgoqs", "lead came"]);
    fireEvent.click(within(panel).getByRole("button", { name: "Close Search Terms" }));
    fireEvent.click(screen.getByRole("button", { name: "STR" }));
    await waitFor(() => expect(shown()).toEqual(["b00hcmgoqs", "lead came"]));
    fireEvent.change(rulePicker(), { target: { value: "" } });
    expect(shown()).toHaveLength(3);
    expect(screen.queryByRole("button", { name: "Create campaign" })).toBeNull();
    vi.restoreAllMocks();
  });

  it("opens search terms from the six-week table and charts the clicked metric for 30, 60 or 90 days", async () => {
    // Values are per day; a totals range covers 30 days.
    const historyFor = (input: unknown, rows: { spend: number; sales: number; id: string; detail?: string; campaign?: string; campaignUrl?: string }[]) => {
      const part = new URL(String(input), "http://localhost").searchParams.get("part")!;
      if (part === "targeting") return { ok: true, status: 200, json: async () => ({ history: { slices: [], rows: [], targeting: { "big term": ["broad", "exact"], b00hcmgoqs: [] } } }) } as Response;
      const slices = termHistorySlices("2026-08-27", part as "totals"), scale = part === "totals" ? 30 : 1;
      return { ok: true, status: 200, json: async () => ({ history: { slices, currency: "USD", dataAsOf: "", rows: rows.map(({ id, detail = "", spend, sales, ...campaign }) => ({ id, name: id, detail, ...campaign, spend: slices.map(() => spend * scale), sales: slices.map(() => sales * scale), orders: slices.map(() => scale), clicks: slices.map(() => scale * 2), impressions: detail.startsWith("auto") ? null : slices.map(() => scale * 100) })) } }) } as Response;
    };
    const original = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => String(input).includes("/api/dashboard/term-history?")
      ? historyFor(input, [{ id: "small term", spend: 1, sales: 4 }, { id: "big term", spend: 10, sales: 40 }, { id: "b00hcmgoqs", spend: 5, sales: 0 }])
      : original(input, init));
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    fireEvent.click(await screen.findByRole("button", { name: "STR" }));
    const panel = screen.getByRole("dialog", { name: "Search Terms" });
    expect((await within(panel).findAllByRole("rowheader")).map(cell => cell.textContent)).toEqual(["big term", "b00hcmgoqs", "small term"]);
    expect(await within(panel).findAllByRole("img", { name: /^Sales last 7 days/ })).toHaveLength(3);
    expect(within(panel).getByRole("img", { name: "Sales last 7 days $280.00, previous 7 days $280.00" })).toBeVisible();
    const bigRow = within(panel).getByRole("button", { name: "big term" }).closest("tr")!;
    expect(await within(bigRow).findByRole("img", { name: "Targeted as broad, exact" })).toBeVisible();
    expect(within(panel).getAllByRole("img", { name: "Not targeted" })).toHaveLength(1);
    fireEvent.change(within(panel).getByRole("combobox", { name: "Targeting" }), { target: { value: "Targeted" } });
    expect(within(panel).getAllByRole("rowheader").map(cell => cell.textContent)).toEqual(["big term"]);
    fireEvent.change(within(panel).getByRole("combobox", { name: "Targeting" }), { target: { value: "Not targeted" } });
    expect(within(panel).getAllByRole("rowheader").map(cell => cell.textContent)).toEqual(["b00hcmgoqs"]);
    fireEvent.change(within(panel).getByRole("combobox", { name: "Show" }), { target: { value: "Search terms" } });
    expect(within(panel).getByText(/No rows under “Search terms” and “Not targeted”/)).toBeVisible();
    fireEvent.change(within(panel).getByRole("combobox", { name: "Show" }), { target: { value: "All" } });
    fireEvent.change(within(panel).getByRole("combobox", { name: "Targeting" }), { target: { value: "All" } });
    expect(within(panel).getAllByRole("rowheader")).toHaveLength(3);
    const amazon = within(panel).getByRole("link", { name: "Open big term on Amazon" });
    expect(amazon).toHaveAttribute("href", "https://www.amazon.com/s?k=big+term");
    expect(amazon).toHaveAttribute("target", "_blank");
    expect(within(panel).getByRole("link", { name: "Open b00hcmgoqs on Amazon" })).toHaveAttribute("href", "https://www.amazon.com/dp/B00HCMGOQS");
    const names = () => within(panel).getAllByRole("rowheader").map(cell => cell.textContent);
    fireEvent.click(within(panel).getByRole("button", { name: "Spend" }));
    expect(names()).toEqual(["small term", "b00hcmgoqs", "big term"]);
    fireEvent.click(within(panel).getByRole("button", { name: "ACOS" }));
    expect(names().at(-1)).toBe("b00hcmgoqs");
    fireEvent.change(within(panel).getByRole("combobox", { name: "Show" }), { target: { value: "ASINs" } });
    expect(names()).toEqual(["b00hcmgoqs"]);
    fireEvent.change(within(panel).getByRole("combobox", { name: "Show" }), { target: { value: "Search terms" } });
    expect(names()).not.toContain("b00hcmgoqs");
    fireEvent.click(within(panel).getByRole("button", { name: "big term" }));
    const popup = screen.getByRole("dialog", { name: "Performance history for big term" });
    expect((await within(popup).findByRole("group", { name: "Daily Spend and Sales history for big term, last 30 days" })).querySelectorAll("path")).toHaveLength(2);
    fireEvent.click(within(popup).getByRole("button", { name: "Impressions3,000" }));
    fireEvent.click(within(popup).getByRole("button", { name: "Clicks60" }));
    // The fourth metric replaces Spend, the first one picked. Impressions are bars, the others lines.
    const compared = within(popup).getByRole("group", { name: "Daily Sales and Impressions and Clicks history for big term, last 30 days" });
    expect(compared.querySelectorAll("path")).toHaveLength(2);
    expect(compared.querySelectorAll("[data-bars=impressions] rect")).toHaveLength(30);
    fireEvent.click(within(popup).getByRole("button", { name: "Impressions3,000" }));
    fireEvent.click(within(popup).getByRole("button", { name: "Clicks60" }));
    fireEvent.click(within(popup).getByRole("button", { name: "Sales$1,200.00" }));
    expect(within(popup).getByRole("button", { name: "Sales$1,200.00" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(popup).getByRole("button", { name: "60 Days" }));
    expect((await within(popup).findByRole("group", { name: "Daily Sales history for big term, last 60 days" })).querySelectorAll("rect")).toHaveLength(60);
    fireEvent.click(within(popup).getByRole("button", { name: "Weekly" }));
    expect((await within(popup).findByRole("group", { name: "Weekly Sales history for big term, last 60 days" })).querySelectorAll("rect")).toHaveLength(10);
    fireEvent.click(within(popup).getByRole("button", { name: "Daily" }));
    fireEvent.click(within(popup).getByRole("button", { name: "30 Days" }));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Performance history for big term" })).toBeNull();
    expect(panel).toBeVisible();
    expect(within(panel).getAllByRole("columnheader").map(cell => cell.textContent)).toEqual(["Search term", "Sales trend", "Spend", "Sales", "Orders", "ACOS"]);
    fireEvent.click(within(panel).getByRole("button", { name: "Spend $300.00, show history for big term" }));
    expect((await within(panel).findByRole("group", { name: "Daily Spend history for big term, last 30 days" })).querySelectorAll("rect")).toHaveLength(30);
    fireEvent.change(within(panel).getByRole("combobox", { name: "Date range" }), { target: { value: "60" } });
    expect(within(panel).getByRole("button", { name: "Spend $600.00, show history for big term" })).toBeVisible();
    expect((await within(panel).findByRole("group", { name: "Daily Spend history for big term, last 60 days" })).querySelectorAll("rect")).toHaveLength(60);
    expect(vi.mocked(fetch).mock.calls.filter(([input]) => String(input).includes("/term-history?"))).toHaveLength(4);
    fireEvent.change(within(panel).getByRole("combobox", { name: "Date range" }), { target: { value: "90" } });
    expect(within(panel).getByRole("button", { name: "Spend $900.00, show history for big term" })).toBeVisible();
    expect((await within(panel).findByRole("group", { name: "Daily Spend history for big term, last 90 days" })).querySelectorAll("rect")).toHaveLength(90);
    expect(vi.mocked(fetch).mock.calls.filter(([input]) => String(input).includes("/term-history?"))).toHaveLength(5);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Search Terms" })).toBeNull();

    vi.mocked(fetch).mockImplementation(async input => historyFor(input, [{ id: "+window+putty", detail: "broad", campaign: "K", campaignUrl: "https://advertising.amazon.com/cm/sp/campaigns/1/ad-groups", spend: 3, sales: 9 }, { id: "loose-match", detail: "auto · T", spend: 2, sales: 9 }, { id: "B00HCMGOQS", detail: "product · T", spend: 1, sales: 9 }]));
    fireEvent.click(screen.getByRole("button", { name: "Targets" }));
    expect(await screen.findByRole("button", { name: "Copy target +window+putty" })).toBeVisible();
    const targets = screen.getByRole("dialog", { name: "Targets" });
    expect(await within(targets).findAllByRole("rowheader")).toHaveLength(3);
    expect(within(targets).getAllByRole("link").map(link => link.getAttribute("href"))).toEqual(["https://www.amazon.com/s?k=window+putty", "https://advertising.amazon.com/cm/sp/campaigns/1/ad-groups", "https://www.amazon.com/dp/B00HCMGOQS"]);
    for (const [filter, name] of [["Keywords", "+window+putty"], ["ASINs", "B00HCMGOQS"], ["Auto & other", "loose-match"]]) {
      fireEvent.change(within(targets).getByRole("combobox", { name: "Show" }), { target: { value: filter } });
      expect(within(targets).getAllByRole("rowheader")).toHaveLength(1);
      expect(within(targets).getByRole("button", { name })).toBeVisible();
    }
    fireEvent.click(within(targets).getByRole("button", { name: "loose-match" }));
    expect(within(screen.getByRole("dialog", { name: "Performance history for loose-match" })).getByRole("button", { name: "Impressions—" })).toBeDisabled();
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.keyDown(window, { key: "Escape" });

    vi.mocked(fetch).mockImplementation(async input => historyFor(input, [{ id: "Auto campaign", detail: "Sponsored Products", campaignUrl: "https://advertising.amazon.com/cm/sp/campaigns/1/ad-groups", spend: 3, sales: 9 }, { id: "Display campaign", detail: "Sponsored Display", spend: 2, sales: 9 }]));
    fireEvent.click(screen.getByRole("button", { name: "Campaigns" }));
    const campaigns = screen.getByRole("dialog", { name: "Campaigns" });
    expect(await within(campaigns).findAllByRole("rowheader")).toHaveLength(2);
    expect(within(campaigns).getByRole("link", { name: "Open Auto campaign on Amazon" })).toHaveAttribute("href", "https://advertising.amazon.com/cm/sp/campaigns/1/ad-groups");
    fireEvent.change(within(campaigns).getByRole("combobox", { name: "Show" }), { target: { value: "Sponsored Display" } });
    expect(within(campaigns).getAllByRole("rowheader")).toHaveLength(1);
  });

  it("imports the Amazon bulk file as the PPC report and says when its ad sales are not final", async () => {
    vi.mocked(fetch).mockImplementation(async input => String(input).includes("/api/dashboard/performance?")
      ? { ok: false, status: 502, json: async () => ({ error: "Scale Insights request limit reached." }) } as Response
      : { ok: true, status: 200, json: async () => ({ products: [
        { id: "product-1", name: "Glass Cleaner", asin: "B012345678", sku: "GC-01", stageId: "launch", status: "Active" },
        { id: "product-2", name: "Lead Nippers", asin: "B012345679", sku: "LN-01", stageId: "launch", status: "Active" },
      ] }) } as Response);
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    await screen.findByRole("table", { name: "Six-week performance" });

    // Amazon repeats performance at every level of a bulk workbook; only Product Ad rows carry the ASIN.
    const header = ["Product", "Entity", "Campaign ID", "Campaign Name (Informational only)", "SKU", "ASIN (Informational only)", "Impressions", "Clicks", "Spend", "Sales", "Orders", "Units"];
    const workbook = new Workbook();
    workbook.addWorksheet("Sponsored Products Campaigns").addRows([header,
      ["Sponsored Products", "Campaign", "1", "Nippers - Exact", "", "", 900, 30, 33.5, 120, 4, 5],
      ["Sponsored Products", "Product Ad", "1", "Nippers - Exact", "LN-01", "B012345679", 900, 30, 33.5, 120, 4, 5],
      ["Sponsored Products", "Keyword", "1", "Nippers - Exact", "", "", 900, 30, 33.5, 120, 4, 5],
      ["Sponsored Products", "Product Ad", "2", "Another product", "XX-01", "B099999999", 50, 5, 9, 0, 0, 0],
    ]);
    workbook.addWorksheet("Sponsored Display Campaigns").addRows([header,
      ["Sponsored Display", "Product Ad", "3", "Nippers - Display", "LN-01", "B012345679", 100, 2, 1.5, 0, 0, 0],
    ]);
    workbook.addWorksheet("SP Search Term Report").addRows([
      ["Product", "Campaign ID", "Campaign Name (Informational only)", "Match Type", "Customer Search Term", "Impressions", "Clicks", "Spend", "Sales", "Orders", "Units"],
      ["Sponsored Products", "1", "Nippers - Exact", "Broad", "lead nippers", 400, 20, 20.5, 90, 3, 4],
      ["Sponsored Products", "1", "Nippers - Exact", "Broad", "no sale", 400, 10, 13, 0, 0, 0],
    ]);
    const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
    // Stamp the workbook as generated on Aug 29, 2026 at 10:00 UTC: three days into a week that settles on Sep 9.
    const zip = new DataView(bytes.buffer);
    let end = bytes.length - 22;
    while (zip.getUint32(end, true) !== 0x06054b50) end--;
    for (let at = zip.getUint32(end + 16, true), entry = 0; entry < zip.getUint16(end + 10, true); entry++) {
      zip.setUint16(at + 12, 10 << 11, true);
      zip.setUint16(at + 14, ((2026 - 1980) << 9) | (8 << 5) | 29, true);
      at += 46 + zip.getUint16(at + 28, true) + zip.getUint16(at + 30, true) + zip.getUint16(at + 32, true);
    }
    const bulk = new File([bytes], "Aug. 26 - Sep. 1.xlsx");
    Object.defineProperty(bulk, "arrayBuffer", { value: async () => bytes.buffer });
    const businessText = "(Parent) ASIN,(Child) ASIN,Sessions - Total,Units Ordered,Ordered Product Sales,Total Order Items\nB012345679,B012345679,80,9,\"$1,250.00\",9";
    const business = new File([businessText], "BusinessReport.csv", { type: "text/csv" });
    Object.defineProperty(business, "text", { value: async () => businessText });

    fireEvent.click(screen.getByRole("button", { name: "Import week from CSV files" }));
    const dialog = screen.getByRole("dialog", { name: "Import week from CSV" });
    const ppcInput = within(dialog).getByLabelText("Choose PPC Report CSV");
    expect(ppcInput.closest("label")).not.toHaveAttribute("data-chosen");
    fireEvent.change(ppcInput, { target: { files: [bulk] } });
    // The accepted file marks its box as chosen (styled green) and shows the file name.
    await waitFor(() => expect(ppcInput.closest("label")).toHaveAttribute("data-chosen", "true"));
    expect(ppcInput.closest("label")).toHaveTextContent("Aug. 26 - Sep. 1.xlsx");
    const businessInput = within(dialog).getByLabelText("Choose Business Report CSV");
    fireEvent.change(businessInput, { target: { files: [business] } });
    await waitFor(() => expect(businessInput.closest("label")).toHaveAttribute("data-chosen", "true"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));

    expect(await within(dialog).findByText(/^Completed: 1 products updated for August 26 to September 1\. 1 not in the files kept their data\./, {}, { timeout: 15000 })).toBeVisible();
    expect(within(dialog).getByText(/^PPC sales and orders for this week are not final yet\..+the week settles on Sep 9\..+as of Aug 29.+Import a fresh bulk file on or after Sep 9 for final numbers\.$/)).toBeVisible();
    // Sponsored Products and Display product-ad rows are summed for the ASIN; campaign and keyword rows are not counted again.
    const saved = JSON.parse(localStorage.getItem(PPC_PERFORMANCE_CACHE_KEY)!).entries["US:B012345679:2026-08-26"];
    expect(saved.metrics).toMatchObject({ spend: 35, ppcSales: 120, ppcOrders: 4, ppcUnits: 5, ppcClicks: 32, ppcImpressions: 1000, totalSales: 1250, totalOrders: 9, totalUnits: 9, totalSessions: 80 });
    expect(JSON.parse(localStorage.getItem(PPC_PERFORMANCE_CACHE_KEY)!).entries["US:B012345678:2026-08-26"]).toBeUndefined();

    const untargeted = () => JSON.parse(localStorage.getItem(PPC_BULK_UNTARGETED_KEY)!).entries["2026-08-26"];
    expect(untargeted()).toMatchObject({ file: "Aug. 26 - Sep. 1.xlsx", endDate: "2026-09-01", dataAsOf: "2026-08-29T10:00:00.000Z", rows: [{ asin: "B012345679", term: "lead nippers", clicks: 20, spend: 20.5, sales: 90, orders: 3 }] });

    // Uploading a newer bulk file for the same unfinished week replaces the ad numbers; it never adds to the earlier upload.
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    const later = new Workbook();
    later.addWorksheet("Sponsored Products Campaigns").addRows([header,
      ["Sponsored Products", "Product Ad", "1", "Nippers - Exact", "LN-01", "B012345679", 1500, 40, 50, 200, 7, 8],
    ]);
    const laterBytes = new Uint8Array(await later.xlsx.writeBuffer());
    const laterBulk = new File([laterBytes], "Aug. 26 - Sep. 1 (2).xlsx");
    Object.defineProperty(laterBulk, "arrayBuffer", { value: async () => laterBytes.buffer });
    fireEvent.click(screen.getByRole("button", { name: "Import week from CSV files" }));
    const again = screen.getByRole("dialog", { name: "Import week from CSV" });
    expect(within(again).getByRole("region", { name: "PPC Report" })).toHaveTextContent(/Aug\. 26 - Sep\. 1\.xlsxUploaded .+ · 1 products/);
    const againInput = within(again).getByLabelText("Choose PPC Report CSV");
    fireEvent.change(againInput, { target: { files: [laterBulk] } });
    await waitFor(() => expect(againInput.closest("label")).toHaveAttribute("data-chosen", "true"));
    fireEvent.click(within(again).getByRole("button", { name: "Import" }));
    await within(again).findByText(/^Completed: 1 products updated/, {}, { timeout: 15000 });
    const replaced = JSON.parse(localStorage.getItem(PPC_PERFORMANCE_CACHE_KEY)!).entries["US:B012345679:2026-08-26"].metrics;
    expect(replaced).toMatchObject({ spend: 50, ppcSales: 200, ppcOrders: 7, ppcUnits: 8, ppcClicks: 40, ppcImpressions: 1500 });
    expect(replaced.spend).not.toBe(85);
    // That file had no search term sheet, so the saved Untargeted report stays and the user is told.
    expect(untargeted().file).toBe("Aug. 26 - Sep. 1.xlsx");
    expect(within(again).getByText(/no Sponsored Products search terms, so Untargeted was not updated/)).toBeVisible();
    // The Business Report was left out this time, so its totals stay as last uploaded.
    expect(replaced).toMatchObject({ totalSales: 1250, totalOrders: 9, totalUnits: 9, totalSessions: 80 });
  }, 45_000);


  it("warns before a PPC re-import drops the week's saved Sponsored Brands numbers", async () => {
    vi.mocked(fetch).mockImplementation(async input => String(input).includes("/api/dashboard/performance?")
      ? { ok: false, status: 502, json: async () => ({ error: "Unavailable." }) } as Response
      : { ok: true, status: 200, json: async () => ({ products: [{ id: "product-2", name: "Lead Nippers", asin: "B012345679", sku: "LN-01", stageId: "launch", status: "Active" }] }) } as Response);
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    await screen.findByRole("table", { name: "Six-week performance" });
    const header = ["Product", "Entity", "Campaign ID", "Campaign Name", "ASIN (Informational only)", "Impressions", "Clicks", "Spend", "Sales", "Orders", "Units", "Creative ASINs", "Ad ID"];
    const workbook = new Workbook();
    workbook.addWorksheet("Sponsored Products Campaigns").addRows([header, ["Sponsored Products", "Product Ad", "1", "SP", "B012345679", 900, 30, 30, 120, 4, 5, "", ""]]);
    workbook.addWorksheet("SB Multi Ad Group Campaigns").addRows([header, ["Sponsored Brands", "Campaign", "77", "SB", "", 500, 20, 10, 40, 2, 2, "", ""]]);
    const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
    const bulk = new File([bytes], "bulk.xlsx");
    Object.defineProperty(bulk, "arrayBuffer", { value: async () => bytes.buffer });
    const csv = (name: string, text: string) => { const file = new File([text], name, { type: "text/csv" }); Object.defineProperty(file, "text", { value: async () => text }); Object.defineProperty(file, "arrayBuffer", { value: async () => Uint8Array.from(new TextEncoder().encode(text)).buffer }); return file; };
    const business = csv("BusinessReport.csv", "(Child) ASIN,Sessions - Total,Units Ordered,Ordered Product Sales,Total Order Items\nB012345679,80,9,1250,9");
    const sb = csv("sb.csv", "Campaign Name,Purchased ASIN,14 Day Total Sales,14 Day Total Orders (#),14 Day Total Units (#)\nSB,B012345679,40,2,2");
    const open = () => { fireEvent.click(screen.getByRole("button", { name: "Import week from CSV files" })); return screen.getByRole("dialog", { name: "Import week from CSV" }); };
    const choose = async (dialog: HTMLElement, slot: string, file: File) => {
      const input = within(dialog).getByLabelText("Choose " + slot + " CSV");
      fireEvent.change(input, { target: { files: [file] } });
      await waitFor(() => expect(input.closest("label")).toHaveAttribute("data-chosen", "true"));
    };
    const finish = async (dialog: HTMLElement) => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
      await within(dialog).findByText(/^Completed: 1 products updated/, {}, { timeout: 15000 });
      fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    };
    const spend = () => JSON.parse(localStorage.getItem(PPC_PERFORMANCE_CACHE_KEY)!).entries["US:B012345679:2026-08-26"].metrics.spend;

    // Nothing is saved yet, so a PPC Report alone is fine.
    let dialog = open();
    await choose(dialog, "PPC Report", bulk);
    expect(within(dialog).queryByRole("alert")).toBeNull();
    await choose(dialog, "SB Report", sb);
    await finish(dialog);
    expect(spend()).toBe(40);

    // A Business Report alone keeps the Sponsored Brands numbers: no warning, and the week is still protected afterwards.
    dialog = open();
    await choose(dialog, "Business Report", business);
    expect(within(dialog).queryByRole("alert")).toBeNull();
    await finish(dialog);
    expect(spend()).toBe(40);

    // The Business Report was the last upload, and the PPC and SB files still show as saved.
    dialog = open();
    expect(within(dialog).getByRole("region", { name: "PPC Report" })).toHaveTextContent(/bulk\.xlsxUploaded/);
    expect(within(dialog).getByRole("region", { name: "PPC Report" })).toHaveTextContent(/Untargeted has no search terms for this week yet/);
    expect(within(dialog).getByRole("region", { name: "SB Report" })).toHaveTextContent(/sb\.csvUploaded.+Saved together with the PPC Report/);
    expect(within(dialog).getByRole("region", { name: "Business Report" })).toHaveTextContent(/BusinessReport\.csvUploaded/);
    expect(within(dialog).queryByRole("button", { name: /Delete SB Report/ })).toBeNull();
    await choose(dialog, "PPC Report", bulk);
    expect(within(dialog).getByRole("alert")).toHaveTextContent("This will remove Sponsored Brands numbers.");
    // Another week, or adding the SB Report, clears it.
    fireEvent.change(within(dialog).getByLabelText("Apply to week"), { target: { value: "2026-08-19" } });
    expect(within(dialog).queryByRole("alert")).toBeNull();
    fireEvent.change(within(dialog).getByLabelText("Apply to week"), { target: { value: "2026-08-26" } });
    await choose(dialog, "SB Report", sb);
    expect(within(dialog).queryByRole("alert")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove SB Report file" }));
    expect(within(dialog).getByRole("alert")).toBeVisible();

    // It only warns. Once the numbers are replaced there is nothing left to lose.
    await finish(dialog);
    expect(spend()).toBe(30);
    dialog = open();
    await choose(dialog, "PPC Report", bulk);
    expect(within(dialog).queryByRole("alert")).toBeNull();
  }, 45_000);

  it("deletes one report's numbers for a week after confirming and keeps everything else", async () => {
    vi.mocked(fetch).mockImplementation(async input => String(input).includes("/api/dashboard/performance?")
      ? { ok: false, status: 502, json: async () => ({ error: "Unavailable." }) } as Response
      : { ok: true, status: 200, json: async () => ({ products: [{ id: "product-2", name: "Lead Nippers", asin: "B012345679", sku: "LN-01", stageId: "launch", status: "Active" }] }) } as Response);
    const snapshot = (startDate: string, endDate: string) => ({ metricsRevision: 4, asin: "B012345679", country: "US", startDate, endDate, currency: "USD",
      metrics: { spend: 35, ppcSales: 120, ppcOrders: 4, ppcUnits: 5, ppcClicks: 32, ppcImpressions: 1000, totalSales: 1250, totalOrders: 9, totalUnits: 9, totalSessions: 80 },
      freshness: { adsDataAsOf: "Imported bulk.xlsx + sb.csv", salesDataAsOf: "Imported BusinessReport.csv", salesDataThrough: endDate }, warnings: [] });
    localStorage.setItem(PPC_PERFORMANCE_CACHE_KEY, JSON.stringify({ version: 1, entries: { "US:B012345679:2026-08-26": snapshot("2026-08-26", "2026-09-01"), "US:B012345679:2026-08-19": snapshot("2026-08-19", "2026-08-25") } }));
    const week = (weekStart: string, endDate: string) => ({ weekStart, endDate, file: "bulk.xlsx", dataAsOf: "2026-09-02T00:00:00.000Z", rows: [], shared: [] });
    localStorage.setItem(PPC_BULK_UNTARGETED_KEY, JSON.stringify({ version: 1, entries: { "2026-08-26": week("2026-08-26", "2026-09-01"), "2026-08-19": week("2026-08-19", "2026-08-25") } }));
    const entries = () => JSON.parse(localStorage.getItem(PPC_PERFORMANCE_CACHE_KEY)!).entries;
    const before = entries()["US:B012345679:2026-08-19"];
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    await screen.findByRole("table", { name: "Six-week performance" });
    fireEvent.click(screen.getByRole("button", { name: "Import week from CSV files" }));
    const dialog = screen.getByRole("dialog", { name: "Import week from CSV" });
    const remove = (slot: string) => fireEvent.click(within(dialog).getByRole("button", { name: `Delete ${slot} numbers for this week` }));

    // Nothing goes without a second click.
    remove("PPC Report");
    expect(within(dialog).getByRole("group", { name: "Delete PPC Report numbers" })).toHaveTextContent(/ad numbers, Sponsored Brands and Untargeted terms for August 26 to September 1 from 1 products/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep" }));
    expect(entries()["US:B012345679:2026-08-26"].metrics.spend).toBe(35);

    remove("PPC Report");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete numbers" }));
    expect(within(dialog).getByText("PPC Report numbers deleted for August 26 to September 1.")).toBeVisible();
    expect(entries()["US:B012345679:2026-08-26"]).toMatchObject({ metrics: { spend: 0, ppcSales: 0, ppcOrders: 0, ppcClicks: 0, totalSales: 1250, totalOrders: 9, totalSessions: 80 }, freshness: { adsDataAsOf: "", salesDataAsOf: "Imported BusinessReport.csv" } });
    expect(Object.keys(JSON.parse(localStorage.getItem(PPC_BULK_UNTARGETED_KEY)!).entries)).toEqual(["2026-08-19"]);
    expect(within(dialog).getByRole("region", { name: "PPC Report" })).toHaveTextContent(/Choose file$/);
    expect(within(dialog).getByRole("region", { name: "SB Report" })).toHaveTextContent(/Choose file$/);
    expect(within(dialog).getByRole("table")).toHaveTextContent("Deleted: bulk.xlsx, Deleted: sb.csv");

    // With the other report gone too, the week has no saved numbers left. The other week was never touched.
    remove("Business Report");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete numbers" }));
    expect(entries()["US:B012345679:2026-08-26"]).toBeUndefined();
    expect(entries()["US:B012345679:2026-08-19"]).toMatchObject(before);
  }, 30_000);

  it("opens Keyword Research as a tab beside Product Discovery and remembers it", async () => {
    render(<PpcPerformanceDashboard initialToday="2026-08-28" />);
    const tabs = within(screen.getByRole("tablist", { name: "PPC workspace views" }));
    expect(tabs.getAllByRole("tab").map(tab => tab.textContent?.replace(/\d+$/, ""))).toEqual(["Dashboard", "Products", "Compare", "Audit", "Product Discovery", "Keyword Research"]);
    fireEvent.click(tabs.getByRole("tab", { name: "Keyword Research" }));
    expect(tabs.getByRole("tab", { name: "Keyword Research" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("heading", { name: "Keyword Research" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Products" })).not.toBeInTheDocument();
    expect(localStorage.getItem("glassco.ppcDashboardView.v1")).toBe("keywords");
  });

});
