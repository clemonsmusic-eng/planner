import { useEffect, useRef } from 'react';
import { columns, defaultColumns, type Column, type DirectoryOptions } from '../lib/crmDirectory';
import { contactSummary } from '../lib/contacts';
import type { CrmContact } from '../types';

const storageKey = 'st-planner-crm-columns';

export function loadColumns(): Column[] {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (Array.isArray(saved) && saved.includes('company')) return columns.map((c) => c.key).filter((key) => saved.includes(key));
  } catch { /* Browsing without persistent preferences. */ }
  return defaultColumns;
}

export function ColumnPicker({ visible, onChange }: { visible: Column[]; onChange: (keys: Column[]) => void }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function close(e: Event) {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false;
    }
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
    };
  }, []);

  function apply(keys: Column[]) {
    onChange(keys);
    try { localStorage.setItem(storageKey, JSON.stringify(keys)); } catch { /* Keep in memory. */ }
  }

  return (
    <details ref={ref} className="relative hidden md:block" onKeyDown={(e) => {
      if (e.key === 'Escape') {
        e.currentTarget.open = false;
        e.currentTarget.querySelector('summary')?.focus();
      }
    }}>
      <summary className="list-none cursor-pointer flex items-center gap-2 text-sm font-medium min-h-[42px] rounded-lg border border-ios-gray-300 px-3 hover:bg-ios-gray-100">
        <svg aria-hidden="true" className="size-4" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6">
          <rect x="2" y="3" height="14" width="16" rx="2"/><path d="M7 3v14M13 3v14"/>
        </svg>
        Columns
      </summary>
      <div className="absolute z-30 mt-1 right-0 w-52 p-2 max-h-[55dvh] overflow-auto rounded-xl bg-white border border-ios-gray-200 shadow-lg">
        {columns.map(({ key, label }) => (
          <label key={key} className="flex cursor-pointer items-center gap-3 px-2 py-2 rounded-md hover:bg-ios-gray-100 text-sm">
            <input type="checkbox" className="size-4 accent-teal-700" disabled={key === 'company'}
              checked={visible.includes(key)}
              onChange={(e) => apply(e.target.checked ? [...visible, key] : visible.filter((c) => c !== key))} />
            {label}
          </label>
        ))}
        <button className="w-full border-t border-ios-gray-200 pt-2 mt-2 pb-1 text-sm font-semibold text-teal-700" onClick={() => apply(defaultColumns)}>Reset columns</button>
      </div>
    </details>
  );
}

export function Direction({ descending, active = true }: { descending: boolean; active?: boolean }) {
  return (
    <svg aria-hidden="true" className={'size-4 shrink-0 ' + (active ? 'text-teal-700' : 'text-ios-gray-500')} viewBox="0 0 20 20"
      fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {active ? <path d="M10 3v14M5 8l5-5 5 5" transform={descending ? 'rotate(180 10 10)' : undefined} />
        : <path d="M7 7l3-3 3 3m-6 6l3 3 3-3" />}
    </svg>
  );
}

function TypeLabel({ type }: { type: string }) {
  const color = /^community$/i.test(type) ? 'text-teal-800 bg-teal-50'
    : /mover|disposal|specialized/i.test(type) ? 'text-amber-900 bg-amber-50' : 'text-slate-700 bg-slate-100';
  return <span className={'inline-block max-w-full rounded-md px-2 py-1 text-xs font-medium break-words ' + color}>{type}</span>;
}

function Reach({ value, email = false }: { value: string; email?: boolean }) {
  const href = email ? 'mailto:' + value : 'tel:' + value.replace(/[^0-9+,#*]/g, '');
  return (
    <a className="text-teal-700 hover:underline hover:text-teal-950 [overflow-wrap:anywhere]" onClick={(e) => e.stopPropagation()} href={href}>
      {value}
    </a>
  );
}

function cell(row: CrmContact, key: Column, counts: Map<string, number>) {
  if (key === 'projects') return counts.get(row.id) ?? 0;
  const value = row[key];
  if (!value) return <span className="text-ios-gray-400">—</span>;
  if (key === 'contactType') return <TypeLabel type={value} />;
  if (key === 'workPhone' || key === 'cellPhone' || key === 'email') return <Reach value={value} email={key === 'email'} />;
  return <span className="line-clamp-2 [overflow-wrap:anywhere]" title={value}>{value}</span>;
}

export function CrmList({ contacts, visible, counts, options, onSort, onEdit }: {
  contacts: CrmContact[];
  visible: Column[];
  counts: Map<string, number>;
  options: DirectoryOptions;
  onSort: (key: Column) => void;
  onEdit: (row: CrmContact) => void;
}) {
  const shown = columns.filter((column) => visible.includes(column.key));
  const width = shown.reduce((sum, c) => sum + c.width, 0);

  function edit(element: HTMLElement, row: CrmContact) {
    element.querySelector('button')?.focus({ preventScroll: true });
    onEdit(row);
  }

  return (
    <>
      <table className="hidden md:table w-full table-fixed border-separate border-spacing-0 text-left text-[13px]" style={{ minWidth: width }} aria-label="CRM contacts">
        <colgroup>{shown.map((c) => <col key={c.key} style={{ width: c.width * 100 / width + '%' }} />)}</colgroup>
        <thead>
          <tr>
            {shown.map(({ key, label }) => {
              const active = options.sort === key;
              return (
                <th key={key} scope="col" className={'sticky top-0 z-10 border-b border-ios-gray-200 bg-ios-gray-100 ' + (key === 'company' ? 'left-0 z-20 border-r' : '')}
                  aria-sort={active ? (options.descending ? 'descending' : 'ascending') : 'none'}>
                  <button className={'flex w-full min-h-[44px] px-3 items-center gap-1 font-semibold hover:bg-teal-100 ' + (active ? 'text-teal-800' : 'text-slate-600')}
                    onClick={() => onSort(key)}>
                    {label}<Direction descending={options.descending} active={active} />
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="text-slate-700">
          {contacts.map((row) => (
            <tr key={row.id} className="group cursor-pointer" onClick={(e) => edit(e.currentTarget, row)}>
              {shown.map(({ key }) =>
                <td key={key} className={'border-b border-ios-gray-200 px-3 py-3 bg-white group-hover:bg-teal-50 group-focus-within:bg-teal-50 ' +
                  (key === 'company' ? 'sticky left-0 border-r' : '')}>
                  {key === 'company' ? (
                    <button className="block text-left text-teal-900 font-semibold hover:underline [overflow-wrap:anywhere]" aria-label={'Edit ' + contactSummary(row)}>
                      {row.company || row.name || 'Untitled contact'}
                    </button>
                  ) : cell(row, key, counts)}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <ul aria-label="CRM contacts" className="md:hidden divide-y divide-ios-gray-200">
        {contacts.map((row) => (
          <li key={row.id} className="py-3 px-4 active:bg-teal-50" onClick={(e) => edit(e.currentTarget, row)}>
            <button className="text-left w-full flex items-center gap-3" aria-label={'Edit ' + contactSummary(row)}>
              <span className="flex-1 min-w-0 text-sm break-words">
                <span className="block font-semibold text-[15px]">{row.company || row.name || 'Untitled contact'}</span>
                <span className="block text-[13px] text-ios-gray-600">{[row.company && row.name, row.contactType].filter(Boolean).join(' · ')}</span>
              </span>
              <svg aria-hidden="true" className="size-4 text-ios-gray-500" fill="none" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="2"><path d="m7 4 6 6-6 6"/></svg>
            </button>
            <div className="flex flex-wrap gap-x-4 text-[13px] leading-6">
              {row.workPhone && <span>Work <Reach value={row.workPhone} /></span>}
              {row.cellPhone && <span>Cell <Reach value={row.cellPhone} /></span>}
              {row.email && <Reach value={row.email} email />}
            </div>
            {['address', 'serviceDescription', 'notes', 'projects'].includes(options.sort) &&
              <div className="mt-1 text-sm text-slate-600">
                {options.sort === 'projects' && 'Projects · '}{cell(row, options.sort, counts)}
              </div>}
          </li>
        ))}
      </ul>
    </>
  );
}
