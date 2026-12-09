"use client";

import { X } from "lucide-react";
import type { KeyboardEvent } from "react";
import { cn } from "@/lib/cn";

/** Text search with a clear button. The button shows once there is something to clear. */
export function SearchBox({
  value,
  onChange,
  placeholder,
  boxClassName,
  className,
  ariaLabel,
  autoFocus,
  onKeyDown,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  boxClassName?: string;
  className?: string;
  ariaLabel?: string;
  autoFocus?: boolean;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
}) {
  return (
    <span className={cn("relative block min-w-0", boxClassName)}>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel || placeholder || "Search"}
        type="search"
        autoFocus={autoFocus}
        onKeyDown={onKeyDown}
        className={cn(
          "w-full [&::-webkit-search-cancel-button]:appearance-none",
          value && "pr-7",
          className,
        )}
      />
      {value ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => onChange("")}
          className="absolute top-1/2 right-1 grid size-5 -translate-y-1/2 place-items-center rounded text-[#1b2433] hover:bg-muted"
        >
          <X className="size-3.5" />
        </button>
      ) : null}
    </span>
  );
}
