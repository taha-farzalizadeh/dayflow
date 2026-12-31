// shadcn/ui (New York), adapted to Dayflow's CSS tokens and RTL layout.
import type { ComponentProps } from 'react';
import * as ProgressPrimitive from '@radix-ui/react-progress';
import * as TogglePrimitive from '@radix-ui/react-toggle-group';

export function Skeleton(props: ComponentProps<'div'>) {
  return <div data-slot="skeleton" {...props} />;
}
export function Progress({ value = 0, ...props }: ComponentProps<typeof ProgressPrimitive.Root>) {
  return (
    <ProgressPrimitive.Root data-slot="progress" value={value} {...props}>
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        style={{ transform: 'translateX(-' + (100 - (value ?? 0)) + '%)' }}
      />
    </ProgressPrimitive.Root>
  );
}
export function ToggleGroup(props: ComponentProps<typeof TogglePrimitive.Root>) {
  return (
    <TogglePrimitive.Root
      data-slot="toggle-group"
      dir={typeof document!=='undefined' && document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr'}
      {...props}
    />
  );
}
export function ToggleGroupItem(props: ComponentProps<typeof TogglePrimitive.Item>) {
  return <TogglePrimitive.Item data-slot="toggle-group-item" {...props} />;
}
export function Loading({ label, failed = false }: { label: string; failed?: boolean }) {
  if (failed) return <p role="alert">{label}</p>;
  return (
    <div className="flow-loading" role="status" aria-label={label}>
      <Skeleton className="load-heading" />
      {[0, 1, 2].map((i) => (
        <div key={i}>
          <Skeleton />
          <Skeleton />
          <Skeleton />
        </div>
      ))}
    </div>
  );
}
