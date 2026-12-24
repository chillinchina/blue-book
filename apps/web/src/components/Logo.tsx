import React from "react";
import { cn } from "../lib/utils";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={cn("h-9 w-9", className)} role="img" aria-label="Blue Book">
      <rect width="64" height="64" rx="16" fill="rgb(var(--primary))" />
      <circle cx="49" cy="15" r="8" fill="rgb(var(--lemon))" />
      <path d="M14 18c0-2.2 1.8-4 4-4h9c3 0 5.5 2.5 5.5 5.5V49c0 2.8-2.2 5-5 5h-9.5c-2.2 0-4-1.8-4-4V18z" fill="#fff8e8" />
      <path d="M50 18c0-2.2-1.8-4-4-4h-9c-3 0-5.5 2.5-5.5 5.5V49c0 2.8 2.2 5 5 5H46c2.2 0 4-1.8 4-4V18z" fill="#f4f1ea" />
      <path d="M32 20v28" stroke="#12151f" strokeWidth="2" strokeLinecap="round" />
      <path d="M19 25h8M19 31h8M19 37h6M39 25h7M39 31h7M39 37h5" stroke="rgb(var(--primary))" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M41 12v11l4-3 4 3V12z" fill="#ff7a59" stroke="#12151f" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  );
}

export function Wordmark({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark className={compact ? "h-8 w-8" : "h-9 w-9"} />
      <span className="flex flex-col leading-none">
        <span className="font-display text-[1.65rem] leading-[0.9] tracking-[-0.01em] text-ink">Blue Book</span>
        {!compact && <span className="mt-1 text-[9px] font-bold uppercase tracking-[0.2em] text-muted">study, calmly</span>}
      </span>
    </span>
  );
}
