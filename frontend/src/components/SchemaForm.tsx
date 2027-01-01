import type { Field, FormValues } from '../lib/schemaForm'
import { INPUT } from './ui'

interface Props {
  fields: Field[]; values: FormValues; original: FormValues; errors: Record<string, string>
  onChange: (values: FormValues) => void
}

/** A form built from the schema the server publishes for an action's arguments. */
/** Descriptions are written for the model; what follows the first sentence is instructions to it. */
const firstSentence = (text?: string) => text?.split(/(?<=\.)\s/)[0]

export function SchemaForm({ fields, values, original, errors, onChange }: Props) {
  return (
    <div className="space-y-3">
      {fields.map((f) => {
        const id = `arg-${f.name}`
        const text = String(values[f.name] ?? '')
        const set = (v: string | boolean) => onChange({ ...values, [f.name]: v })
        const shared = {
          id, value: text, className: INPUT, 'aria-invalid': !!errors[f.name], 'aria-describedby': `${id}-help`,
        }
        return (
          <div key={f.name}>
            <label htmlFor={id} className="mb-1 block font-medium">{f.label}{f.nullable && <span className="font-normal text-muted"> (optional)</span>}</label>
            {f.kind === 'boolean'
              ? <input id={id} type="checkbox" checked={!!values[f.name]} onChange={(e) => set(e.target.checked)} />
              : f.kind === 'enum'
                ? <select {...shared} onChange={(e) => set(e.target.value)}>{f.options?.map((o) => <option key={o}>{o}</option>)}</select>
                : f.name === 'reason'
                  ? <textarea {...shared} rows={3} onChange={(e) => set(e.target.value)} />
                  : <input {...shared} type={f.kind === 'string' ? 'text' : 'number'} min={f.minimum} max={f.maximum} onChange={(e) => set(e.target.value)} />}
            <p id={`${id}-help`} className={`mt-1 text-xs ${errors[f.name] ? 'text-bad' : 'text-muted'}`}>{errors[f.name] ?? firstSentence(f.description)}</p>
            {String(original[f.name] ?? '') !== text && (
              <p className="mt-1 text-xs break-words"><del className="text-muted">{String(original[f.name] || 'empty')}</del> → <ins className="font-medium no-underline">{text || 'empty'}</ins></p>
            )}
          </div>
        )
      })}
    </div>
  )
}
