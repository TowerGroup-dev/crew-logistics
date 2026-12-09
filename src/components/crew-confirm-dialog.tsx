"use client";

import { cn } from "@/lib/cn";

/** In-app yes/no  -  replaces window.confirm so the browser dialog never pops. */
export function CrewConfirmDialog({
  title,
  message,
  confirmLabel = "Remove",
  cancelLabel = "Cancel",
  danger = true,
  onConfirm,
  onCancel,
}: {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-black/30 p-3 sm:items-center"
      onMouseDown={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-md rounded-[16px] border border-[#e6ebf2] bg-white p-6 font-sans text-[#1b2433] shadow-[0_16px_40px_rgba(15,23,42,0.12)]"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <p className="text-lg font-semibold tracking-tight">{title}</p>
        {message ? <p className="mt-1.5 text-sm text-muted-foreground">{message}</p> : null}
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-10 rounded-[8px] px-3 text-sm font-medium text-[#1b2433] hover:bg-[#f4f6f9]"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            autoFocus
            onClick={onConfirm}
            className={cn(
              "h-10 rounded-[8px] px-4 text-sm font-medium text-white",
              danger ? "bg-rose-700 hover:bg-rose-800" : "bg-[#1b2433]",
            )}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
