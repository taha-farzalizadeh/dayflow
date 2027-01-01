import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import './feedback.css';

type Result = { message: string; failed: boolean };
const channel = new EventTarget();

export function feedback(message: string, failed = false) {
  channel.dispatchEvent(new CustomEvent<Result>('result', { detail: { message, failed } }));
}

// Lives outside closing sheets. A new result replaces the previous one immediately.
export function Feedback() {
  const [result, show] = useState<Result & { id: number }>();
  useEffect(() => {
    let timer: number,
      id = 0;
    function receive(event: Event) {
      const detail = (event as CustomEvent<Result>).detail;
      show({ ...detail, id: ++id });
      window.clearTimeout(timer);
      timer = window.setTimeout(() => show(undefined), detail.failed ? 4000 : 2200);
    }
    channel.addEventListener('result', receive);
    function invalid(event: Event) {
      const field = event.target;
      if (field instanceof HTMLElement && field.closest('form') && !invalidPending) {
        invalidPending = true;
        queueMicrotask(() => {
          invalidPending = false;
        });
        feedback(
          document.documentElement.lang.startsWith('fa')
            ? 'ورودی‌ها را بررسی کنید'
            : 'Check the highlighted fields',
          true
        );
      }
    }
    let invalidPending = false;
    document.addEventListener('invalid', invalid, true);
    const restore = window.setTimeout(() => {
      try {
        if (sessionStorage.getItem(reloadKey)) {
          sessionStorage.removeItem(reloadKey);
          feedback(document.documentElement.lang.startsWith('fa') ? 'انجام شد' : 'Done');
        }
      } catch {
        /* Session storage may be disabled. */
      }
    }, 0);
    return () => {
      window.clearTimeout(restore);
      document.removeEventListener('invalid', invalid, true);
      channel.removeEventListener('result', receive);
      window.clearTimeout(timer);
    };
  }, []);
  if (!result) return null;
  return createPortal(
    <div
      className="df-result"
      key={result.id}
      data-failed={result.failed}
      role={result.failed ? 'alert' : 'status'}
    >
      <div aria-hidden="true" className="df-medal">
        <svg
          viewBox="0 0 32 32"
          fill="none"
          stroke="currentColor"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path pathLength="1" d={result.failed ? 'M10 10L22 22M22 10L10 22' : 'M7 16L13 22L25 10'} />
        </svg>
      </div>
      <span>{result.message}</span>
    </div>,
    document.body
  );
}

export function savedFeedback() {
  feedback(document.documentElement.lang.startsWith('fa') ? 'ذخیره شد' : 'Saved');
}

export function failedFeedback() {
  feedback(document.documentElement.lang.startsWith('fa') ? 'عملیات انجام نشد' : 'Action failed', true);
}

export function reportSave(operation: PromiseLike<unknown>) {
  return operation.then(savedFeedback, failedFeedback);
}

const reloadKey = 'dayflow.actionComplete';

export function reloadAfterSuccess() {
  try {
    sessionStorage.setItem(reloadKey, '1');
  } catch {
    /* Reload even without a banner. */
  }
  location.reload();
}
