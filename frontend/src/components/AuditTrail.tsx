import type { AuditEvent } from '../api/types'
import { auditSentence, clock } from '../lib/describe'
import { Raw } from './ui'

export function AuditTrail({ events }: { events: AuditEvent[] }) {
  return (
    <div className="px-4 py-3">
      <p className="text-muted">Entries are added, never edited. The database refuses changes to this table.</p>
      <ol className="mt-2 divide-y divide-line">
        {events.map((e, i) => (
          <li key={i} className="py-3">
            <p className="text-xs text-muted">{clock(e.occurred_at)} · <strong>{e.actor}</strong></p>
            <p className="break-words">{auditSentence(e)}</p>
            <Raw label="Raw record" value={e.payload} />
          </li>
        ))}
      </ol>
    </div>
  )
}
