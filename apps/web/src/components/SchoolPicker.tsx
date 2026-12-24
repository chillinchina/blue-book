import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { cn } from "../lib/utils";
import { US_SCHOOL_COUNT, searchSchools, type UsSchool } from "../lib/schools";

const MAX_RESULTS = 60;

/**
 * Searchable school picker (ARIA combobox). Shows matching schools with their
 * city and state; typing a name that is not in the list still works, so custom
 * entries and older saved values are kept.
 */
export function SchoolPicker({
  id,
  value,
  onChange,
  invalid,
  describedBy,
  placeholder = "Start typing a school name",
  maxLength = 120,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  invalid?: boolean;
  describedBy?: string;
  placeholder?: string;
  maxLength?: number;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const wrapperRef = useRef<HTMLDivElement>(null);

  const { schools, total } = useMemo(() => searchSchools(value, MAX_RESULTS), [value]);

  useEffect(() => {
    setActive(-1);
  }, [value]);

  useEffect(() => {
    if (!open || active < 0) return;
    document.getElementById(`${listId}-option-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, listId]);

  const choose = (school: UsSchool) => {
    onChange(school.value);
    setOpen(false);
    setActive(-1);
    wrapperRef.current?.querySelector("input")?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActive(schools.length > 0 ? 0 : -1);
      } else {
        setActive((current) => Math.min(current + 1, schools.length - 1));
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActive(schools.length - 1);
      } else {
        setActive((current) => Math.max(current - 1, -1));
      }
    } else if (event.key === "Enter") {
      if (open && active >= 0 && schools[active]) {
        event.preventDefault();
        choose(schools[active]);
      }
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
      setActive(-1);
    }
  };

  const closeIfFocusLeft = (event: React.FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setOpen(false);
      setActive(-1);
    }
  };

  const statusText = open
    ? total === 0
      ? "No schools match."
      : `${total} ${total === 1 ? "school matches" : "schools match"}.`
    : "";

  return (
    <div ref={wrapperRef} className="relative" onBlur={closeIfFocusLeft}>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" aria-hidden="true" />
        <input
          id={id}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={open && schools.length > 0 ? listId : undefined}
          aria-haspopup="listbox"
          aria-autocomplete="list"
          aria-activedescendant={open && active >= 0 ? `${listId}-option-${active}` : undefined}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className={cn("input pl-9", invalid && "input-error")}
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          maxLength={maxLength}
        />
      </div>
      <span className="sr-only" role="status" aria-live="polite">
        {statusText}
      </span>
      {open && (
        <div className="absolute left-0 right-0 z-40 mt-1.5 overflow-hidden rounded-xl border border-line bg-surface shadow-lift">
          {schools.length === 0 ? (
            <p className="px-3.5 py-3 text-sm leading-relaxed text-muted">
              No school matches “{value.trim()}”. You can keep the name you typed.
            </p>
          ) : (
            <ul
              id={listId}
              role="listbox"
              aria-label="U.S. schools"
              className="max-h-72 overflow-y-auto py-1"
              onMouseDown={(event) => event.preventDefault()}
            >
              {schools.map((school, index) => (
                <li
                  key={`${school.value}|${index}`}
                  id={`${listId}-option-${index}`}
                  role="option"
                  aria-selected={index === active}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => choose(school)}
                  className={cn(
                    "cursor-pointer px-3.5 py-2.5 text-sm transition",
                    index === active ? "bg-primary/10" : "hover:bg-paper",
                  )}
                >
                  <span className="block font-semibold leading-snug text-ink">{school.name}</span>
                  <span className="mt-0.5 block text-xs text-muted">
                    {school.city}, {school.state}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="border-t border-line bg-paper/60 px-3.5 py-2 text-[11px] leading-relaxed text-muted" aria-hidden="true">
            {total === 0
              ? `${US_SCHOOL_COUNT.toLocaleString("en-US")} U.S. schools in the list`
              : total > schools.length
                ? `Showing ${schools.length} of ${total.toLocaleString("en-US")} matches. Keep typing to narrow the list.`
                : `${total.toLocaleString("en-US")} ${total === 1 ? "match" : "matches"}`}
          </div>
        </div>
      )}
    </div>
  );
}
