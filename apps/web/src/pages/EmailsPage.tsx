import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle, Check, Clock, Copy, Download, FileText, Info, Loader2, Mail, PenLine,
  RotateCcw, Send, Sparkles, Trash2, X,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useDocumentTitle } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import { Button, Card, ConfirmDialog, Field, InlineNotice, Input, Modal, PageHeader, Pill, Select, Textarea } from "../components/ui";
import { cn, downloadBlob, providerDisplayName, safeFilename, timeAgo, uid } from "../lib/utils";

/* ------------------------------ Options ----------------------------- */

type RecipientType = "professor" | "advisor" | "registrar" | "housing" | "other";
type Purpose = "extension" | "office_hours" | "recommendation" | "registrar" | "housing" | "general";
type ToneId = "formal" | "warm" | "concise" | "assertive";

interface FormState {
  recipientType: RecipientType;
  purpose: Purpose;
  tone: ToneId;
  recipientName: string;
  course: string;
  details: string;
  senderName: string;
}

interface DraftRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  form: FormState;
  toneLabel: string;
  purposeLabel: string;
  subject: string;
  body: string;
  tips: string[];
  mock: boolean;
}

const RECIPIENT_OPTIONS: { value: RecipientType; label: string }[] = [
  { value: "professor", label: "A professor or instructor" },
  { value: "advisor", label: "My academic advisor" },
  { value: "registrar", label: "The registrar’s office" },
  { value: "housing", label: "Housing or residence life" },
  { value: "other", label: "Someone else on campus" },
];

const PURPOSE_OPTIONS: { value: Purpose; label: string; helper: string }[] = [
  { value: "extension", label: "Extension or deadline request", helper: "Ask for more time and propose a new date." },
  { value: "office_hours", label: "Office hours or course question", helper: "Ask to meet or ask a focused question." },
  { value: "recommendation", label: "Recommendation request", helper: "Ask for a letter, with deadlines and context." },
  { value: "registrar", label: "Registrar or record question", helper: "Ask about a form, hold, or your record." },
  { value: "housing", label: "Housing question", helper: "Ask about your room, assignment, or a repair." },
  { value: "general", label: "General question", helper: "A simple, clear question to a campus office." },
];

const TONES: { id: ToneId; label: string; hint: string; send: string }[] = [
  { id: "formal", label: "Formal", hint: "Polite, structured", send: "Professional" },
  { id: "warm", label: "Warm", hint: "Friendly and human", send: "Warm" },
  { id: "concise", label: "Concise", hint: "Short and direct", send: "Brief" },
  { id: "assertive", label: "Assertive", hint: "Clear ask, respectful", send: "Professional" },
];

const HISTORY_KEY = "bluebook-email-drafts-v1";

function purposeLabel(value: Purpose): string {
  return PURPOSE_OPTIONS.find((item) => item.value === value)?.label ?? "Email";
}
function recipientLabel(value: RecipientType): string {
  return RECIPIENT_OPTIONS.find((item) => item.value === value)?.label ?? "Recipient";
}
function defaultForm(senderName: string): FormState {
  return { recipientType: "professor", purpose: "extension", tone: "formal", recipientName: "", course: "", details: "", senderName };
}

function loadDrafts(): DraftRecord[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Partial<DraftRecord> => Boolean(item && typeof item === "object" && typeof (item as DraftRecord).id === "string" && typeof (item as DraftRecord).body === "string"))
      .map((item) => ({
        id: String(item.id),
        createdAt: String(item.createdAt ?? new Date().toISOString()),
        updatedAt: String(item.updatedAt ?? item.createdAt ?? new Date().toISOString()),
        form: { ...defaultForm(""), ...(item.form ?? {}) } as FormState,
        toneLabel: String(item.toneLabel ?? "Formal"),
        purposeLabel: String(item.purposeLabel ?? "Email"),
        subject: String(item.subject ?? ""),
        body: String(item.body ?? ""),
        tips: Array.isArray(item.tips) ? item.tips.map(String) : [],
        mock: Boolean(item.mock),
      }))
      .slice(0, 20);
  } catch {
    return [];
  }
}

/* ------------------------------- Page ------------------------------- */

export default function EmailsPage() {
  useDocumentTitle("Email drafts");
  const { profile, provider, toast } = useApp();
  const [form, setForm] = useState<FormState>(() => defaultForm(profile.displayName ?? ""));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  const [drafts, setDrafts] = useState<DraftRecord[]>(() => loadDrafts());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [tips, setTips] = useState<string[]>([]);
  const [draftMock, setDraftMock] = useState(false);
  const [editorError, setEditorError] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DraftRecord | null>(null);
  const [draftToLoad, setDraftToLoad] = useState<DraftRecord | null>(null);

  const editorRef = useRef<HTMLDivElement>(null);

  // Keep the sender name in sync with the profile until the student edits it.
  const senderTouched = useRef(false);
  useEffect(() => {
    if (!senderTouched.current && profile.displayName) {
      setForm((current) => (current.senderName ? current : { ...current, senderName: profile.displayName }));
    }
  }, [profile.displayName]);

  // Save draft history to this device. Offline-friendly and private by default.
  useEffect(() => {
    try {
      window.localStorage.setItem(HISTORY_KEY, JSON.stringify(drafts.slice(0, 20)));
    } catch {
      // Storage can be full or disabled in private mode; drafts still work for this visit.
    }
  }, [drafts]);

  const currentTone = TONES.find((item) => item.id === form.tone) ?? TONES[0];
  const hasDraft = Boolean(selectedId) && Boolean(subject || body);
  const wordCount = useMemo(() => (body.trim() ? (body.trim().match(/\S+/g) ?? []).length : 0), [body]);
  const charCount = body.length;

  const setField = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: "" }));
    setFormError("");
  };

  const validate = (): boolean => {
    const next: Record<string, string> = {};
    if (form.recipientName.trim().length > 80) next.recipientName = "Keep the recipient name under 80 characters.";
    if (form.course.trim().length > 80) next.course = "Keep the course or program name under 80 characters.";
    if (form.senderName.trim().length > 80) next.senderName = "Keep your name under 80 characters.";
    if (form.details.trim().length < 12) next.details = "Add a few specific details below — at least one sentence — so the draft is not just a template.";
    if (form.details.length > 4000) next.details = "That is a lot of detail. Keep it under 4,000 characters and put longer documents in an attachment.";
    setErrors(next);
    if (Object.keys(next).length > 0) {
      document.getElementById(`email-${Object.keys(next)[0]}`)?.focus();
      return false;
    }
    return true;
  };

  const generateDraft = async () => {
    if (!validate()) return;
    setBusy(true);
    setFormError("");
    setEditorError("");
    const purpose = form.purpose;
    const serverType: string =
      purpose === "general"
        ? form.recipientType === "housing"
          ? "housing"
          : form.recipientType === "registrar"
            ? "registrar"
            : "office_hours"
        : purpose;
    const payload = {
      type: serverType,
      tone: currentTone.send,
      requestedTone: currentTone.label,
      recipientType: form.recipientType,
      recipient: form.recipientName.trim(),
      sender: form.senderName.trim() || "Student",
      course: form.course.trim(),
      details: form.details.trim(),
    };
    try {
      const response = await api<{ result: { subject: string; body: string; tips: string[] }; mock?: boolean }>("/api/ai/task", {
        method: "POST",
        body: { task: "email", payload },
        queue: false,
        cache: false,
      });
      const result = response.result;
      if (!result || !result.body) {
        setFormError("The draft came back empty. Try again, or add a little more detail.");
        return;
      }
      const newSubject = result.subject || "Quick question";
      const newBody = result.body;
      const newTips = Array.isArray(result.tips) ? result.tips.map(String) : [];
      const now = new Date().toISOString();
      const formSnapshot: FormState = { ...form, senderName: form.senderName.trim() };
      const existing = selectedId ? drafts.find((item) => item.id === selectedId) : undefined;
      const record: DraftRecord = {
        id: existing?.id ?? uid("draft"),
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        form: formSnapshot,
        toneLabel: currentTone.label,
        purposeLabel: purposeLabel(purpose),
        subject: newSubject,
        body: newBody,
        tips: newTips,
        mock: Boolean(response.mock),
      };
      setDrafts((current) => [record, ...current.filter((item) => item.id !== record.id)].slice(0, 20));
      setSelectedId(record.id);
      setSubject(newSubject);
      setBody(newBody);
      setTips(newTips);
      setDraftMock(Boolean(response.mock));
      toast(existing ? "Draft regenerated and saved." : "Draft ready. Edit it before you send.", "success");
      window.setTimeout(() => editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
    } catch (err) {
      const message = errorMessage(err);
      if (message) {
        setFormError(message);
        toast(message, "danger");
      }
    } finally {
      setBusy(false);
    }
  };

  const updateSelectedDraft = (patch: Partial<Pick<DraftRecord, "subject" | "body">>) => {
    if (!selectedId) return;
    setDrafts((current) =>
      current.map((item) => (item.id === selectedId ? { ...item, ...patch, updatedAt: new Date().toISOString() } : item)),
    );
  };

  const onSubjectChange = (value: string) => {
    setSubject(value);
    setEditorError("");
    updateSelectedDraft({ subject: value });
  };
  const onBodyChange = (value: string) => {
    setBody(value);
    setEditorError("");
    updateSelectedDraft({ body: value });
  };

  const newDraft = () => {
    setSelectedId(null);
    setSubject("");
    setBody("");
    setTips([]);
    setDraftMock(false);
    setEditorError("");
    const fresh = defaultForm(profile.displayName ?? "");
    fresh.tone = form.tone;
    setForm(fresh);
    setErrors({});
    setFormError("");
    senderTouched.current = false;
    toast("Blank draft started. Fill in the details and generate.", "info");
    document.getElementById("email-details")?.focus();
  };

  const resetForm = () => {
    const fresh = defaultForm(profile.displayName ?? "");
    setForm(fresh);
    setErrors({});
    setFormError("");
    senderTouched.current = false;
  };

  const requestLoadDraft = (draft: DraftRecord) => {
    if (draft.id === selectedId) {
      editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    setDraftToLoad(draft);
  };

  const loadDraft = (draft: DraftRecord) => {
    setSelectedId(draft.id);
    setSubject(draft.subject);
    setBody(draft.body);
    setTips(draft.tips ?? []);
    setDraftMock(draft.mock);
    setEditorError("");
    setErrors({});
    setFormError("");
    setForm({ ...defaultForm(profile.displayName ?? ""), ...draft.form });
    senderTouched.current = true;
    setDraftToLoad(null);
    window.setTimeout(() => editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
  };

  const deleteDraft = () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDrafts((current) => current.filter((item) => item.id !== target.id));
    if (selectedId === target.id) {
      setSelectedId(null);
      setSubject("");
      setBody("");
      setTips([]);
      setDraftMock(false);
    }
    setDeleteTarget(null);
    toast("Draft deleted from history.", "success");
  };

  const copyText = async (key: string, label: string, text: string) => {
    if (!text.trim()) {
      toast("There is nothing to copy yet.", "info");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 1800);
      toast(`${label} copied.`, "success");
    } catch {
      toast("Could not copy automatically. Select the text and copy it.", "info");
    }
  };

  const downloadTxt = () => {
    const full = [
      `Subject: ${subject}`,
      "",
      body,
      "",
      "---",
      "Draft saved from Blue Book. Review every line before sending.",
      tips.length > 0 ? `\nTips:\n${tips.map((tip) => `- ${tip}`).join("\n")}` : "",
    ].join("\n");
    const filename = `${safeFilename(`${form.purpose}-${form.recipientName || purposeLabel(form.purpose)}`, "email-draft")}.txt`;
    downloadBlob(filename, full, "text/plain;charset=utf-8");
    toast("Text file downloaded.", "success");
  };

  const mailtoHref = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  const mailtoTooLong = mailtoHref.length > 1900;
  const selectedDraft = selectedId ? drafts.find((item) => item.id === selectedId) : undefined;

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Personal AI"
        title="Email drafts."
        description="Draft an extension request, office hours question, recommendation ask, or housing note in a tone that sounds like you. Always edit before you send."
        actions={
          <>
            <Pill tone={provider.mock ? "lemon" : "success"} icon={<Sparkles className="h-3 w-3" aria-hidden="true" />}>{provider.mock ? "Mock AI" : providerDisplayName(provider.name)}</Pill>
            <Button variant="secondary" icon={<PenLine className="h-4 w-4" />} onClick={newDraft}>New draft</Button>
          </>
        }
      />

      <InlineNotice tone="info" className="mb-5">
        <strong className="font-semibold">Blue Book never sends email for you.</strong> It cannot see your inbox or send on your behalf. You review, edit, and send the message yourself from your own email app. Drafts are saved only on this device.
      </InlineNotice>

      <div className="grid gap-5 lg:grid-cols-12">
        {/* ----------------------------- Compose ------------------------- */}
        <Card className="p-5 sm:p-6 lg:col-span-5">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Mail className="h-5 w-5" aria-hidden="true" /></span>
            <div>
              <h2 className="text-[15px] font-bold text-ink">Tell us what you need</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">A few facts are enough. Placeholders like [new date] stay visible so you can fill them in before sending.</p>
            </div>
          </div>

          <form
            className="mt-5 space-y-4"
            noValidate
            onSubmit={(event) => { event.preventDefault(); void generateDraft(); }}
          >
            {formError && <InlineNotice tone="danger">{formError}</InlineNotice>}

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              <Field label="Who are you writing to?" htmlFor="email-recipientType">
                <Select id="email-recipientType" value={form.recipientType} onChange={(event) => setField("recipientType", event.target.value as RecipientType)}>
                  {RECIPIENT_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </Select>
              </Field>
              <Field label="What is it about?" htmlFor="email-purpose" hint={PURPOSE_OPTIONS.find((item) => item.value === form.purpose)?.helper}>
                <Select id="email-purpose" value={form.purpose} onChange={(event) => setField("purpose", event.target.value as Purpose)}>
                  {PURPOSE_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </Select>
              </Field>
            </div>

            <div>
              <p className="label" id="tone-label">Tone</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4" role="group" aria-labelledby="tone-label">
                {TONES.map((tone) => {
                  const active = form.tone === tone.id;
                  return (
                    <button
                      key={tone.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setField("tone", tone.id)}
                      className={cn("rounded-xl border-2 px-2.5 py-2 text-left transition", active ? "border-primary bg-primary/[0.07]" : "border-line bg-paper/40 hover:border-primary/35")}
                    >
                      <span className={cn("block text-xs font-bold", active ? "text-primary" : "text-ink")}>{tone.label}</span>
                      <span className="mt-0.5 block text-[10px] leading-tight text-muted">{tone.hint}</span>
                    </button>
                  );
                })}
              </div>
              {form.tone === "assertive" && (
                <p className="hint">Assertive keeps the ask direct and respectful. With mock AI it uses the formal template; a live AI key follows the requested tone more closely.</p>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Recipient’s name" htmlFor="email-recipientName" error={errors.recipientName} hint="e.g. Professor Nguyen or Ms. Carter. Leave blank for a placeholder." optional>
                <Input id="email-recipientName" value={form.recipientName} onChange={(event) => setField("recipientName", event.target.value)} placeholder="Professor [Last name]" invalid={Boolean(errors.recipientName)} maxLength={80} autoComplete="off" />
              </Field>
              <Field label="Course or program" htmlFor="email-course" error={errors.course} hint="e.g. BIOL 201 or the Smith Scholarship." optional>
                <Input id="email-course" value={form.course} onChange={(event) => setField("course", event.target.value)} placeholder="BIOL 201" invalid={Boolean(errors.course)} maxLength={80} autoComplete="off" />
              </Field>
            </div>

            <Field label="Your name" htmlFor="email-senderName" error={errors.senderName} hint="Used in the greeting and sign-off.">
              <Input id="email-senderName" value={form.senderName} onChange={(event) => { senderTouched.current = true; setField("senderName", event.target.value); }} placeholder="Your name" invalid={Boolean(errors.senderName)} maxLength={80} autoComplete="name" />
            </Field>

            <Field
              label="The facts to include"
              htmlFor="email-details"
              error={errors.details}
              hint="What happened, what you have already done, and what you are asking for. Dates, assignment names, and your student ID (if needed) help."
            >
              <Textarea
                id="email-details"
                value={form.details}
                onChange={(event) => setField("details", event.target.value)}
                placeholder="e.g. I was in the hospital Tuesday and missed the Problem Set 3 deadline. I have completed questions 1–3 and can turn in the rest by Friday, March 6. Could I have an extension until then?"
                className="min-h-[150px] leading-relaxed"
                maxLength={4000}
                invalid={Boolean(errors.details)}
              />
            </Field>

            <div className="flex flex-col gap-2 sm:flex-row">
              <Button type="submit" size="lg" loading={busy} className="flex-1" icon={!busy ? <Sparkles className="h-4 w-4" /> : undefined}>
                {busy ? "Writing your draft…" : selectedId ? "Regenerate draft" : "Generate draft"}
              </Button>
              <Button type="button" variant="ghost" icon={<RotateCcw className="h-4 w-4" />} onClick={resetForm} disabled={busy}>Reset form</Button>
            </div>
            <p className="text-[11px] leading-relaxed text-muted">
              {provider.mock ? "Mock AI fills a short template from your facts. Add a real AI key on the server for a more natural, tailored draft." : "AI drafts can miss context. Check names, dates, and promises before sending."}
            </p>
          </form>
        </Card>

        {/* ----------------------------- Editor -------------------------- */}
        <div ref={editorRef} className="scroll-mt-24 space-y-5 lg:col-span-7">
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-paper/50 px-4 py-3.5 sm:px-5">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-lemon text-[#12151f]"><PenLine className="h-4 w-4" aria-hidden="true" /></span>
                <div>
                  <p className="text-sm font-bold text-ink">{hasDraft ? "Your draft" : "Draft editor"}</p>
                  <p className="text-[11px] text-muted">{hasDraft ? `${wordCount} words · ${charCount} characters · saved on this device` : "Generate a draft or open one from history"}</p>
                </div>
              </div>
              {hasDraft && (
                <Pill tone={draftMock ? "lemon" : "success"}>{draftMock ? "Mock draft" : "AI draft"}</Pill>
              )}
            </div>

            {!hasDraft ? (
              <div className="flex flex-col items-center justify-center px-5 py-12 text-center sm:px-8">
                <span className="flex h-16 w-16 items-center justify-center rounded-[1.4rem] border-2 border-ink bg-lemon text-[#12151f] shadow-[3px_3px_0_#12151f]">
                  <Mail className="h-7 w-7" aria-hidden="true" />
                </span>
                <h2 className="mt-5 font-display text-3xl leading-[1.05] text-ink">Your draft will appear here.</h2>
                <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">
                  Fill in who you’re writing to, the tone, and the facts on the left. You’ll get an editable subject and message, plus tips for sending. Nothing goes out until you send it from your own email.
                </p>
                <ul className="mx-auto mt-4 grid max-w-md gap-2 text-left text-xs leading-relaxed text-muted">
                  <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Good for extension requests, office hours, recommendations, registrar, and housing.</li>
                  <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Placeholders like [new date] stay in the text so you remember to fill them in.</li>
                  <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Every draft is saved to your local history so you can reuse or edit it later.</li>
                </ul>
              </div>
            ) : (
              <>
                {editorError && <div className="px-5 pt-4 sm:px-6"><InlineNotice tone="danger">{editorError}</InlineNotice></div>}
                <div className="space-y-4 px-5 py-5 sm:px-6">
                  <Field label="Subject line" htmlFor="draft-subject">
                    <Input id="draft-subject" value={subject} onChange={(event) => onSubjectChange(event.target.value)} placeholder="Subject" maxLength={200} className="font-semibold" />
                  </Field>
                  <div>
                    <label htmlFor="draft-body" className="label">Message body</label>
                    <Textarea
                      id="draft-body"
                      value={body}
                      onChange={(event) => onBodyChange(event.target.value)}
                      className="min-h-[300px] bg-raised text-[15px] leading-[1.75]"
                      maxLength={12000}
                      placeholder="Your email message…"
                    />
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
                      <span>Edit freely. Changes save automatically to this draft.</span>
                      <span>{selectedDraft ? `Updated ${timeAgo(selectedDraft.updatedAt)}` : "Draft ready"}</span>
                    </div>
                  </div>
                  {body.includes("[") && (
                    <InlineNotice tone="warning">
                      <strong className="font-semibold">Check the bracketed placeholders.</strong> Replace anything in [square brackets] with your real details, or delete it, before you send.
                    </InlineNotice>
                  )}
                </div>
                <div className="flex flex-wrap gap-2 border-t border-line bg-paper/40 px-5 py-4 sm:px-6">
                  <Button
                    icon={copiedKey === "all" ? <Check className="h-4 w-4 text-success" /> : <Copy className="h-4 w-4" />}
                    onClick={() => void copyText("all", "Subject and message", `Subject: ${subject}\n\n${body}`)}
                  >
                    {copiedKey === "all" ? "Copied" : "Copy draft"}
                  </Button>
                  <Button
                    variant="secondary"
                    icon={copiedKey === "body" ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
                    onClick={() => void copyText("body", "Message body", body)}
                  >
                    {copiedKey === "body" ? "Copied" : "Copy message only"}
                  </Button>
                  <Button variant="secondary" icon={<Download className="h-3.5 w-3.5" />} onClick={downloadTxt}>.txt file</Button>
                  {mailtoTooLong ? (
                    <span className="inline-flex items-center gap-1.5 self-center text-[11px] text-muted">
                      <Info className="h-3.5 w-3.5" aria-hidden="true" /> Too long for an email-app link. Copy and paste instead.
                    </span>
                  ) : (
                    <a href={mailtoHref} className="btn-secondary btn-sm" title="Opens this draft in your email app. Blue Book does not send anything.">
                      <Send className="h-3.5 w-3.5" aria-hidden="true" /> Open in email app
                    </a>
                  )}
                </div>
              </>
            )}
          </Card>

          {hasDraft && tips.length > 0 && (
            <Card className="p-5 sm:p-6">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-coral/15 text-coral"><Info className="h-4 w-4" aria-hidden="true" /></span>
                <div>
                  <h2 className="text-[15px] font-bold text-ink">Before you send</h2>
                  <p className="text-xs text-muted">Quick checks from this draft{selectedDraft?.toneLabel ? ` · ${selectedDraft.toneLabel} tone` : ""}.</p>
                </div>
              </div>
              <ul className="mt-3 space-y-2">
                {tips.map((tip, index) => (
                  <li key={index} className="flex items-start gap-2 text-sm leading-relaxed text-ink/85">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
                    <span>{tip}</span>
                  </li>
                ))}
              </ul>
              {draftMock && (
                <InlineNotice tone="mock" className="mt-3">
                  Mock AI fills a template using the facts you entered. It does not know your professor’s policies or your school’s rules. Check the course syllabus and your student handbook, and add a real AI key for a more tailored draft.
                </InlineNotice>
              )}
              <div className="mt-4 rounded-xl bg-paper px-3.5 py-3 text-xs leading-relaxed text-muted">
                <strong className="font-semibold text-ink">Your responsibility:</strong> only include facts that are true. You are in control of every word, and Blue Book never sends email for you.
              </div>
            </Card>
          )}
        </div>
      </div>

      {/* ---------------------------- History --------------------------- */}
      <section className="mt-6" aria-labelledby="email-history-title">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="section-label">On this device</p>
            <h2 id="email-history-title" className="mt-1 text-[15px] font-bold text-ink">Draft history</h2>
            <p className="mt-0.5 text-xs text-muted">Saved in this browser only, so you can reuse or refine a message. Delete any draft you don’t need.</p>
          </div>
          <span className="rounded-full bg-ink/[0.07] px-2.5 py-1 text-xs font-bold text-muted">{drafts.length} saved</span>
        </div>

        {drafts.length === 0 ? (
          <Card className="px-5 py-8 text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-paper text-muted"><Clock className="h-6 w-6" aria-hidden="true" /></span>
            <p className="mt-3 text-sm font-semibold text-ink">No drafts saved yet</p>
            <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted">Generate your first email draft and it will show up here for later.</p>
          </Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {drafts.map((draft) => {
              const active = draft.id === selectedId;
              return (
                <article key={draft.id} className={cn("card flex flex-col p-4 transition", active ? "border-primary/50 bg-primary/[0.035]" : "hover:border-primary/30")}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Pill tone={draft.mock ? "lemon" : "success"} className="!text-[10px]">{draft.toneLabel}</Pill>
                      <Pill tone="muted" className="!text-[10px]">{draft.purposeLabel}</Pill>
                    </div>
                    <button
                      type="button"
                      className="btn-icon h-7 w-7 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger"
                      aria-label={`Delete draft: ${draft.subject || "Untitled draft"}`}
                      onClick={() => setDeleteTarget(draft)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <button type="button" onClick={() => requestLoadDraft(draft)} className="mt-2.5 flex-1 text-left">
                    <span className="line-clamp-2 block text-sm font-bold leading-snug text-ink">{draft.subject || "Untitled draft"}</span>
                    <span className="mt-1 line-clamp-2 block text-xs leading-relaxed text-muted">{draft.form.recipientName ? `To ${draft.form.recipientName}` : recipientLabel(draft.form.recipientType)} · {draft.body.replace(/\s+/g, " ").slice(0, 100)}</span>
                  </button>
                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-line/70 pt-2.5">
                    <span className="text-[10px] font-medium text-faint">Updated {timeAgo(draft.updatedAt)}</span>
                    <button type="button" onClick={() => requestLoadDraft(draft)} className="link inline-flex items-center gap-1 text-[11px]">
                      {active ? "Editing now" : "Open draft"} {active ? <Check className="h-3 w-3" aria-hidden="true" /> : <PenLine className="h-3 w-3" aria-hidden="true" />}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} onConfirm={deleteDraft} title="Delete this draft?" confirmLabel="Delete draft">
        <p>“{deleteTarget?.subject || "Untitled draft"}” will be removed from your draft history on this device. This cannot be undone.</p>
      </ConfirmDialog>

      {/* Loading another draft asks first if the current one has unsaved form context. Draft edits save automatically. */}
      <Modal
        open={Boolean(draftToLoad)}
        onClose={() => setDraftToLoad(null)}
        title="Open this draft?"
        description="This loads the draft and its original form details into the editor. Your current draft is already saved in history."
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDraftToLoad(null)}>Cancel</Button>
            <Button onClick={() => { if (draftToLoad) loadDraft(draftToLoad); }}>Open draft</Button>
          </>
        }
      >
        {draftToLoad && (
          <div className="rounded-2xl border border-line bg-paper/50 px-4 py-3">
            <p className="text-sm font-bold text-ink">{draftToLoad.subject || "Untitled draft"}</p>
            <p className="mt-1 text-xs text-muted">{draftToLoad.toneLabel} · {draftToLoad.purposeLabel} · {recipientLabel(draftToLoad.form.recipientType)}</p>
            <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-muted">{draftToLoad.body.replace(/\s+/g, " ")}</p>
          </div>
        )}
      </Modal>
    </div>
  );
}
