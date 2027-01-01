import { describe, expect, it } from 'vitest'
import type { NodeEvent, ToolCall } from '../api/types'
import { auditSentence, documents, finding, steps } from './describe'

const call = (over: Partial<ToolCall>): ToolCall => ({
  tool_name: 'get_service_logs', arguments: { service: 'orders' }, attempt: 1, status: 'success',
  result: {}, error: null, latency_ms: 5, injected_failure: false, ...over,
})
const event = (node: string, over: object = {}): NodeEvent => ({ node, duration_ms: 1, at: 0, ok: true, ...over })

describe('finding', () => {
  it('names the count and the most frequent error', () => {
    expect(finding(call({ result: { total_matching: 1200, distinct_signatures: [{ message: 'boom' }] } })))
      .toBe('1,200 errors, most often “boom”')
  })
  it('says when a result is incomplete', () => {
    expect(finding(call({ status: 'partial', result: { total_matching: 0 } }))).toBe('No errors (incomplete result)')
  })
  it('gives the reason when a check failed', () => {
    expect(finding(call({ status: 'timeout', result: null, error: 'took too long' }))).toBe('took too long')
  })
  it('mentions only the metrics that moved', () => {
    const metrics = [
      { metric_name: 'cpu', pct_change_vs_yesterday: 3 },
      { metric_name: 'error_rate', pct_change_vs_yesterday: 400 },
      { metric_name: 'shards', pct_change_vs_yesterday: null, same_hour_yesterday: 0, latest_hour: 2 },
    ]
    expect(finding(call({ tool_name: 'get_metrics', result: { metrics } })))
      .toBe('error_rate +400%, shards up from zero against the same hour yesterday')
  })
})

describe('steps', () => {
  it('points a retried check at its last attempt, and the next check after it', () => {
    const tools = [call({ status: 'timeout', result: null }), call({ attempt: 2 }), call({ tool_name: 'get_metrics' })]
    const out = steps(
      [event('plan'), event('execute_tool', { attempts: 2, transport: 'mcp' }), event('execute_tool', { attempts: 1 })],
      ['plan: get_service_logs - read the errors', 'execute_tool: ok', 'execute_tool: ok'], tools)
    expect(out[0].text).toBe('read the errors')
    expect(out.map((s) => s.tool)).toEqual([undefined, 1, 2])
    expect(out[1].notes).toEqual(['2 tries', 'via MCP tool server'])
  })
  it('keeps notes with their own step when a step leaves several', () => {
    const out = steps([event('propose'), event('act', { decision: 'rejected' }), event('plan')],
      ['propose: a cause', 'propose: dropped 1 citation', 'act: the human REJECTED', 'plan: get_metrics - look again'], [])
    expect(out[1].rejection).toBe(0)
    expect(out[2].text).toBe('look again')
  })
})

describe('documents', () => {
  it('lists each document once, cited ones first', () => {
    const doc = (id: string, chunk: number) => ({ chunk_id: chunk, doc_type: 'incident', parent_doc_id: id, title: id, service: null, excerpt: '', rrf_score: 0, vector_rank: null, keyword_rank: null })
    const out = documents([doc('A', 1), doc('B', 2), doc('B', 3)], ['B'])
    expect(out.map((d) => [d.parent_doc_id, d.cited])).toEqual([['B', true], ['A', false]])
  })
})

it('describes an executed action with its operation id', () => {
  const sentence = auditSentence({ event_type: 'action_executed', actor: 'agent', payload: { result: { operation_id: 'op-7' } }, occurred_at: '' } as never)
  expect(sentence).toBe('Carried out the approved action, operation op-7.')
})
