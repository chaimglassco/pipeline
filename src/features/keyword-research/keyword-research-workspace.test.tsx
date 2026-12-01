import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { KeywordResearchWorkspace } from "./keyword-research-workspace";

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

it("pastes keywords, tags them from the filter words, moves them to the piles and undoes a move", () => {
  render(<KeywordResearchWorkspace />);
  fireEvent.click(screen.getByRole("button", { name: "Paste keywords" }));
  fireEvent.change(screen.getByLabelText("Pasted keywords"), { target: { value: "lead came\t900\t8\nlead came kit\t50\t2\nzinc came\t120\t3" } });
  fireEvent.click(screen.getByRole("button", { name: "Add pasted keywords" }));
  expect(screen.getByRole("status")).toHaveTextContent("Added 3 keywords");
  const phrases = () => within(screen.getByRole("table", { name: "Keywords to sort" })).getAllByRole("rowheader").map(cell => cell.textContent);
  expect(phrases()).toEqual(["lead came", "zinc came", "lead came kit"]); // highest search volume first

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
  expect(phrases()).toEqual(["lead came", "lead came kit", "zinc came"]); // matched keywords first: KEEP, EXCLUDE, then the rest

  fireEvent.click(keep());
  fireEvent.click(remove());
  expect(screen.getByRole("tab", { name: /Keyword Bank/ })).toHaveTextContent("1");
  expect(screen.getByRole("tab", { name: /Removed Keywords/ })).toHaveTextContent("1");
  expect(screen.getByRole("tab", { name: /Keywords to sort/ })).toHaveTextContent("1");
  expect(JSON.parse(window.localStorage.getItem("glassco.keywordResearch.v1")!).bank[0].phrase).toBe("lead came");

  // Removing the exclude word brings back the keyword it removed.
  fireEvent.click(screen.getByRole("button", { name: "Remove kit from exclude" }));
  expect(screen.getByRole("tab", { name: /Removed Keywords/ })).toHaveTextContent("0");
  expect(screen.getByRole("tab", { name: /Keywords to sort/ })).toHaveTextContent("2");
  expect(screen.getByRole("status")).toHaveTextContent("Returned 1 keywords from Removed Keywords");

  fireEvent.click(screen.getByRole("tab", { name: /Keyword Bank/ }));
  fireEvent.click(screen.getByRole("button", { name: "Return lead came to keywords to sort" }));
  expect(screen.getByRole("tab", { name: /Keyword Bank/ })).toHaveTextContent("0");
  expect(screen.getByRole("tab", { name: /Keywords to sort/ })).toHaveTextContent("3");

  // A whole pile can go back for another round of sorting.
  fireEvent.click(screen.getByRole("tab", { name: /Keywords to sort/ }));
  fireEvent.click(keep());
  fireEvent.click(screen.getByRole("tab", { name: /Keyword Bank/ }));
  fireEvent.click(screen.getByRole("button", { name: "Move all back to Keywords to sort" }));
  expect(screen.getByRole("tab", { name: /Keyword Bank/ })).toHaveTextContent("0");
  expect(screen.getByRole("tab", { name: /Keywords to sort/ })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tab", { name: /Keywords to sort/ })).toHaveTextContent("3");

  // Leftovers can be cleared before a second round, without touching the bank.
  fireEvent.click(keep());
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  fireEvent.click(screen.getByRole("button", { name: "Clear this list" }));
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Clear 1 keywords"));
  expect(screen.getByRole("tab", { name: /Keywords to sort/ })).toHaveTextContent("0");
  expect(screen.getByRole("tab", { name: /Keyword Bank/ })).toHaveTextContent("2");
  confirm.mockRestore();
});
