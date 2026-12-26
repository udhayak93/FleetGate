import React from 'react';
import { LogOut } from 'lucide-react';

/**
 * Standardized responsive Logout button used consistently across every FleetGate screen,
 * header, sidebar, drawer, and modal.
 * - Desktop & Laptop (lg+ / >= 1024px): Displays Logout icon + full "Logout" label.
 * - Tablet & Mobile (< 1024px): Displays Logout icon only to prevent header crowding/overflow.
 */
export const ResponsiveLogoutButton = ({
  onClick,
  title = 'Logout',
  ariaLabel = 'Logout',
  forceIconOnly = false,
  className = '',
  iconClassName = 'w-4 h-4 shrink-0',
  labelClassName = '',
  disabled = false
}) => {
  const labelVisibility = forceIconOnly ? 'hidden' : 'hidden lg:inline whitespace-nowrap';

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      className={
        className ||
        'h-9 px-2.5 lg:px-3.5 rounded-xl bg-slate-100 hover:bg-[#E34B3F]/10 hover:text-[#E34B3F] hover:border-[#E34B3F]/30 dark:bg-[#1B2640] dark:hover:bg-[#24324D] text-slate-700 dark:text-slate-200 text-xs font-semibold border border-slate-200 dark:border-[#24324D] transition shadow-xs inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50'
      }
    >
      <LogOut className={iconClassName} aria-hidden="true" />
      <span className={`${labelVisibility} ${labelClassName}`.trim()}>Logout</span>
    </button>
  );
};
