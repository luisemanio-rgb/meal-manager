import * as React from 'react';
import { cn } from '@/lib/utils';

const Alert = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & {
    variant?: 'default' | 'destructive' | 'success' | 'warning';
  }
>(({ className, variant = 'default', ...props }, ref) => {
  const styles = {
    default: 'bg-card text-foreground border-border',
    destructive: 'bg-rose-50 text-rose-900 border-rose-200',
    success: 'bg-emerald-50 text-emerald-900 border-emerald-200',
    warning: 'bg-amber-50 text-amber-900 border-amber-200',
  };
  return (
    <div
      ref={ref}
      role="alert"
      className={cn('relative w-full rounded-xl border p-4 text-sm', styles[variant], className)}
      {...props}
    />
  );
});
Alert.displayName = 'Alert';

export { Alert };
