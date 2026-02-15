import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import type { LeadDoc } from "@finideas/core";
import { LeadList } from "../components/LeadList";

function lead(id: string, name: string, stage: LeadDoc["stage"] = "captured"): LeadDoc {
  const now = new Date().toISOString();
  return {
    _id: id,
    type: "lead",
    name,
    company: `${name} Co`,
    role: "Founder",
    phone: "+91 9999999999",
    email: `${name.toLowerCase().replace(/\s+/g, ".")}@example.com`,
    city: "Mumbai",
    tags: ["wealth"],
    source: "stall",
    eventName: "Demo",
    capturedAt: now,
    capturedBy: "rep_1",
    stage,
    qualityScore: "medium",
    needsReview: false,
    duplicateCandidateIds: [],
    dismissedCandidateIds: [],
    createdAt: now,
    updatedAt: now,
    updatedBy: "tester",
    deviceId: "device-1",
    normalizedEmail: "x@example.com",
    normalizedPhone: "9999999999",
    phoneLast10: "9999999999",
    fieldUpdatedAt: {
      name: now,
      company: now,
      role: now,
      phone: now,
      email: now,
      city: now,
    },
  };
}

describe("LeadList", () => {
  it("renders lead cards with core details", () => {
    render(
      <LeadList
        leads={[lead("lead:1", "Aarav Shah")]}
        query=""
        stage="all"
        onQueryChange={() => {}}
        onStageChange={() => {}}
        onOpenLead={() => {}}
        onAddNote={() => {}}
      />,
    );

    expect(screen.getByText("Aarav Shah")).toBeInTheDocument();
    expect(screen.getByText("Aarav Shah Co")).toBeInTheDocument();
  });

  it("filters list by search query", async () => {
    const user = userEvent.setup();
    const leads = [lead("lead:1", "Aarav Shah"), lead("lead:2", "Neha Iyer")];

    function Wrapper() {
      const [query, setQuery] = useState("");
      return (
        <LeadList
          leads={leads}
          query={query}
          stage="all"
          onQueryChange={setQuery}
          onStageChange={() => {}}
          onOpenLead={() => {}}
          onAddNote={() => {}}
        />
      );
    }

    render(<Wrapper />);

    const input = screen.getByLabelText("Search leads");
    await user.type(input, "neha");
    expect((input as HTMLInputElement).value).toBe("neha");
    expect(screen.getByText("Neha Iyer")).toBeInTheDocument();
    expect(screen.queryByText("Aarav Shah")).not.toBeInTheDocument();
  });

  it("supports keyboard navigation and enter to open lead", () => {
    const onOpenLead = jest.fn();
    let query = "";
    const onQueryChange = (value: string) => {
      query = value;
      rerenderList();
    };

    let stage: "all" | LeadDoc["stage"] = "all";
    const onStageChange = (value: "all" | LeadDoc["stage"]) => {
      stage = value;
      rerenderList();
    };

    const leads = [lead("lead:1", "Aarav Shah"), lead("lead:2", "Neha Iyer", "qualified")];

    const { rerender } = render(
      <LeadList
        leads={leads}
        query={query}
        stage={stage}
        onQueryChange={onQueryChange}
        onStageChange={onStageChange}
        onOpenLead={onOpenLead}
        onAddNote={() => {}}
      />,
    );

    function rerenderList() {
      rerender(
        <LeadList
          leads={leads}
          query={query}
          stage={stage}
          onQueryChange={onQueryChange}
          onStageChange={onStageChange}
          onOpenLead={onOpenLead}
          onAddNote={() => {}}
        />,
      );
    }

    const list = screen.getByRole("listbox", { name: "Lead cards" });
    list.focus();

    fireEvent.keyDown(list, { key: "ArrowDown" });
    fireEvent.keyDown(list, { key: "Enter" });
    expect(onOpenLead).toHaveBeenCalledWith("lead:2");
  });
});
