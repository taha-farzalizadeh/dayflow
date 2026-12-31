import { useEffect, useState } from 'react';
import { useApp } from './context';
import { Button, Dialog, Input } from './Controls';

type Request = {
  message: string;
  notice?: boolean;
  initial?: string;
  resolve: (value: string | null) => void;
};
let present: ((request: Request) => void) | undefined;
export function askText(message: string, initial = '') {
  return new Promise<string | null>((resolve) => {
    if (!present) return resolve(null);
    present({ message, initial, resolve });
  });
}
export function ask(message: string, notice = false) {
  return new Promise<boolean>((resolve) => {
    if (!present) return resolve(false);
    present({ message, notice, resolve: (answer) => resolve(answer !== null) });
  });
}

// Mounted inside the current lock state so a pending decision is cancelled on lock.
export function ConfirmationHost() {
  const { lang } = useApp();
  const [request, set] = useState<Request>();
  useEffect(() => {
    let pending: Request | undefined;
    present = (r) => {
      if (pending) return r.resolve(null);
      pending = {
        ...r,
        resolve: (value) => {
          if (!pending) return;
          pending = undefined;
          set(undefined);
          r.resolve(value);
        },
      };
      set(pending);
    };
    return () => {
      present = undefined;
      pending?.resolve(null);
    };
  }, []);
  if (!request) return null;
  const { message, initial, resolve } = request;
  return (
    <Dialog key={message} className="decision" title={message} close={() => resolve(null)}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          resolve(String(new FormData(event.currentTarget).get('answer') ?? ''));
        }}
      >
        <h2>{message}</h2>
        {initial !== undefined && (
          <Input name="answer" defaultValue={initial} aria-label={message} autoFocus autoComplete="off" />
        )}
        <footer>
          {!request.notice && (
            <Button
              type="button"
              autoFocus={initial === undefined}
              className="btn btn-ghost"
              onClick={() => resolve(null)}
            >
              {lang === 'fa' ? 'لغو' : 'Cancel'}
            </Button>
          )}
          <Button type="submit" className="btn btn-primary">
            {lang === 'fa' ? 'تأیید' : 'Confirm'}
          </Button>
        </footer>
      </form>
    </Dialog>
  );
}
