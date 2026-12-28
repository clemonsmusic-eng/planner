import { useLayoutEffect, useRef, type ReactNode } from 'react';

export function CrmTransferDialog({ label, onClose, children, wide = false }: {
  label: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return;
        // Wrap before the browser moves focus to its own toolbar.
        const controls = event.currentTarget.querySelectorAll<HTMLElement>(
          'button:enabled, input[type="checkbox"]:enabled',
        );
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.target === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }}
      className={`fixed inset-0 mx-auto mb-0 mt-auto w-full max-w-none max-h-[96dvh] sm:m-auto overflow-hidden p-0 bg-white text-teal-900 rounded-t-2xl sm:rounded-2xl shadow-xl backdrop:bg-black/40 ${
        wide ? 'sm:max-w-2xl' : 'sm:max-w-md'
      }`}
    >
      <div className={`flex flex-col max-h-[92dvh] ${wide ? 'h-[88dvh]' : ''}`}>
        {children}
      </div>
    </dialog>
  );
}
