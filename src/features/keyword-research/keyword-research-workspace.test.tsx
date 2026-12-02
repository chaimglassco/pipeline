import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { KeywordResearchWorkspace } from "./keyword-research-workspace";

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

it("uploads keywords, tags them from the filter words, moves them to the piles and undoes a move", async () => {
  render(<KeywordResearchWorkspace />);
  await screen.findByText(/No keywords in Keyword Source/); // saved lists have loaded
  const text = "Keyword Phrase,Search Volume,CPR\nlead came,900,8\nlead came kit,50,2\nzinc came,120,3";
  const file = new File([text], "cerebro.csv", { type: "text/csv" });
  Object.defineProperty(file, "text", { value: async () => text });
  expect(screen.queryByRole("button", { name: "Paste keywords" })).toBeNull();
  expect(screen.getByRole("button", { name: "H10" })).not.toHaveAttribute("data-loaded");
  fireEvent.change(screen.getByLabelText("Helium 10 or search query report CSV file"), { target: { files: [file] } });
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Added 3 keywords"));
  // The button of the loaded file type is highlighted; the others are not.
  expect(screen.getByRole("button", { name: "H10" })).toHaveAttribute("data-loaded");
  expect(screen.getByRole("button", { name: "SQP" })).not.toHaveAttribute("data-loaded");
  expect(JSON.parse(window.localStorage.getItem("glassco.keywordResearch.v1")!).sources).toEqual(["h10"]);
  const phrases = () => within(screen.getByRole("table", { name: "Keyword Source" })).getAllByRole("rowheader").map(cell => cell.textContent);
  expect(phrases()).toEqual(["lead came", "zinc came", "lead came kit"]); // highest search volume first
  // A volume header sorts highest to lowest, then lowest to highest, then back to the default order.
  const sortH10 = () => fireEvent.click(screen.getByRole("button", { name: /^Sort by H10 SV/ }));
  sortH10();
  expect(phrases()).toEqual(["lead came", "zinc came", "lead came kit"]);
  expect(screen.getByRole("columnheader", { name: /H10 SV/ })).toHaveAttribute("aria-sort", "descending");
  sortH10();
  expect(phrases()).toEqual(["lead came kit", "zinc came", "lead came"]);
  sortH10();
  expect(screen.getByRole("columnheader", { name: /H10 SV/ })).toHaveAttribute("aria-sort", "none");
  const amazon = screen.getByRole("link", { name: "Search Amazon for lead came kit" });
  expect(amazon).toHaveAttribute("href", "https://www.amazon.com/s?k=lead%20came%20kit");
  expect(amazon).toHaveAttribute("target", "_blank");

  const keep = () => screen.getByRole("button", { name: /^Keep/ });
  const remove = () => screen.getByRole("button", { name: /^Remove \d/ });
  expect(keep()).toBeDisabled();
  const word = (label: string, text: string) => { const box = screen.getByLabelText(label); fireEvent.change(box, { target: { value: text } }); fireEvent.keyDown(box, { key: "Enter" }); };
  word("Must contain word", "LEAD");
  expect(within(screen.getByRole("list", { name: "Must contain words" })).getByRole("listitem")).toHaveTextContent("lead");
  // An exclude word counts once Enter is pressed, and is listed with a remove button.
  const excludeBox = screen.getByLabelText("Exclude word");
  fireEvent.change(excludeBox, { target: { value: "Kit" } });
  expect(screen.queryByRole("list", { name: "Exclude words" })).toBeNull();
  fireEvent.keyDown(excludeBox, { key: "Enter" });
  expect(excludeBox).toHaveValue("");
  fireEvent.change(excludeBox, { target: { value: "brass, kit," } });
  expect(within(screen.getByRole("list", { name: "Exclude words" })).getAllByRole("listitem").map(item => item.textContent)).toEqual(["kit×", "brass×"]);
  fireEvent.click(screen.getByRole("button", { name: "Remove brass from exclude" }));
  word("Must contain word", "came");
  expect(keep()).toHaveTextContent("Keep 1");
  // OR keeps a keyword with any must-contain word: "zinc came" has "came".
  fireEvent.click(screen.getByRole("radio", { name: "OR: any word" }));
  expect(keep()).toHaveTextContent("Keep 2");
  fireEvent.click(screen.getByRole("radio", { name: "AND: all words" }));
  expect(keep()).toHaveTextContent("Keep 1");
  expect(remove()).toHaveTextContent("Remove 1");
  expect(within(screen.getByRole("row", { name: /lead came kit/ })).getByText("EXCLUDE")).toBeVisible();
  expect(phrases()).toEqual(["lead came", "lead came kit"]); // only tagged keywords are listed: KEEP, then EXCLUDE

  // Keep uses up the must-contain words; Remove uses up the exclude words.
  fireEvent.click(keep());
  expect(screen.queryByRole("list", { name: "Must contain words" })).toBeNull();
  expect(screen.getByRole("list", { name: "Exclude words" })).toBeVisible();
  fireEvent.click(remove());
  expect(screen.queryByRole("list", { name: "Exclude words" })).toBeNull();
  expect(screen.getByRole("tab", { name: /Relevant Keywords/ })).toHaveTextContent("1");
  expect(screen.getByRole("tab", { name: /Removed Keywords/ })).toHaveTextContent("1");
  expect(screen.getByRole("tab", { name: /Keyword Source/ })).toHaveTextContent("1");
  expect(JSON.parse(window.localStorage.getItem("glassco.keywordResearch.v1")!).bank[0].phrase).toBe("lead came");

  fireEvent.click(screen.getByRole("tab", { name: /Removed Keywords/ }));
  fireEvent.click(screen.getByRole("button", { name: "Return lead came kit to Keyword Source" }));
  fireEvent.click(screen.getByRole("tab", { name: /Relevant Keywords/ }));
  fireEvent.click(screen.getByRole("button", { name: "Return lead came to Keyword Source" }));
  expect(screen.getByRole("tab", { name: /Relevant Keywords/ })).toHaveTextContent("0");
  expect(screen.getByRole("tab", { name: /Keyword Source/ })).toHaveTextContent("3");

  // A whole pile can go back for another round of sorting.
  fireEvent.click(screen.getByRole("tab", { name: /Keyword Source/ }));
  word("Must contain word", "lead");
  fireEvent.click(keep());
  fireEvent.click(screen.getByRole("tab", { name: /Relevant Keywords/ }));
  fireEvent.click(screen.getByRole("button", { name: "Move all back to Keyword Source" }));
  expect(screen.getByRole("tab", { name: /Relevant Keywords/ })).toHaveTextContent("0");
  expect(screen.getByRole("tab", { name: /Keyword Source/ })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tab", { name: /Keyword Source/ })).toHaveTextContent("3");

  // Leftovers can be cleared before a second round, without touching the bank.
  word("Must contain word", "lead");
  fireEvent.click(keep());
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  fireEvent.click(screen.getByRole("button", { name: "Clear this list" }));
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Clear 1 keywords"));
  expect(screen.getByRole("tab", { name: /Keyword Source/ })).toHaveTextContent("0");
  expect(screen.getByRole("tab", { name: /Relevant Keywords/ })).toHaveTextContent("2");
  confirm.mockRestore();
});

it("keeps the lists and the highlighted upload button after a reload", async () => {
  window.localStorage.setItem("glassco.keywordResearch.v1", JSON.stringify({ version: 1, sources: ["bulk"], filter: { mustHave: ["lead"], exclude: ["kit"], match: "any" }, pending: [{ phrase: "lead came", volume: null, cpr: null, ads: { impressions: 70, clicks: 7, spend: 0.2, sales: 20, orders: 1 } }], bank: [{ phrase: "zinc came", volume: 120, cpr: 3 }], removed: [] }));
  render(<KeywordResearchWorkspace />);
  expect(await screen.findByRole("rowheader", { name: /lead came/ })).toBeVisible();
  expect(screen.getByRole("tab", { name: /Relevant Keywords/ })).toHaveTextContent("1");
  expect(screen.getByRole("button", { name: "STR" })).toHaveAttribute("data-loaded");
  expect(screen.getByRole("columnheader", { name: "ACOS" })).toBeVisible();
  // Filter words and the AND / OR choice come back too, and new words are saved as they are entered.
  expect(within(screen.getByRole("list", { name: "Must contain words" })).getByRole("listitem")).toHaveTextContent("lead");
  expect(within(screen.getByRole("list", { name: "Exclude words" })).getByRole("listitem")).toHaveTextContent("kit");
  expect(screen.getByRole("radio", { name: "OR: any word" })).toBeChecked();
  const box = screen.getByLabelText("Exclude word");
  fireEvent.change(box, { target: { value: "zinc" } }); fireEvent.keyDown(box, { key: "Enter" });
  // The x on a loaded report button clears that report: STR-only keywords go, the H10 keyword in the bank stays.
  expect(screen.queryByRole("button", { name: "Clear the H10 report" })).toBeNull();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  fireEvent.click(screen.getByRole("button", { name: "Clear the STR report" }));
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining("1 keywords found only in it"));
  confirm.mockRestore();
  expect(screen.getByRole("tab", { name: /Keyword Source/ })).toHaveTextContent("0");
  expect(screen.getByRole("tab", { name: /Relevant Keywords/ })).toHaveTextContent("1");
  expect(screen.getByRole("button", { name: "STR" })).not.toHaveAttribute("data-loaded");
  await waitFor(() => expect(JSON.parse(window.localStorage.getItem("glassco.keywordResearch.v1")!).filter).toEqual({ mustHave: ["lead"], exclude: ["kit", "zinc"], match: "any" }));
});

it("lists nothing when no keyword qualifies for the filter words", async () => {
  window.localStorage.setItem("glassco.keywordResearch.v1", JSON.stringify({ version: 1, sources: ["h10"], filter: { mustHave: ["lead came", "hobby", "plier"], exclude: [], match: "all" }, pending: [{ phrase: "tools", volume: 185093, cpr: 246 }, { phrase: "pliers", volume: 44010, cpr: 91 }], bank: [], removed: [] }));
  render(<KeywordResearchWorkspace />);
  expect(await screen.findByText("No keywords match the filter words.")).toBeVisible();
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.getByRole("button", { name: /^Keep/ })).toHaveTextContent("Keep 0");
  // Switching to OR lets "pliers" qualify through "plier".
  fireEvent.click(screen.getByRole("radio", { name: "OR: any word" }));
  expect(screen.getAllByRole("rowheader").map(cell => cell.textContent)).toEqual(["pliers"]);
});
