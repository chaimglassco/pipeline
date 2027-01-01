import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PPC_BULK_UNTARGETED_KEY } from "../domain/bulk-untargeted-sales";
import { UntargetedSalesOpportunities } from "./untargeted-sales-opportunities";

const WEEK = "2026-09-02";
function save(values: Record<string, unknown> = {}) {
  const rows = Array.from({ length: 11 }, (_, index) => ({
    asin: "B012345678", term: index === 1 ? "B0ABCDEF12" : `search term ${index + 1}`, type: index === 1 ? "Product ASIN" : "Search term",
    sales: 110 - index * 10, orders: index + 1, spend: 10, impressions: 1000 - index, clicks: 5,
  }));
  window.localStorage.setItem(PPC_BULK_UNTARGETED_KEY, JSON.stringify({ version: 1, entries: { [WEEK]: {
    weekStart: WEEK, endDate: "2026-09-08", file: "Sep 2 - 8.xlsx", dataAsOf: "2026-09-20T10:00:00.000Z", shared: [], rows: [...rows, { ...rows[0], asin: "B099999999", term: "another product" }], ...values,
  } } }));
}

describe("UntargetedSalesOpportunities", () => {
  afterEach(() => { cleanup(); window.localStorage.clear(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("shows the saved bulk file matches of this product and filters them without any request", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: { writeText } });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    save();
    render(<UntargetedSalesOpportunities asin="B012345678" weekStart={WEEK} />);
    const region = screen.getByRole("region", { name: "Untargeted Sales Opportunities" });
    const table = within(region).getByRole("table", { name: "Untargeted sales opportunities" });
    expect(within(region).getByText("Final")).toBeVisible();
    expect(within(region).getByText("Sep 2 - 8.xlsx")).toBeVisible();
    expect(within(region).queryByText("another product")).toBeNull();
    expect(within(table).getAllByRole("columnheader").map(header => header.querySelector("button")?.textContent ?? header.textContent)).toEqual(["", "Search Term", "Impressions", "Clicks", "Spend", "Sales", "Orders", "ACOS", "Status"]);
    expect(within(table).getByRole("columnheader", { name: /Sales/ })).toHaveAttribute("aria-sort", "descending");
    expect(within(table).getAllByRole("row")).toHaveLength(11);
    expect(within(table).getAllByText("Not targeted")).toHaveLength(10);
    expect(within(table).getByLabelText("Total Impressions")).toHaveTextContent("10,945");
    expect(within(table).getByLabelText("Total Clicks")).toHaveTextContent("55");
    expect(within(table).getByLabelText("Total Spend")).toHaveTextContent("$110.00");
    expect(within(table).getByLabelText("Total Sales")).toHaveTextContent("$660.00");
    expect(within(table).getByLabelText("Total Orders")).toHaveTextContent("66");
    expect(within(table).getByLabelText("Total ACOS")).toHaveTextContent("17%");
    expect(within(region).queryByText(/Filtered locally/)).not.toBeInTheDocument();
    expect(within(region).getByRole("button", { name: "Create Bulk Campaigns" }).closest("div")?.parentElement).toHaveTextContent("11 matches");
    const sourceLink = within(table).getByRole("link", { name: "Open Scale Insights Search terms for search term 1" });
    expect(sourceLink).toHaveAttribute(
      "href",
      "https://portal.scaleinsights.com/Ads/SearchTerms/Index?from=2026-09-02&to=2026-09-08&asinList=B012345678",
    );
    expect(within(table).queryByRole("link", { name: "Create SKC campaign in Scale Insights for search term 1" })).not.toBeInTheDocument();
    expect(within(region).getByRole("button", { name: "Create Bulk Campaigns" })).toBeDisabled();
    fireEvent.click(within(table).getByRole("checkbox", { name: "Select search term search term 1" }));
    fireEvent.click(within(table).getByRole("checkbox", { name: "Select search term search term 3" }));
    expect(within(region).getByRole("status", { name: "2 search terms selected" })).toBeVisible();
    expect(within(region).getByRole("link", { name: "Create bulk campaigns for 2 selected search terms" })).toHaveAttribute(
      "href",
      "https://portal.scaleinsights.com/MassCampaigns/KeywordCampaigns/Customize?asin=B012345678&keyword=search+term+1%0Asearch+term+3",
    );
    fireEvent.click(within(table).getByRole("checkbox", { name: "Select all visible search terms" }));
    expect(within(region).getByRole("status", { name: "9 search terms selected" })).toBeVisible();
    expect(within(table).getByRole("checkbox", { name: "Select all visible search terms" })).toBeChecked();
    fireEvent.click(within(table).getByRole("checkbox", { name: "Select all visible search terms" }));
    expect(within(region).getByRole("status", { name: "0 search terms selected" })).toBeVisible();
    expect(within(region).getByRole("button", { name: "Create Bulk Campaigns" })).toBeDisabled();
    fireEvent.click(sourceLink);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("search term 1"));
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(within(table).getByRole("button", { name: "Copy search term search term 1" }));
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(within(table).getByRole("button", { name: "Copied search term search term 1" })).toBeVisible();
    act(() => vi.advanceTimersByTime(2_000));
    expect(within(table).getByRole("button", { name: "Copy search term search term 1" })).toBeVisible();
    vi.useRealTimers();
    fireEvent.click(within(table).getByRole("button", { name: "Sort Impressions highest to lowest" }));
    expect(within(table).getByRole("columnheader", { name: /Impressions/ })).toHaveAttribute("aria-sort", "descending");
    fireEvent.click(within(table).getByRole("button", { name: "Sort Impressions lowest to highest" }));
    expect(within(table).getByRole("columnheader", { name: /Impressions/ })).toHaveAttribute("aria-sort", "ascending");
    expect(table.querySelector("tbody th")?.textContent).toContain("search term 11");
    expect(within(region).getByLabelText("Minimum PPC Sales")).toHaveValue(null);
    expect(within(region).queryByLabelText("Minimum PPC Orders")).not.toBeInTheDocument();
    fireEvent.click(within(region).getByRole("button", { name: "Show all 11" }));
    expect(within(table).getByText("search term 11")).toBeVisible();
    expect(within(table).getByText("990")).toBeVisible();
    fireEvent.change(within(region).getByLabelText("Opportunity type"), { target: { value: "Product ASIN" } });
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    expect(within(table).getByLabelText("Total Impressions")).toHaveTextContent("999");
    expect(within(table).getByLabelText("Total Clicks")).toHaveTextContent("5");
    expect(within(table).getByLabelText("Total Spend")).toHaveTextContent("$10.00");
    expect(within(table).getByLabelText("Total Sales")).toHaveTextContent("$100.00");
    expect(within(table).getByLabelText("Total Orders")).toHaveTextContent("2");
    expect(within(table).getByLabelText("Total ACOS")).toHaveTextContent("10%");
    expect(within(table).getByRole("link", { name: "B0ABCDEF12" })).toHaveAttribute("href", "https://www.amazon.com/dp/B0ABCDEF12");
    expect(within(table).queryByRole("link", { name: /Create .* campaign in Scale Insights for B0ABCDEF12/ })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks for the week's bulk file when none is saved", () => {
    save();
    const onImport = vi.fn();
    render(<UntargetedSalesOpportunities asin="B012345678" weekStart="2026-08-26" onImport={onImport} />);
    expect(screen.getByText(/No bulk file search terms are saved for the week of Aug 26, 2026\./)).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Import bulk file" }));
    expect(onImport).toHaveBeenCalledTimes(1);
  });

  it("says when the file was made too early and when terms could not be tied to one product", () => {
    save({ dataAsOf: "2026-09-10T10:00:00.000Z", shared: [{ asin: "B012345678", terms: 2 }] });
    render(<UntargetedSalesOpportunities asin="B012345678" weekStart={WEEK} />);
    expect(screen.getByText("Partial")).toBeVisible();
    expect(screen.getByText(/file was made \(Sep 10, 2026\)\. Import a fresh one on or after Sep 16, 2026/)).toBeVisible();
    expect(screen.getByText(/^2 more converting terms are left out/)).toBeVisible();
  });
});
