import { DateField } from './DateField';
// shadcn/ui New York controls adapted to Dayflow's semantic CSS and native form contracts.
import { useRef, type ComponentProps } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';

type ButtonProps = ComponentProps<'button'> & {
  variant?: 'default' | 'secondary' | 'destructive' | 'outline' | 'ghost';
  size?: 'default' | 'icon' | 'sm';
};
export function Button({ className = '', variant, size, ...props }: ButtonProps) {
  const style =
    variant ??
    (/btn-primary|\bprimary\b/.test(className)
      ? 'default'
      : /destructive|danger/.test(className)
        ? 'destructive'
        : /subtle|secondary/.test(className)
          ? 'secondary'
          : 'ghost');
  return (
    <button
      data-slot="button"
      data-variant={style}
      data-size={size ?? (className.includes('icon-btn') ? 'icon' : 'default')}
      className={className || undefined}
      {...props}
    />
  );
}
export function Input({calendar,...props}: ComponentProps<'input'> & {calendar?:boolean}) {
  if(calendar !== undefined) return <DateField jalali={calendar} {...props} />;
  if (props.inputMode === 'decimal' && props.id !== 'qa-amount') {
    const formatted = (value: unknown) => {
      if (value == null) return undefined;
      const raw = String(value).replace(/[,٬]/g, '');
      const separator = /[۰-۹٠-٩]/.test(raw) ? '٬' : ',';
      return raw.replace(/^(-?[0-9۰-۹٠-٩]+)/, part =>
        part.replace(/([0-9۰-۹٠-٩])(?=([0-9۰-۹٠-٩]{3})+$)/g, '$1' + separator));
    };
    return <input data-slot="input" {...props} dir="ltr"
      value={formatted(props.value)} defaultValue={formatted(props.defaultValue)}
      onChange={e => {
        const el = e.currentTarget;
        const tail = el.value.slice(el.selectionStart ?? el.value.length).replace(/[,٬]/g, '').length;
        const next = formatted(el.value)!;
        if (el.value !== next) {
          el.value = next;
          let pos = next.length;
          for (let left = tail; left && pos; ) if (!/[,٬]/.test(next[--pos]!)) left--;
          el.setSelectionRange(pos,pos);
        }
        props.onChange?.(e);
      }} />;
  }
  return <input data-slot="input" {...props} />;
}
export function Textarea(props: ComponentProps<'textarea'>) {
  return <textarea data-slot="textarea" {...props} />;
}
export function NativeSelect(props: ComponentProps<'select'>) {
  return <select data-slot="native-select" {...props} />;
}

type PanelProps = Pick<ComponentProps<'dialog'>, 'className' | 'children' | 'onInput'> & {
  title: string;
  open?: boolean;
  close: () => void;
  dismissOutside?: boolean;
};
export function Dialog({
  open = true,
  title,
  close,
  dismissOutside = false,
  children,
  ...props
}: PanelProps) {
  const previous = useRef<HTMLElement | null>(null);
  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay data-slot="dialog-overlay" />
        <DialogPrimitive.Content
          asChild
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            previous.current = document.activeElement as HTMLElement;
            if (e.currentTarget instanceof HTMLElement && e.currentTarget.contains(document.activeElement))
              e.preventDefault();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            previous.current?.focus({ preventScroll: true });
          }}
          onInteractOutside={(e) => {
            if (!dismissOutside) e.preventDefault();
          }}
        >
          <dialog open data-slot="dialog-content" {...props}>
            <DialogPrimitive.Title className="flow-visually-hidden">{title}</DialogPrimitive.Title>
            {children}
          </dialog>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
export function BottomSheet(props: PanelProps) {
  return <Dialog {...props} dismissOutside className={'flow-sheet ' + (props.className ?? '')} />;
}
