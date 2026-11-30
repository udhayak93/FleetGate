import React from 'react';
import { ChevronDown } from 'lucide-react';

export const CustomSelect = ({
  value,
  onChange,
  children,
  className = '',
  iconClassName = '',
  disabled = false,
  title,
  id,
  name,
  required,
  placeholder = 'Select option...',
}) => {
  // Extract children array to find matching selected option
  const childrenArray = React.Children.toArray(children).flatMap(child => {
    if (child && child.type === React.Fragment) {
      return React.Children.toArray(child.props.children);
    }
    return child ? [child] : [];
  });

  const selectedChild = childrenArray.find(
    child => child?.props && String(child.props.value) === String(value)
  );

  const displayLabel = selectedChild?.props?.children ?? (value || placeholder);

  return (
    <div
      className={`relative inline-flex items-center justify-between overflow-hidden transition-colors ${
        disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
      } ${className}`}
    >
      <span className="truncate pr-2 pointer-events-none select-none">
        {displayLabel}
      </span>
      <ChevronDown
        className={`shrink-0 pointer-events-none transition-transform duration-200 ${
          iconClassName || 'w-4 h-4 text-slate-400 dark:text-slate-500'
        }`}
      />
      <select
        id={id}
        name={name}
        value={value}
        onChange={onChange}
        disabled={disabled}
        required={required}
        title={title}
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 disabled:cursor-not-allowed"
      >
        {children}
      </select>
    </div>
  );
};
