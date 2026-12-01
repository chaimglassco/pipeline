import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { KeywordResearchWorkspace } from "./keyword-research-workspace";

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

it("pastes keywords, tags them from the filter words, moves them to the piles and undoes a move", () => {
  render(<KeywordResearchWorkspace />);
  fireEvent.click(screen.getByRole("button", { name: "Paste keywords" }));
  fireEvent.change(screen.getByLabelText("Pasted keywords"), { target: { value: "lead came\t900\t8\nlead came kit\t50\t2\nzinc came\t120\t3" } });
  fireEvent.click(screen.getByRole("button", { name: "Add pasted keywords" }));
  expect(screen.getByRole("status")).toHaveTextContent("Added 3 keywords");

  const keep = () => screen.getByRole("button", { name: /^Keep/ });
  const remove = () => screen.getByRole("button", { name: /^Remove \d/ });
  expect(keep()).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Must contain 1"), { target: { value: "LEAD" } });
  // An exclude word counts once Enter is pressed, and is listed with a remove button.
  const excludeBox = screen.getByLabelText("Exclude word");
  fireEvent.change(excludeBox, { target: { value: "Kit" } });
  expect(screen.queryByRole("list", { name: "Exclude words" })).toBeNull();
  fireEvent.keyDown(excludeBox, { key: "Enter" });
  expect(excludeBox).toHaveValue("");
  fireEvent.change(excludeBox, { target: { value: "brass, kit," } });
  expect(within(screen.getByRole("list", { name: "Exclude words" })).getAllByRole("listitem").map(item => item.textContent)).toEqual(["kit×", "brass×"]);
  fireEvent.click(screen.getByRole("button", { name: "Stop excluding brass" }));
  // Filling the last box adds another, so filters are not limited to a fixed number.
  expect(screen.queryByLabelText("Must contain 3")).toBeNull();
  fireEvent.change(screen.getByLabelText("Must contain 2"), { target: { value: "came" } });
  expect(screen.getByLabelText("Must contain 3")).toHaveValue("");
  expect(keep()).toHaveTextContent("Keep 1");
  // OR keeps a keyword with any must-contain word: "zinc came" has "came".
  fireEvent.click(screen.getByRole("radio", { name: "OR: any word" }));
  expect(keep()).toHaveTextContent("Keep 2");
  fireEvent.click(screen.getByRole("radio", { name: "AND: all words" }));
  expect(keep()).toHaveTextContent("Keep 1");
  expect(remove()).toHaveTextContent("Remove 1");
  expect(within(screen.getByRole("row", { name: /lead came kit/ })).getByText("EXCLUDE")).toBeVisible();

  fireEvent.click(keep());
  fireEvent.click(remove());
  expect(screen.getByRole("tab", { name: /Keyword Bank/ })).toHaveTextContent("1");
  expect(screen.getByRole("tab", { name: /Removed Keywords/ })).toHaveTextContent("1");
  expect(screen.getByRole("tab", { name: /Keywords to sort/ })).toHaveTextContent("1");
  expect(JSON.parse(window.localStorage.getItem("glassco.keywordResearch.v1")!).bank[0].phrase).toBe("lead came");

  fireEvent.click(screen.getByRole("tab", { name: /Keyword Bank/ }));
  fireEvent.click(screen.getByRole("button", { name: "Return lead came to keywords to sort" }));
  expect(screen.getByRole("tab", { name: /Keyword Bank/ })).toHaveTextContent("0");
  expect(screen.getByRole("tab", { name: /Keywords to sort/ })).toHaveTextContent("2");
});
