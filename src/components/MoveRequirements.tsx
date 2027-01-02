import type { CommunityGroup } from '../types';
import { ruleFields, ruleKeys } from '../lib/communities';

export function MoveRequirements({ rules }: { rules?: CommunityGroup['moveRules'] }) {
  const visible = ruleKeys.filter(k => rules?.[k]?.trim());
  if (!visible.length) return null;
  return (
    <details className="mt-2 mb-2 px-3 rounded-xl bg-teal-50 text-sm text-teal-950">
      <summary className="text-teal-800 min-h-11 py-3 cursor-pointer font-semibold">
        Move requirements · {visible.length}
        {rules?.hours && <span className="block mt-1 font-normal whitespace-pre-line">Move hours · {rules.hours}</span>}
      </summary>
      <dl className="space-y-3 pb-4">
        {visible.filter(k => k !== 'hours').map(k => <div key={k}>
          <dt className="font-semibold">{ruleFields[k].label}</dt>
          <dd className="whitespace-pre-wrap">{rules?.[k]}</dd>
        </div>)}
      </dl>
    </details>
  );
}
