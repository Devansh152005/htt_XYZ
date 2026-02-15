import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { LeadInput } from "@finideas/core";
import { core } from "../services/core";
import { extractLeadFromText } from "../lib/contactExtraction";

const initialForm: LeadInput = {
  name: "",
  company: "",
  role: "",
  phone: "",
  email: "",
  city: "",
  tags: [],
  source: "stall",
  eventName: "",
  capturedBy: "",
};

export function NewLeadPage() {
  const navigate = useNavigate();
  const [form, setForm] = useState<LeadInput>(initialForm);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string>("");
  const [scanError, setScanError] = useState<string>("");
  const [ocrLoading, setOcrLoading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const ocrInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioStartRef = useRef<number>(0);

  function setField<K extends keyof LeadInput>(field: K, value: LeadInput[K]) {
    setForm((current: LeadInput) => ({ ...current, [field]: value }));
  }

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      const lead = await core.createLead(
        {
          ...form,
          tags: form.tags,
        },
        form.capturedBy || "operator",
      );

      if (form.source === "field" && audioBlob) {
        await core.addAudioNote(lead._id, form.capturedBy || "operator", audioBlob);
      }

      setStatus("Saved offline successfully.");
      navigate(`/lead/${encodeURIComponent(lead._id)}`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Failed to save lead");
    } finally {
      setSaving(false);
    }
  }

  function applyAutofill(data: Partial<LeadInput>) {
    setForm((current) => ({
      ...current,
      name: data.name || current.name,
      phone: data.phone || current.phone,
      email: data.email || current.email,
      company: data.company || current.company,
      role: data.role || current.role,
      city: data.city || current.city,
      tags: data.tags && data.tags.length > 0 ? data.tags : current.tags,
    }));
  }

  async function runOcr(file: File) {
    setScanError("");
    setOcrLoading(true);
    try {
      const Tesseract = await import("tesseract.js");
      const { data } = await Tesseract.recognize(file, "eng");
      const extracted = extractLeadFromText(data.text || "");
      if (extracted.name || extracted.company || extracted.email || extracted.phone) {
        applyAutofill(extracted);
        setStatus("Autofilled lead from visiting-card OCR.");
      } else {
        setScanError("OCR could not confidently extract fields. Please fill manually.");
      }
    } catch (error) {
      setScanError(error instanceof Error ? error.message : "OCR failed");
    } finally {
      setOcrLoading(false);
      if (ocrInputRef.current) ocrInputRef.current.value = "";
    }
  }

  function applySourceMode(source: LeadInput["source"]) {
    setField("source", source);
    setStatus(source === "stall" ? "Stall mode: fast assisted/self-entry." : "Field mode: quick capture + audio note.");
  }

  async function toggleFieldRecording() {
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      audioStartRef.current = Date.now();
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        setAudioBlob(blob);
        stream.getTracks().forEach((track) => track.stop());
        const seconds = Math.max(1, Math.round((Date.now() - audioStartRef.current) / 1000));
        setStatus(`Field audio note recorded (${seconds}s). It will attach after save.`);
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
      setRecording(true);
    } catch (error) {
      setScanError(error instanceof Error ? error.message : "Microphone access denied");
    }
  }

  return (
    <section className="page-shell new-lead-page">
      <div className="card page-hero new-lead-hero">
        <h2>New Lead</h2>
        <p className="page-subtitle">Create and capture lead details quickly for offline follow-up.</p>
      </div>

      <div className="card soft new-lead-block">
        <h3>Capture Mode</h3>
        <div className="toolbar">
          <button type="button" onClick={() => applySourceMode("stall")} className={form.source === "stall" ? "active-mode" : ""}>
            Stall Mode
          </button>
          <button type="button" onClick={() => applySourceMode("field")} className={form.source === "field" ? "active-mode" : ""}>
            Field Mode
          </button>
        </div>
      </div>

      <div className="card soft new-lead-block">
        <h3>Fast Capture (OCR)</h3>
        <div className="toolbar">
          <input
            ref={ocrInputRef}
            className="sr-only"
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file) void runOcr(file);
            }}
          />
          <button type="button" onClick={() => ocrInputRef.current?.click()} disabled={ocrLoading}>
            {ocrLoading ? "Reading Card..." : "OCR Visiting Card"}
          </button>
          {form.source === "field" ? (
            <button type="button" onClick={toggleFieldRecording}>
              {recording ? "Stop Audio" : audioBlob ? "Re-record Audio" : "Record Audio"}
            </button>
          ) : null}
        </div>
        {audioBlob && form.source === "field" ? <p>Audio note ready to attach after save.</p> : null}
        {scanError ? <p className="error">{scanError}</p> : null}
      </div>

      <form onSubmit={onSubmit} className="card new-lead-form-card">
        <h3>Lead Information</h3>
        <div className="grid-form new-lead-form">
          <input
            placeholder="Name"
            value={form.name}
            onChange={(e) => setField("name", e.target.value)}
            required
            minLength={2}
            maxLength={80}
          />
          <input
            placeholder="Phone"
            type="tel"
            inputMode="tel"
            pattern="^[0-9+()\-\s]{7,20}$"
            title="Phone should contain 7-20 characters using digits or +()- spaces"
            value={form.phone}
            onChange={(e) => setField("phone", e.target.value)}
          />
          <input
            placeholder="Email"
            type="email"
            maxLength={120}
            value={form.email}
            onChange={(e) => setField("email", e.target.value)}
          />
          <input placeholder="Company" maxLength={100} value={form.company} onChange={(e) => setField("company", e.target.value)} />
          <input placeholder="Role" maxLength={80} value={form.role} onChange={(e) => setField("role", e.target.value)} />
          <input placeholder="City" maxLength={80} value={form.city} onChange={(e) => setField("city", e.target.value)} />
          <input
            placeholder="Tags (comma separated)"
            value={form.tags.join(",")}
            onChange={(e) =>
              setField(
                "tags",
                e.target.value
                  .split(",")
                  .map((tag) => tag.trim())
                  .filter(Boolean),
              )
            }
          />
          <select value={form.source} onChange={(e) => setField("source", e.target.value as "stall" | "field") }>
            <option value="stall">Stall</option>
            <option value="field">Field</option>
          </select>
          <input
            placeholder="Event Name"
            value={form.eventName}
            onChange={(e) => setField("eventName", e.target.value)}
            required
            maxLength={120}
          />
          <input
            placeholder="Captured By"
            value={form.capturedBy}
            onChange={(e) => setField("capturedBy", e.target.value)}
            required
            maxLength={80}
          />
        </div>

        <div className="new-lead-actions">
          <button disabled={saving} type="submit" className="btn-primary">
            {saving ? "Saving..." : "Save"}
          </button>
        </div>
      </form>
      {status ? <p>{status}</p> : null}
    </section>
  );
}
