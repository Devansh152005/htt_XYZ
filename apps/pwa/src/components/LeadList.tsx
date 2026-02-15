import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { LeadDoc } from "@finideas/core";

type LeadListProps = {
  leads: LeadDoc[];
  query: string;
  stage: "all" | LeadDoc["stage"];
  onQueryChange: (value: string) => void;
  onStageChange: (value: "all" | LeadDoc["stage"]) => void;
  onOpenLead: (leadId: string) => void;
  onAddNote: (leadId: string) => void;
  renderLeadFooter?: (lead: LeadDoc) => ReactNode;
};

const STAGE_OPTIONS: Array<{ value: "all" | LeadDoc["stage"]; label: string }> = [
  { value: "all", label: "All stages" },
  { value: "captured", label: "Captured" },
  { value: "qualified", label: "Qualified" },
  { value: "meeting_scheduled", label: "Meeting Scheduled" },
  { value: "meeting_done", label: "Meeting Done" },
  { value: "closed_won", label: "Closed Won" },
  { value: "closed_lost", label: "Closed Lost" },
];

function compactDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function LeadList({
  leads,
  query,
  stage,
  onQueryChange,
  onStageChange,
  onOpenLead,
  onAddNote,
  renderLeadFooter,
}: LeadListProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const cardRefs = useRef<Array<HTMLElement | null>>([]);

  const filtered = useMemo(() => {
    const search = query.trim().toLowerCase();
    return leads.filter((lead) => {
      if (stage !== "all" && lead.stage !== stage) return false;
      if (!search) return true;
      const haystack = `${lead.name} ${lead.email} ${lead.phone} ${lead.company}`.toLowerCase();
      return haystack.includes(search);
    });
  }, [leads, query, stage]);

  useEffect(() => {
    if (activeIndex >= filtered.length) {
      setActiveIndex(filtered.length > 0 ? filtered.length - 1 : 0);
    }
  }, [activeIndex, filtered.length]);

  useEffect(() => {
    if (!filtered.length) return;
    const current = cardRefs.current[activeIndex];
    if (current) {
      current.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex, filtered.length]);

  function onListKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (!filtered.length) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % filtered.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(filtered.length - 1);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const lead = filtered[activeIndex];
      if (lead) onOpenLead(lead._id);
    }
  }

  return (
    <section aria-label="Leads list">
      <div className="leads-controls">
        <label className="sr-only" htmlFor="lead-search">
          Search leads
        </label>
        <input
          id="lead-search"
          className="lead-search"
          placeholder="Search name, email, phone, company"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          aria-label="Search leads"
        />

        <label className="sr-only" htmlFor="lead-stage-filter">
          Filter by stage
        </label>
        <select
          id="lead-stage-filter"
          value={stage}
          onChange={(event) => onStageChange(event.target.value as "all" | LeadDoc["stage"])}
          aria-label="Filter leads by stage"
        >
          {STAGE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      <div
        className="lead-list"
        role="listbox"
        tabIndex={0}
        aria-label="Lead cards"
        aria-activedescendant={filtered[activeIndex] ? `lead-card-${filtered[activeIndex]._id}` : undefined}
        onKeyDown={onListKeyDown}
      >
        {filtered.length === 0 ? <p className="card">No leads found for current filters.</p> : null}

        {filtered.map((lead, index) => {
          const isActive = index === activeIndex;
          return (
            <article
              key={lead._id}
              id={`lead-card-${lead._id}`}
              role="option"
              aria-selected={isActive}
              className={`lead-card ${isActive ? "active" : ""}`}
              ref={(node) => {
                cardRefs.current[index] = node;
              }}
              onClick={() => setActiveIndex(index)}
            >
              <div className="lead-main">
                <div>
                  <button
                    type="button"
                    className="lead-name-link"
                    onClick={() => onOpenLead(lead._id)}
                    aria-label={`Open details for ${lead.name || "Unnamed lead"}`}
                  >
                    {lead.name || "Unnamed lead"}
                  </button>
                  <p className="lead-company">{lead.company || "No company"}</p>
                  <p className="lead-contact">{lead.phone || "No phone"} • {lead.email || "No email"}</p>
                </div>

                <div className="lead-right">
                  <span className="lead-activity-label">Last activity</span>
                  <time dateTime={lead.updatedAt} className="lead-activity-value">
                    {compactDate(lead.updatedAt || lead.capturedAt)}
                  </time>
                </div>
              </div>

              <div className="lead-meta-row">
                <div className="quick-actions" aria-label="Lead quick actions">
                  <a
                    className="icon-btn"
                    href={lead.phone ? `tel:${lead.phone}` : "#"}
                    onClick={(event) => {
                      if (!lead.phone) event.preventDefault();
                    }}
                    aria-label={`Call ${lead.name || "lead"}`}
                    title="Call"
                  >
                    📞
                  </a>
                  <a
                    className="icon-btn"
                    href={lead.email ? `mailto:${lead.email}` : "#"}
                    onClick={(event) => {
                      if (!lead.email) event.preventDefault();
                    }}
                    aria-label={`Email ${lead.name || "lead"}`}
                    title="Email"
                  >
                    ✉️
                  </a>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => onAddNote(lead._id)}
                    aria-label={`Add note for ${lead.name || "lead"}`}
                    title="Add note"
                  >
                    📝
                  </button>
                </div>
              </div>

              {renderLeadFooter ? renderLeadFooter(lead) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}
