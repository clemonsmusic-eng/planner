import { useState } from 'react';
import { contactsToCsv, contactsToVcf } from '../lib/contactsIo';
import { downloadBlob } from '../lib/inventoryExport';
import type { DocumentModel } from '../lib/docModel';
import type { CrmContact } from '../types';
import { CrmTransferDialog } from './CrmTransferDialog';

export function CrmExportSheet({
  all,
  filtered,
  searching,
  onClose,
}: {
  all: CrmContact[];
  filtered: CrmContact[];
  searching: boolean;
  onClose: () => void;
}) {
  const [scope, setScope] = useState<'all' | 'filtered'>(searching ? 'filtered' : 'all');
  const [format, setFormat] = useState<'csv' | 'vcf' | 'pdf'>('csv');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const chosen = scope === 'filtered' ? filtered : all;

  const FORMATS = [
    { key: 'csv' as const, label: 'CSV', hint: 'For a spreadsheet or another contacts system.' },
    { key: 'vcf' as const, label: 'vCard', hint: 'A .vcf that drops into a phone address book.' },
    { key: 'pdf' as const, label: 'PDF', hint: 'A printed directory, grouped by contact type.' },
  ];

  async function run() {
    setBusy(true);
    setError(false);
    try {
      if (format === 'csv') downloadBlob(contactsToCsv(chosen), 'Contacts.csv');
      else if (format === 'vcf') downloadBlob(contactsToVcf(chosen), 'Contacts.vcf');
      else {
        const { buildDocumentPdf } = await import('../lib/pdf');
        downloadBlob(buildDocumentPdf(contactsDocument(chosen)), 'Contacts.pdf');
      }
      onClose();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <CrmTransferDialog label="Export contacts" onClose={onClose}>
      <div className="px-4 pt-5 pb-4 overflow-y-auto space-y-4">
        <h3 className="font-bold text-teal-900">Export Contacts</h3>

        <fieldset>
          <legend className="text-xs font-semibold text-ios-gray-600 mb-1.5">Format</legend>
          <div className="flex gap-2">
            {FORMATS.map((f) => (
              <button
                key={f.key}
                onClick={() => setFormat(f.key)}
                aria-pressed={f.key === format}
                className={`flex-1 min-h-[44px] px-2 rounded-xl text-sm font-semibold transition-colors ${
                  f.key === format ? 'bg-teal-600 text-white' : 'bg-ios-gray-100 text-ios-gray-600'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <p className="text-xs text-ios-gray-600 mt-1.5">
            {FORMATS.find((f) => f.key === format)?.hint}
          </p>
        </fieldset>

        {searching && (
          <fieldset>
            <legend className="text-xs font-semibold text-ios-gray-600 mb-1.5">
              Which contacts
            </legend>
            <div className="flex gap-2">
              <button
                onClick={() => setScope('filtered')}
                aria-pressed={scope === 'filtered'}
                className={`flex-1 min-h-[44px] px-2 rounded-xl text-sm font-semibold ${
                  scope === 'filtered' ? 'bg-teal-600 text-white' : 'bg-ios-gray-100 text-ios-gray-600'
                }`}
              >
                Filtered ({filtered.length})
              </button>
              <button
                onClick={() => setScope('all')}
                aria-pressed={scope === 'all'}
                className={`flex-1 min-h-[44px] px-2 rounded-xl text-sm font-semibold ${
                  scope === 'all' ? 'bg-teal-600 text-white' : 'bg-ios-gray-100 text-ios-gray-600'
                }`}
              >
                All ({all.length})
              </button>
            </div>
          </fieldset>
        )}
        {error && <p role="alert" className="text-sm text-red-700">Export failed. Try another format or try again.</p>}
      </div>

      <div className="flex-shrink-0 border-t border-ios-gray-200 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)] flex gap-3">
        <button
          onClick={onClose}
          className="flex-1 py-3 rounded-xl border border-ios-gray-300 text-ios-gray-600 font-semibold"
        >
          Cancel
        </button>
        <button
          onClick={run}
          disabled={busy || chosen.length === 0}
          className="flex-1 py-3 rounded-xl bg-teal-600 text-white font-semibold disabled:opacity-40"
        >
          {busy ? 'Exporting…' : `Export ${chosen.length}`}
        </button>
      </div>
    </CrmTransferDialog>
  );
}

/** Printable directory grouped by contact type. */
function contactsDocument(contacts: CrmContact[]): DocumentModel {
  const byType = new Map<string, CrmContact[]>();
  for (const c of contacts) {
    const key = c.contactType || 'No type';
    byType.set(key, [...(byType.get(key) ?? []), c]);
  }

  return {
    title: 'Contacts',
    subtitle: `${contacts.length} contact${contacts.length === 1 ? '' : 's'}`,
    blocks: [...byType.entries()].flatMap(([type, group]) => [
      { kind: 'heading' as const, text: type },
      {
        kind: 'table' as const,
        columns: [
          { header: 'Company', weight: 20 },
          { header: 'Contact', weight: 15 },
          { header: 'Phone', weight: 17 },
          { header: 'E-mail', weight: 18 },
          { header: 'Address', weight: 18 },
          { header: 'Service', weight: 12 },
        ],
        rows: group.map((c) => [
          c.company || '-',
          c.name || '-',
          [c.workPhone, c.cellPhone].filter(Boolean).join(' / ') || '-',
          c.email || '-',
          (c.address || '').replace(/\s*\n\s*/g, ', ') || '-',
          c.serviceDescription || '-',
        ]),
      },
    ]),
  };
}
