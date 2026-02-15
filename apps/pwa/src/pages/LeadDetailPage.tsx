import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import type { LeadDoc, NoteDoc } from "@finideas/core";
import { core } from "../services/core";

export function LeadDetailPage() {
  const { leadId = "" } = useParams();
  const decodedId = decodeURIComponent(leadId);
  const [lead, setLead] = useState<LeadDoc | null>(null);
  const [notes, setNotes] = useState<NoteDoc[]>([]);
  const [textNote, setTextNote] = useState("");
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);

  async function load() {
    const [loadedLead, loadedNotes] = await Promise.all([
      core.getLead(decodedId),
      core.listNotes(decodedId),
    ]);
    setLead(loadedLead);
    setNotes(loadedNotes);
  }

  useEffect(() => {
    load();
  }, [decodedId]);

  async function updateLeadPatch(patch: Partial<LeadDoc>) {
    if (!lead) return;
    try {
      setError("");
      const updated = await core.updateLead(lead._id, patch, "operator");
      setLead(updated);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to update lead");
    }
  }

  async function addTextNote() {
    if (!lead || !textNote.trim()) return;
    await core.addTextNote(lead._id, textNote.trim(), "operator");
    setTextNote("");
    await load();
  }

  async function addBusinessCardImage(file: File) {
    if (!lead) return;
    try {
      setBusy(true);
      setError("");
      await core.addImageNote(lead._id, "operator", file, file.type);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to add image");
    } finally {
      setBusy(false);
      if (imageInputRef.current) imageInputRef.current.value = "";
    }
  }

  async function toggleRecording() {
    if (!lead) return;

    if (recording && mediaRecorderRef.current) {
      try {
        if (mediaRecorderRef.current.state === "recording") {
          mediaRecorderRef.current.requestData();
          mediaRecorderRef.current.stop();
        }
      } finally {
        setRecording(false);
      }
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      const startedAt = Date.now();

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunks.push(event.data);
      };

      recorder.onstop = async () => {
        try {
          const size = chunks.reduce((total, chunk) => total + chunk.size, 0);
          if (size === 0) {
            setError("Recorded audio was empty. Please retry.");
            return;
          }

          const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
          const durationMs = Date.now() - startedAt;
          await core.addAudioNote(lead._id, "operator", blob, durationMs);
          setError("");
          await load();
        } finally {
          stream.getTracks().forEach((track) => track.stop());
          if (mediaRecorderRef.current === recorder) {
            mediaRecorderRef.current = null;
          }
        }
      };

      recorder.start(1000);
      mediaRecorderRef.current = recorder;
      setRecording(true);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Microphone access denied");
    }
  }

  const timeline = useMemo(() => [...notes].sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [notes]);

  if (!lead) return <p>Lead not found.</p>;

  return (
    <section className="page-shell lead-detail-page">
      <div className="card page-hero detail-hero">
        <div>
          <h2>Lead Detail</h2>
          <p className="page-subtitle">Capture updates, move stage, and track interactions for this lead.</p>
        </div>
        {lead.needsReview ? <span className="pill warn">Needs Review</span> : null}
      </div>

      <div className="card detail-block">
        <h3>Profile</h3>
        <div className="grid-form detail-grid">
          <input value={lead.name} minLength={1} maxLength={80} onChange={(e) => updateLeadPatch({ name: e.target.value })} />
          <input
            value={lead.phone}
            type="tel"
            inputMode="tel"
            pattern="^[0-9+()\-\s]{7,20}$"
            title="Phone should contain 7-20 characters using digits or +()- spaces"
            onChange={(e) => updateLeadPatch({ phone: e.target.value })}
          />
          <input value={lead.email} type="email" maxLength={120} onChange={(e) => updateLeadPatch({ email: e.target.value })} />
          <input value={lead.company} maxLength={100} onChange={(e) => updateLeadPatch({ company: e.target.value })} />
          <select value={lead.stage} onChange={(e) => updateLeadPatch({ stage: e.target.value as LeadDoc["stage"] })}>
            <option value="captured">New</option>
            <option value="qualified">Contacted</option>
            <option value="meeting_scheduled">Engaged</option>
            <option value="meeting_done">Meeting</option>
            <option value="closed_won">Outcome (Won)</option>
            <option value="closed_lost">Outcome (Lost)</option>
          </select>
        </div>
      </div>

      <div className="card detail-block">
        <h3>Notes</h3>
        <textarea className="detail-note-input" value={textNote} onChange={(e) => setTextNote(e.target.value)} placeholder="Add context note" />
        <div className="toolbar detail-toolbar">
          <button onClick={addTextNote}>Add Text Note</button>
          <button onClick={toggleRecording}>{recording ? "Stop Recording" : "Record Audio Note"}</button>
          <input
            ref={imageInputRef}
            className="sr-only"
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              if (file) void addBusinessCardImage(file);
            }}
          />
          <button
            onClick={() => imageInputRef.current?.click()}
            disabled={busy}
            title={busy ? "Working…" : "Upload or capture business card photo"}
          >
            {busy ? "Adding Photo…" : "Business Card Photo"}
          </button>
        </div>
        {error ? <p className="error">{error}</p> : null}
      </div>

      <div className="card detail-block">
        <h3>Timeline</h3>
        <ul className="list detail-timeline">
          {timeline.map((item) => (
            <TimelineItem key={item._id} item={item} onRefresh={load} onLeadChanged={setLead} />
          ))}
        </ul>
      </div>
    </section>
  );
}

function TimelineItem({
  item,
  onRefresh,
  onLeadChanged,
}: {
  item: NoteDoc;
  onRefresh: () => Promise<void>;
  onLeadChanged: (lead: LeadDoc | null) => void;
}) {
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  useEffect(() => {
    let mounted = true;
    async function loadAudio() {
      if (item.type !== "note" || item.kind !== "audio") return;
      const blob = await core.getAudioBlob(item._id);
      if (blob && mounted) {
        setAudioUrl(URL.createObjectURL(blob));
      }
    }
    loadAudio();
    return () => {
      mounted = false;
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [item._id, item.type]);

  useEffect(() => {
    let mounted = true;
    async function loadImage() {
      if (item.type !== "note" || item.kind !== "image") return;
      const blob = await core.getImageBlob(item._id);
      if (blob && mounted) {
        setImageUrl(URL.createObjectURL(blob));
      }
    }
    loadImage();
    return () => {
      mounted = false;
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    };
  }, [item._id, item.type]);

  async function applyOcrToLead(note: NoteDoc) {
    if (!note.ocrExtracted) return;

    const patch: Partial<LeadDoc> = {};
    const extracted = note.ocrExtracted;
    if (typeof extracted.name === "string" && extracted.name.trim()) patch.name = extracted.name.trim();
    if (typeof extracted.company === "string" && extracted.company.trim()) patch.company = extracted.company.trim();
    if (typeof extracted.role === "string" && extracted.role.trim()) patch.role = extracted.role.trim();
    if (typeof extracted.phone === "string" && extracted.phone.trim()) patch.phone = extracted.phone.trim();
    if (typeof extracted.email === "string" && extracted.email.trim()) patch.email = extracted.email.trim();
    if (typeof extracted.city === "string" && extracted.city.trim()) patch.city = extracted.city.trim();

    if (Object.keys(patch).length === 0) return;

    try {
      setActionBusy(true);
      const updated = await core.updateLead(note.leadId, patch, "operator");
      onLeadChanged(updated);
      await onRefresh();
    } finally {
      setActionBusy(false);
    }
  }

  async function retryTranscript(noteId: string) {
    try {
      setActionBusy(true);
      await core.retryTranscript(noteId);
      await onRefresh();
    } finally {
      setActionBusy(false);
    }
  }

  async function retryOcr(noteId: string) {
    try {
      setActionBusy(true);
      await core.retryOcr(noteId);
      await onRefresh();
    } finally {
      setActionBusy(false);
    }
  }

  return (
    <li>
      <div className="note-header">
        <strong>Note ({item.kind})</strong>
        <span className="note-time">{item.createdAt}</span>
      </div>

      {item.kind === "text" ? <p>{item.text}</p> : null}

      {item.kind === "audio" ? (
        <div className="note-block">
          {audioUrl ? <audio controls src={audioUrl} /> : <p className="note-muted">Loading audio…</p>}

          {item.transcriptStatus && item.transcriptStatus !== "none" ? (
            <div className="note-status">
              <span className="note-muted">Transcript:</span>
              <strong>{item.transcriptStatus}</strong>
              {item.transcriptStatus === "error" ? (
                <span className="note-muted">{item.transcriptError || "Unknown error"}</span>
              ) : null}
              {item.transcriptStatus === "error" ? (
                <button disabled={actionBusy} onClick={() => void retryTranscript(item._id)}>
                  Retry
                </button>
              ) : null}
            </div>
          ) : (
            <div className="note-status">
              <span className="note-muted">Transcript:</span>
              <strong>pending</strong>
            </div>
          )}

          {item.transcriptStatus === "done" && item.transcriptText ? (
            <p className="note-transcript">{item.transcriptText}</p>
          ) : null}
        </div>
      ) : null}

      {item.kind === "image" ? (
        <div className="note-block">
          {imageUrl ? (
            <img className="note-image" src={imageUrl} alt="Captured business card" />
          ) : (
            <p className="note-muted">Loading image…</p>
          )}

          {item.ocrStatus && item.ocrStatus !== "none" ? (
            <div className="note-status">
              <span className="note-muted">OCR:</span>
              <strong>{item.ocrStatus}</strong>
              {item.ocrStatus === "error" ? (
                <span className="note-muted">{item.ocrError || "Unknown error"}</span>
              ) : null}
              {item.ocrStatus === "error" ? (
                <button disabled={actionBusy} onClick={() => void retryOcr(item._id)}>
                  Retry
                </button>
              ) : null}
            </div>
          ) : (
            <div className="note-status">
              <span className="note-muted">OCR:</span>
              <strong>pending</strong>
            </div>
          )}

          {item.ocrStatus === "done" && item.ocrExtracted ? (
            <div className="note-extract">
              <div className="note-extract-grid">
                {item.ocrExtracted.name ? (
                  <div>
                    <small>Name</small>
                    <div>{item.ocrExtracted.name}</div>
                  </div>
                ) : null}
                {item.ocrExtracted.company ? (
                  <div>
                    <small>Company</small>
                    <div>{item.ocrExtracted.company}</div>
                  </div>
                ) : null}
                {item.ocrExtracted.role ? (
                  <div>
                    <small>Role</small>
                    <div>{item.ocrExtracted.role}</div>
                  </div>
                ) : null}
                {item.ocrExtracted.phone ? (
                  <div>
                    <small>Phone</small>
                    <div>{item.ocrExtracted.phone}</div>
                  </div>
                ) : null}
                {item.ocrExtracted.email ? (
                  <div>
                    <small>Email</small>
                    <div>{item.ocrExtracted.email}</div>
                  </div>
                ) : null}
                {item.ocrExtracted.city ? (
                  <div>
                    <small>City</small>
                    <div>{item.ocrExtracted.city}</div>
                  </div>
                ) : null}
              </div>
              <div className="toolbar compact">
                <button disabled={actionBusy} onClick={() => void applyOcrToLead(item)}>
                  Apply to lead
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
