import { useState } from 'react';
import { ALL_ROLES, PHASE_TEMPLATES } from '../lib/data';
import { approvedForRole } from '../lib/staffing';
import type { ExperienceLevel, MemberPhaseRole, PhaseId, RoleType, TeamMember } from '../types';

type Props = { member: TeamMember; onChange: (updated: TeamMember) => void };

export function MemberRoles({ member, onChange }: Props) {
  const [activePhase, setActivePhase] = useState<PhaseId | null>(null);
  const experience = member.experience ?? { packAndSort: 'Average', cleanout: 'Average' };

  function setRoles(id: PhaseId, roles: RoleType[]) {
    const next: MemberPhaseRole = roles.length ? roles : 'N/A';
    onChange({ ...member, phaseRoles: { ...member.phaseRoles, [id]: next } });
  }

  return (
    <div className="space-y-3 text-sm">
      <p className="text-ios-gray-600">Choose a phase to edit roles. Leave all roles unchecked to exclude this person from that phase.</p>
      <div className="divide-y divide-ios-gray-200 rounded-xl border border-ios-gray-200 overflow-hidden bg-white">
        {PHASE_TEMPLATES.map(phase => {
          const id = phase.id as PhaseId;
          const current = member.phaseRoles[id];
          const roles = Array.isArray(current) ? current : [];
          const selection = roles.length ? roles.join(', ') : 'No roles';
          const open = activePhase === id;
          const eligible = open ? ALL_ROLES.filter(role => approvedForRole(member, id, role)) : [];
          return (
            <div key={id} className={open ? 'bg-teal-50' : undefined}>
              <button type="button" aria-expanded={open}
                aria-label={`${member.name}, ${phase.name}, ${selection}`}
                onClick={() => setActivePhase(open ? null : id)}
                className="w-full flex items-center justify-between gap-2 text-left min-h-12 px-3 py-2 hover:bg-teal-50">
                <span className="grid sm:grid-cols-2 sm:items-center gap-0.5 sm:gap-4 flex-1 min-w-0">
                  <span className="font-medium text-teal-900">{phase.name}</span>
                  <span className={roles.length ? 'text-teal-700' : 'text-ios-gray-600'}>{selection}</span>
                </span>
                <span aria-hidden="true" className="text-teal-700 font-semibold">{open ? 'Done' : 'Edit'}</span>
              </button>
              {open && (
                <fieldset className="min-w-0 px-3 pb-3">
                  <legend className="sr-only">{member.name} {phase.name} roles</legend>
                  <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2">
                    {ALL_ROLES.map(role => {
                      const checked = roles.includes(role);
                      return (
                        <label key={role} className={`flex items-center gap-1.5 px-1.5 min-h-11 text-[13px] font-medium cursor-pointer rounded-lg border ${checked ? 'bg-teal-100 border-teal-600 text-teal-900' : 'bg-white border-ios-gray-300 text-ios-gray-700'}`}>
                          <input type="checkbox" aria-label={`${member.name} ${phase.name} ${role}`}
                            checked={checked} className="size-4 shrink-0 accent-teal-700"
                            onChange={() => setRoles(id, checked ? roles.filter(r => r !== role) : [...roles, role])} />
                          {role}
                        </label>
                      );
                    })}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3">
                    <p className="text-xs text-teal-900" role="status">
                      {eligible.length ? 'Can cover ' + eligible.join(', ') : 'Excluded from this phase'}
                    </p>
                    {roles.length > 0 && (
                      <button type="button" aria-label={`Clear ${member.name} roles for ${phase.name}`}
                        onClick={() => setRoles(id, [])} className="min-h-11 text-teal-800 underline">
                        Clear roles
                      </button>
                    )}
                  </div>
                </fieldset>
              )}
            </div>
          );
        })}
      </div>

      <details className="rounded-xl bg-white border border-ios-gray-200 px-3">
        <summary className="cursor-pointer min-h-11 py-3 font-semibold text-teal-900">Experience</summary>
        <p className="text-xs text-ios-gray-600">Schedule and Calendar show experience badges. These ratings leave assignments and hours unchanged.</p>
        <div className="grid sm:grid-cols-2 gap-3 py-3">
          {([['packAndSort', 'Pack & Sort'], ['cleanout', 'Cleanout']] as const).map(([key, label]) => (
            <label key={key} className="grid gap-1 min-w-0 text-teal-900 font-medium">
              {label}
              <select aria-label={`${member.name} ${label}`} value={experience[key]}
                onChange={e => onChange({ ...member, experience: { ...experience, [key]: e.target.value as ExperienceLevel } })}
                className="min-h-11 min-w-0 rounded-lg border border-ios-gray-300 px-2 bg-white text-base">
                <option value="High">High · 0.85×</option>
                <option value="Average">Average</option>
                <option value="Low">Low · 1.15×</option>
              </select>
            </label>
          ))}
        </div>
      </details>
    </div>
  );
}
