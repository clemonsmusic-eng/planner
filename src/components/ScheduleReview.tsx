import { useEffect, useRef } from 'react';

export function ScheduleReview({ preview, onFinish }: {
  preview: {title: string; lines: string[]}[];
  onFinish: (apply: boolean) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby="review-title" onCancel={(event) => { event.preventDefault(); onFinish(false); }}
      className="rounded-2xl bg-white p-0 w-[94vw] max-w-xl shadow-xl backdrop:bg-black/40">
      <div className="flex flex-col max-h-[80dvh]">
        <header className="p-5 border-b border-ios-gray-200">
          <h2 id="review-title" className="font-bold text-teal-900 text-xl">Review schedule changes</h2>
          <p className="mt-1 text-sm text-ios-gray-600">Check visit dates and staffing before saving. Cancel to keep the current plans.</p>
        </header>
        <div className="overflow-y-auto px-5 divide-y divide-ios-gray-200">
          {preview.map(({ title, lines }, i) => <section className="py-4" key={i}>
            <h3 className="text-teal-800 font-semibold">{title}</h3>
            <ul className="mt-2 list-disc pl-5 space-y-1 text-sm text-ios-gray-700">
              {lines.map((line, j) => <li key={j} className="break-words">{line}</li>)}
            </ul>
          </section>)}
        </div>
        <footer className="flex gap-2 p-4 border-t border-ios-gray-200">
          <button className="flex-1 rounded-xl min-h-[44px] bg-ios-gray-100 text-teal-900 font-semibold" onClick={() => onFinish(false)}>Cancel</button>
          <button className="flex-1 rounded-xl min-h-[44px] bg-teal-700 text-white font-semibold" onClick={() => onFinish(true)}>Save changes</button>
        </footer>
      </div>
    </dialog>
  );
}
