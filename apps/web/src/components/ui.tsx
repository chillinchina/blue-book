import React, { createContext, forwardRef, useContext, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, AlertTriangle, Check, Info, Loader2, RefreshCw, X } from "lucide-react";
import { cn } from "../lib/utils";

/* ------------------------------ Button ------------------------------ */

type ButtonVariant = "primary" | "secondary" | "ghost" | "lemon" | "ink" | "danger";
type ButtonSize = "sm" | "md" | "lg" | "icon";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: React.ReactNode;
}

const variantClass: Record<ButtonVariant, string> = {
  primary: "btn-primary",
  secondary: "btn-secondary",
  ghost: "btn-ghost",
  lemon: "btn-lemon",
  ink: "btn-ink",
  danger: "btn-danger",
};
const sizeClass: Record<ButtonSize, string> = { sm: "btn-sm", md: "", lg: "btn-lg", icon: "btn-icon" };

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = "primary", size = "md", loading, icon, children, disabled, type = "button", ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(variantClass[variant], size !== "md" && sizeClass[size], className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : icon}
      {children}
    </button>
  );
});

/* ------------------------------ Surfaces ---------------------------- */

export function Card({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("card", className)} {...props}>
      {children}
    </div>
  );
}

export function Pill({
  tone = "default",
  className,
  children,
  icon,
}: {
  tone?: "default" | "primary" | "lemon" | "danger" | "success" | "muted";
  className?: string;
  children: React.ReactNode;
  icon?: React.ReactNode;
}) {
  const map = { default: "chip", primary: "chip-primary", lemon: "chip-lemon", danger: "chip-danger", success: "chip-success", muted: "chip" };
  return (
    <span className={cn(map[tone], className)}>
      {icon}
      {children}
    </span>
  );
}

export function ProgressBar({ value, className, tone = "primary", label }: { value: number; className?: string; tone?: "primary" | "lemon" | "success" | "danger" | "coral"; label?: string }) {
  const bg = { primary: "bg-primary", lemon: "bg-lemon", success: "bg-success", danger: "bg-danger", coral: "bg-coral" }[tone];
  return (
    <div
      className={cn("h-2 w-full overflow-hidden rounded-full bg-ink/10", className)}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(Math.min(100, Math.max(0, value)))}
      aria-label={label ?? "Progress"}
    >
      <div className={cn("h-full rounded-full transition-[width] duration-500", bg)} style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
    </div>
  );
}

/* ------------------------------ States ------------------------------ */

export function Spinner({ className, label = "Loading" }: { className?: string; label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-muted" role="status">
      <Loader2 className={cn("h-4 w-4 animate-spin", className)} aria-hidden="true" />
      <span className="sr-only sm:not-sr-only">{label}…</span>
    </span>
  );
}

export function LoadingState({ rows = 3, label = "Loading", className }: { rows?: number; label?: string; className?: string }) {
  return (
    <div className={cn("space-y-3", className)} role="status" aria-live="polite" aria-label={label}>
      <span className="sr-only">{label}…</span>
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="card p-5">
          <div className="skeleton h-4 w-1/3" />
          <div className="skeleton mt-3 h-3 w-3/4" />
          {index === 0 && <div className="skeleton mt-3 h-3 w-1/2" />}
        </div>
      ))}
    </div>
  );
}

export function ErrorState({ message, onRetry, className }: { message: string; onRetry?: () => void; className?: string }) {
  if (!message) return null;
  return (
    <div className={cn("card flex flex-col items-start gap-3 border-danger/25 bg-danger/[0.04] p-5 sm:flex-row sm:items-center sm:justify-between", className)} role="alert">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-danger/10 text-danger">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
        </span>
        <div>
          <p className="text-sm font-semibold text-ink">That didn’t load</p>
          <p className="mt-0.5 text-sm text-muted">{message}</p>
        </div>
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("card flex flex-col items-center justify-center px-6 py-12 text-center", className)}>
      {icon && <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-line bg-paper text-primary">{icon}</div>}
      <h3 className="font-display text-2xl leading-tight text-ink">{title}</h3>
      {description && <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">{description}</p>}
      {action && <div className="mt-5 flex flex-wrap items-center justify-center gap-2">{action}</div>}
    </div>
  );
}

/* ------------------------------ Form fields ------------------------- */

export function Field({
  label,
  hint,
  error,
  htmlFor,
  children,
  className,
  optional,
  labelAction,
}: {
  label: string;
  hint?: string;
  error?: string;
  htmlFor?: string;
  children: React.ReactNode;
  className?: string;
  optional?: boolean;
  labelAction?: React.ReactNode;
}) {
  return (
    <div className={className}>
      <div className={cn("flex items-center justify-between gap-3", labelAction && "mb-1.5")}>
        <label className={cn("label", labelAction && "mb-0")} htmlFor={htmlFor}>
          {label} {optional && <span className="font-normal text-faint">(optional)</span>}
        </label>
        {labelAction}
      </div>
      {children}
      {error ? (
        <p id={htmlFor ? `${htmlFor}-error` : undefined} className="error-text" role="alert">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : (
        hint && <p id={htmlFor ? `${htmlFor}-hint` : undefined} className="hint">{hint}</p>
      )}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(function Input({ className, invalid, ...props }, ref) {
  return <input ref={ref} className={cn("input", invalid && "input-error", className)} aria-invalid={invalid || undefined} {...props} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }>(function Textarea({ className, invalid, ...props }, ref) {
  return <textarea ref={ref} className={cn("input min-h-[96px] resize-y leading-relaxed", invalid && "input-error", className)} aria-invalid={invalid || undefined} {...props} />;
});

export const Select = forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }>(function Select({ className, invalid, children, ...props }, ref) {
  return (
    <select ref={ref} className={cn("input appearance-none bg-[length:16px] bg-[right_0.75rem_center] bg-no-repeat pr-9", invalid && "input-error", className)} style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='none' stroke='%236b7280' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m4 6 4 4 4-4'/%3E%3C/svg%3E\")" }} aria-invalid={invalid || undefined} {...props}>
      {children}
    </select>
  );
});

export function Checkbox({ label, description, className, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: React.ReactNode; description?: string }) {
  const id = useId();
  return (
    <label htmlFor={props.id ?? id} className={cn("flex cursor-pointer items-start gap-3 text-sm", className)}>
      <input id={props.id ?? id} type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 rounded border-line accent-[rgb(var(--primary))]" {...props} />
      <span>
        <span className="font-medium text-ink">{label}</span>
        {description && <span className="mt-0.5 block text-xs leading-relaxed text-muted">{description}</span>}
      </span>
    </label>
  );
}

export function Switch({ checked, onChange, label, description, disabled, id, ariaLabel }: { checked: boolean; onChange: (next: boolean) => void; label: React.ReactNode; description?: string; disabled?: boolean; id?: string; ariaLabel?: string }) {
  const autoId = useId();
  const inputId = id ?? autoId;
  return (
    <div className="flex items-start justify-between gap-4">
      <label htmlFor={inputId} className="cursor-pointer">
        <span className="block text-sm font-semibold text-ink">{label}</span>
        {description && <span className="mt-0.5 block text-xs leading-relaxed text-muted">{description}</span>}
      </label>
      <button
        id={inputId}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel ?? (typeof label === "string" ? label : "Toggle")}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn("relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-transparent transition disabled:opacity-50", checked ? "bg-primary" : "bg-ink/15")}
      >
        <span className={cn("inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition", checked ? "translate-x-5.5" : "translate-x-1")} style={{ height: 18, width: 18, transform: `translateX(${checked ? 22 : 4}px)` }} />
      </button>
    </div>
  );
}

/* ------------------------------ Modal ------------------------------- */

const ModalContext = createContext<{ close: () => void }>({ close: () => {} });

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
  hideClose,
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  hideClose?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !hideClose) {
        event.stopPropagation();
        onClose();
      }
      if (event.key === "Tab" && ref.current) {
        const focusable = ref.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), textarea, input:not([type="hidden"]), select, [tabindex]:not([tabindex="-1"])');
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey, true);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.setTimeout(() => {
      const target = ref.current?.querySelector<HTMLElement>("[data-autofocus], input:not([type=hidden]), textarea, select, button:not([data-modal-close])");
      target?.focus();
    }, 30);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, [open, onClose, hideClose]);

  if (!open) return null;
  const maxW = { sm: "max-w-md", md: "max-w-xl", lg: "max-w-3xl", xl: "max-w-5xl" }[size];
  return createPortal(
    <ModalContext.Provider value={{ close: onClose }}>
      <div className="fixed inset-0 z-[80] flex items-end justify-center overflow-y-auto bg-[#080b14]/55 p-0 backdrop-blur-[3px] sm:items-center sm:p-5" onMouseDown={(event) => !hideClose && event.target === event.currentTarget && onClose()}>
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          className={cn("relative my-0 flex max-h-[92dvh] w-full animate-pop-in flex-col rounded-t-3xl border border-line bg-surface shadow-lift sm:my-8 sm:rounded-3xl", maxW)}
        >
          <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4 sm:px-6">
            <div>
              <h2 id={titleId} className="text-lg font-bold leading-tight text-ink sm:text-xl">
                {title}
              </h2>
              {description && <p className="mt-1 text-sm leading-relaxed text-muted">{description}</p>}
            </div>
            {!hideClose && (
              <button type="button" data-modal-close className="btn-icon -mr-2 -mt-1" aria-label="Close dialog" onClick={onClose}>
                <X className="h-5 w-5" />
              </button>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
          {footer && <div className="flex flex-col-reverse gap-2 border-t border-line bg-paper/50 px-5 py-4 sm:flex-row sm:justify-end sm:px-6 sm:rounded-b-3xl">{footer}</div>}
        </div>
      </div>
    </ModalContext.Provider>,
    document.body,
  );
}

/* ------------------------------ Tabs -------------------------------- */

export interface TabItem<T extends string = string> {
  id: T;
  label: string;
  icon?: React.ReactNode;
  count?: number | string;
}

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  className,
  ariaLabel = "Sections",
  variant = "pill",
}: {
  items: TabItem<T>[];
  value: T;
  onChange: (next: T) => void;
  className?: string;
  ariaLabel?: string;
  variant?: "pill" | "underline";
}) {
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const index = items.findIndex((item) => item.id === value);
    let next = index;
    if (event.key === "ArrowRight") next = (index + 1) % items.length;
    if (event.key === "ArrowLeft") next = (index - 1 + items.length) % items.length;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = items.length - 1;
    onChange(items[next].id);
    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    buttons[next]?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className={cn("no-scrollbar flex items-center gap-1 overflow-x-auto", variant === "pill" ? "rounded-full border border-line bg-surface p-1" : "border-b border-line", className)}
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            role="tab"
            type="button"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(item.id)}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[13px] font-semibold transition",
              variant === "pill"
                ? cn("rounded-full px-3.5 py-2", active ? "bg-ink text-paper shadow-sm" : "text-muted hover:bg-ink/[0.05] hover:text-ink")
                : cn("-mb-px border-b-2 px-3 py-2.5", active ? "border-primary text-primary" : "border-transparent text-muted hover:text-ink"),
            )}
          >
            {item.icon}
            {item.label}
            {item.count !== undefined && (
              <span className={cn("rounded-full px-1.5 py-0.5 text-[10px] font-bold", active ? "bg-paper/20 text-paper" : "bg-ink/10 text-muted")}>{item.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------ Headings ---------------------------- */

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  icon,
  className,
}: {
  eyebrow?: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  icon?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between", className)}>
      <div className="min-w-0">
        {eyebrow && <p className="section-label mb-2">{eyebrow}</p>}
        <div className="flex items-center gap-3">
          {icon && <span className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-line bg-surface text-primary sm:flex">{icon}</span>}
          <h1 className="page-title">{title}</h1>
        </div>
        {description && <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted sm:text-[15px]">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function SectionTitle({ title, action, className, description }: { title: React.ReactNode; action?: React.ReactNode; className?: string; description?: string }) {
  return (
    <div className={cn("mb-3 flex items-end justify-between gap-3", className)}>
      <div>
        <h2 className="text-[15px] font-bold tracking-[-0.01em] text-ink">{title}</h2>
        {description && <p className="mt-0.5 text-xs text-muted">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function InlineNotice({
  tone = "info",
  children,
  className,
  action,
}: {
  tone?: "info" | "warning" | "danger" | "success" | "mock";
  children: React.ReactNode;
  className?: string;
  action?: React.ReactNode;
}) {
  const styles = {
    info: "border-primary/20 bg-primary/[0.06] text-ink",
    warning: "border-warning/30 bg-warning/[0.08] text-ink",
    danger: "border-danger/25 bg-danger/[0.06] text-ink",
    success: "border-success/25 bg-success/[0.07] text-ink",
    mock: "border-dashed border-line bg-paper text-muted",
  }[tone];
  const icon = { info: <Info className="h-4 w-4 text-primary" />, warning: <AlertTriangle className="h-4 w-4 text-warning" />, danger: <AlertCircle className="h-4 w-4 text-danger" />, success: <Check className="h-4 w-4 text-success" />, mock: <Info className="h-4 w-4 text-muted" /> }[tone];
  return (
    <div className={cn("flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed sm:text-[13px]", styles, className)}>
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  );
}

/** Confirm dialog reused for destructive actions. */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  children,
  confirmLabel = "Confirm",
  tone = "danger",
  busy,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  children?: React.ReactNode;
  confirmLabel?: string;
  tone?: "danger" | "primary";
  busy?: boolean;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant={tone === "danger" ? "danger" : "primary"} loading={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="text-sm leading-relaxed text-muted">{children}</div>
    </Modal>
  );
}

/** Simple horizontal bar chart for weekly totals (SVG, no chart library needed). */
export function MiniBars({ data, height = 84, tone = "primary", formatValue }: { data: { label: string; value: number }[]; height?: number; tone?: "primary" | "lemon" | "success"; formatValue?: (value: number) => string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const fill = { primary: "fill-[rgb(var(--primary))]", lemon: "fill-[rgb(var(--lemon))]", success: "fill-[rgb(var(--success))]" }[tone];
  const width = 280;
  const gap = 10;
  const barW = (width - gap * (data.length - 1)) / Math.max(1, data.length);
  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-24 w-full overflow-visible" role="img" aria-label="Weekly bar chart">
        {data.map((item, index) => {
          const h = Math.max(3, (item.value / max) * (height - 8));
          const x = index * (barW + gap);
          return (
            <g key={`${item.label}-${index}`}>
              <title>{`${item.label}: ${formatValue ? formatValue(item.value) : item.value}`}</title>
              <rect x={x} y={height - h} width={barW} height={h} rx={5} className={cn(fill, "opacity-90")} />
            </g>
          );
        })}
      </svg>
      <div className="mt-1.5 flex justify-between text-[10px] font-semibold text-muted">
        {data.map((item, index) => (
          <span key={`${item.label}-${index}`} className="flex-1 text-center">
            {item.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/* Keep unused imports from being flagged when this file is tree-shaken in dev. */
void useState;
