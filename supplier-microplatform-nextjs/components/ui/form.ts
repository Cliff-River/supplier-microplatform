const focusVisibleClass =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600";

export const inputClass = `w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition-colors placeholder:text-slate-400 focus-visible:border-blue-600 ${focusVisibleClass} aria-invalid:border-red-500 disabled:bg-slate-50 disabled:text-slate-500`;

export const labelClass = "text-sm font-medium text-slate-700";

export const hintClass = "mt-1 text-xs text-slate-400";

export const errorClass = "mt-1 text-xs text-red-600";

export const primaryButtonClass = `inline-flex items-center justify-center rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 active:bg-blue-800 ${focusVisibleClass} disabled:cursor-not-allowed disabled:opacity-60`;

export const secondaryButtonClass = `inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:border-slate-400 hover:bg-slate-100 active:bg-slate-200 ${focusVisibleClass} disabled:cursor-not-allowed disabled:opacity-60`;

export const dangerButtonClass = `inline-flex items-center justify-center rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 transition-colors hover:border-red-300 hover:bg-red-100 active:bg-red-200 ${focusVisibleClass} disabled:cursor-not-allowed disabled:opacity-60`;

export const smallButtonClass = `inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:border-slate-400 hover:bg-slate-50 hover:text-slate-900 active:bg-slate-100 ${focusVisibleClass} disabled:cursor-not-allowed disabled:opacity-60`;
