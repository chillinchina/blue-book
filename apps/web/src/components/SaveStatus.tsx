import { AlertCircle, Check, Loader2 } from "lucide-react";
import { InlineNotice } from "./ui";

/** Small save indicator shared by the college-life tool pages. */
export function SaveStatus({ saving, error }: { saving: boolean; error: string }) {
  if (error) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-danger" role="status" aria-live="polite">
        <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> {error}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-muted" role="status" aria-live="polite">
      {saving ? (
        <>
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Saving…
        </>
      ) : (
        <>
          <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" /> Saved
        </>
      )}
    </span>
  );
}

/** Explains a failed save without claiming the edit already reached the account. */
export function SaveErrorNotice({ message, className }: { message: string; className?: string }) {
  if (!message) return null;
  return (
    <InlineNotice tone="warning" className={className}>
      <strong className="font-semibold">Could not save your latest change.</strong> {message} Your edit is still on this screen. Keep the page open and try again.
    </InlineNotice>
  );
}
