import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { triggerHaptic } from '../bridge/native';

export function ChunkyButton({
  variant = 'yellow',
  children,
  onClick,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'yellow' | 'green' | 'brown' | 'cream';
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`chunky-btn ${variant} ${className}`.trim()}
      onClick={(e) => {
        triggerHaptic('light');
        onClick?.(e);
      }}
      {...rest}
    >
      {children}
    </button>
  );
}
