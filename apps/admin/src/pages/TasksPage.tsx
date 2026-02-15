import { useState } from "react";
import { core } from "../services/core";
import type { AdminDataset, RepPerformance } from "../lib/analytics";

export function TasksPage({
  dataset,
  repPerformance,
  onCompleteTask,
}: {
  dataset: AdminDataset;
  repPerformance: RepPerformance[];
  onCompleteTask: (taskId: string, outcome: NonNullable<AdminDataset["tasks"][number]["outcome"]>, nextAction?: string) => Promise<void>;
}) {
  const now = Date.now();
  const dueSoonBoundary = now + 48 * 60 * 60 * 1000;

  const openTasks = dataset.tasks.filter((task) => task.status === "open");
  const overdue = openTasks.filter((task) => new Date(task.dueAt).getTime() < now);
  const dueSoon = openTasks.filter((task) => {
    const dueAt = new Date(task.dueAt).getTime();
    return dueAt >= now && dueAt <= dueSoonBoundary;
  });
  const later = openTasks.filter((task) => new Date(task.dueAt).getTime() > dueSoonBoundary);

  const leadById = new Map(dataset.leads.map((lead) => [lead._id, lead]));

  async function exportCsv() {
    const csv = await core.exportLeadsCsv();
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `finideas-admin-leads-${Date.now()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="admin-page">
      <div className="page-head">
        <h2 className="page-title">Tasks / Follow-ups</h2>
        <p className="page-copy">Track priority queues and close follow-up loops with consistent outcomes.</p>
      </div>
      <div className="toolbar">
        <button onClick={() => void exportCsv()}>Export Leads CSV</button>
      </div>

      <div className="three-column panel-layout">
        <TaskColumn title={`Overdue (${overdue.length})`} tasks={overdue} leadById={leadById} onCompleteTask={onCompleteTask} />
        <TaskColumn title={`Due Soon (${dueSoon.length})`} tasks={dueSoon} leadById={leadById} onCompleteTask={onCompleteTask} />
        <TaskColumn title={`Later (${later.length})`} tasks={later} leadById={leadById} onCompleteTask={onCompleteTask} />
      </div>

      <div className="card">
        <h3>Rep Follow-up Performance</h3>
        <table className="table">
          <thead>
            <tr>
              <th>Rep</th>
              <th>Overdue Open</th>
              <th>no_answer</th>
              <th>call_back</th>
              <th>meeting_set</th>
              <th>meeting_done</th>
              <th>converted</th>
            </tr>
          </thead>
          <tbody>
            {repPerformance.map((rep) => (
              <tr key={rep.rep}>
                <td>{rep.rep}</td>
                <td>{rep.overdueOpenTasks}</td>
                <td>{rep.outcomes.no_answer ?? 0}</td>
                <td>{rep.outcomes.call_back ?? 0}</td>
                <td>{rep.outcomes.meeting_set ?? 0}</td>
                <td>{rep.outcomes.meeting_done ?? 0}</td>
                <td>{rep.outcomes.converted ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function TaskColumn({
  title,
  tasks,
  leadById,
  onCompleteTask,
}: {
  title: string;
  tasks: AdminDataset["tasks"];
  leadById: Map<string, AdminDataset["leads"][number]>;
  onCompleteTask: (taskId: string, outcome: NonNullable<AdminDataset["tasks"][number]["outcome"]>, nextAction?: string) => Promise<void>;
}) {
  const [outcomes, setOutcomes] = useState<Record<string, NonNullable<AdminDataset["tasks"][number]["outcome"]>>>({});
  const [nextActions, setNextActions] = useState<Record<string, string>>({});
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  async function markDone(taskId: string) {
    const outcome = outcomes[taskId] ?? "call_back";
    const nextAction = nextActions[taskId] ?? "";
    setStatus("");
    setError("");
    try {
      await onCompleteTask(taskId, outcome, nextAction);
      setStatus("Task marked done.");
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Failed to complete task";
      setError(
        message.trim().toLowerCase() === "missing"
          ? "Task data is out of sync. Please refresh and try again."
          : message,
      );
    }
  }

  return (
    <div className="card">
      <h3>{title}</h3>
      {status ? <p className="status-ok">{status}</p> : null}
      {error ? <p className="error">{error}</p> : null}
      <ul className="list plain compact">
        {tasks.map((task) => {
          const lead = leadById.get(task.leadId);
          return (
            <li key={task._id}>
              <strong>{task.title}</strong>
              <span>{lead?.name || task.leadId}</span>
              <span className="muted">Due {new Date(task.dueAt).toLocaleString()}</span>
              <div className="task-actions">
                <select
                  value={outcomes[task._id] ?? "call_back"}
                  onChange={(event) =>
                    setOutcomes((current) => ({
                      ...current,
                      [task._id]: event.target.value as NonNullable<AdminDataset["tasks"][number]["outcome"]>,
                    }))
                  }
                >
                  <option value="call_back">call_back</option>
                  <option value="no_answer">no_answer</option>
                  <option value="meeting_set">meeting_set</option>
                  <option value="meeting_done">meeting_done</option>
                  <option value="not_interested">not_interested</option>
                  <option value="converted">converted</option>
                </select>
                <input
                  placeholder="Next action"
                  maxLength={200}
                  value={nextActions[task._id] ?? ""}
                  onChange={(event) =>
                    setNextActions((current) => ({
                      ...current,
                      [task._id]: event.target.value,
                    }))
                  }
                />
                <button onClick={() => void markDone(task._id)}>Mark Done</button>
              </div>
            </li>
          );
        })}
        {tasks.length === 0 ? <li className="muted">No tasks</li> : null}
      </ul>
    </div>
  );
}
