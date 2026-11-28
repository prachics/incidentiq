import type { Detail } from './types'

// Illustrative sample investigations used when no backend is reachable.
// They show the product's shape; they are not eval results.
export const DEMO: Detail[] = [
  {
    id: 'IQ-DEMO-1', user_query: 'getting paged for web-frontend, latency is way up. what is going on?',
    status: 'awaiting_approval', iteration: 4, failure_reason: null,
    created_at: new Date(Date.now() - 6 * 60e3).toISOString(), updated_at: new Date(Date.now() - 60e3).toISOString(),
    proposal: {
      root_cause: 'payments-db connection pool exhausted after the 14:02 deploy of checkout-api; web-frontend is a victim of upstream timeouts.',
      remediation: 'Roll back checkout-api to the previous release.', confidence: 0.74,
    },
    final_summary: null,
    retrieved_docs: [
      { parent_doc_id: 'INC-0412', title: 'Pool exhaustion after checkout-api deploy', doc_type: 'incident', score: 0.83 },
      { parent_doc_id: 'RB-17', title: 'Runbook: rolling back a bad deploy', doc_type: 'runbook', score: 0.79 },
      { parent_doc_id: 'SVC-web-frontend', title: 'web-frontend dependencies', doc_type: 'service', score: 0.71 },
    ],
    claims: [
      { text: 'web-frontend p95 latency rose from 180 ms to 2.4 s at 14:05.', verdict: 'supported', ref: 'tool:get_metrics' },
      { text: 'checkout-api was deployed at 14:02.', verdict: 'supported', ref: 'tool:list_deploys' },
      { text: 'A similar incident was resolved by rollback.', verdict: 'supported', ref: 'INC-0412' },
      { text: 'The database was under-provisioned.', verdict: 'unsupported', ref: null },
    ],
    tool_calls: [
      { tool_name: 'get_service_health', arguments: { service: 'web-frontend' }, status: 'success', result: { status: 'degraded', p95_ms: 2400 }, error: null, latency_ms: 312, attempt: 1 },
      { tool_name: 'get_dependencies', arguments: { service: 'web-frontend' }, status: 'success', result: { depends_on: ['checkout-api', 'catalog-api'] }, error: null, latency_ms: 188, attempt: 1 },
      { tool_name: 'get_service_health', arguments: { service: 'checkout-api' }, status: 'failed', result: null, error: 'timeout after 5s (injected)', latency_ms: 5000, attempt: 1, injected_failure: true },
      { tool_name: 'get_service_health', arguments: { service: 'checkout-api' }, status: 'success', result: { status: 'degraded', errors: '31%' }, error: null, latency_ms: 402, attempt: 2 },
      { tool_name: 'list_deploys', arguments: { service: 'checkout-api' }, status: 'success', result: { latest: { version: 'v412', at: '14:02' } }, error: null, latency_ms: 240, attempt: 1 },
    ],
    approvals: [{
      id: 'APR-DEMO-1', proposed_tool: 'rollback_deploy',
      proposed_arguments: { service: 'checkout-api', target_version: 'v411' },
      decision: null, decided_by: null, rejection_reason: null, modified_arguments: null,
      reasoning: 'checkout-api degraded 3 minutes after v412 shipped, and web-frontend is only slow because it calls checkout-api. Rolling back matches the resolution of INC-0412.',
      evidence: [
        { ref: 'INC-0412', text: 'Resolved by rolling back the deploy that exhausted the connection pool.' },
        { ref: 'tool:list_deploys', text: 'checkout-api v412 deployed 14:02; previous version v411.' },
      ],
    }],
  },
  {
    id: 'IQ-DEMO-2', user_query: 'search-index lag is growing on the catalog service',
    status: 'complete', iteration: 3, failure_reason: null,
    created_at: new Date(Date.now() - 3600e3).toISOString(), updated_at: new Date(Date.now() - 3500e3).toISOString(),
    proposal: { root_cause: 'Indexer worker stalled on a poison message.', remediation: 'Restart the indexer worker.', confidence: 0.81 },
    final_summary: 'Restart approved by a human and executed; lag recovered.',
    retrieved_docs: [], claims: [], tool_calls: [],
    approvals: [{ id: 'APR-DEMO-2', proposed_tool: 'restart_service', proposed_arguments: { service: 'catalog-indexer' },
      decision: 'approve', decided_by: 'on-call', rejection_reason: null, modified_arguments: null }],
  },
  {
    id: 'IQ-DEMO-3', user_query: 'why did the nightly reporting job skip a run?',
    status: 'complete', iteration: 2, failure_reason: null,
    created_at: new Date(Date.now() - 86400e3).toISOString(), updated_at: new Date(Date.now() - 86300e3).toISOString(),
    proposal: { abstained: true }, final_summary: 'No relevant incident history or runbook found. I do not have enough evidence to propose a cause.',
    retrieved_docs: [], claims: [], tool_calls: [], approvals: [],
  },
]

// Illustrative sample only; the real dashboard reads results from the eval harness.
import type { EvalRun, EvalRunRow, Calibration } from './types'
export const DEMO_RUNS: EvalRunRow[] = [{ id: 'SAMPLE', n: 100, valid: true, harness_errors: 0, model: 'sample', task_completion: 0.62 }]
export const DEMO_RUN: EvalRun = {
  id: 'SAMPLE', n: 100, harness_errors: 0, valid: true,
  summary: { n_scenarios: 100, model: 'sample', task_completion: 0.62, grounded_response_rate: 0.58, tool_success_rate: 0.93, tool_attempts: 412, median_latency_s: 92, p95_latency_s: 180, n_judged: 100 },
  failure_analysis: { 'named the service but not the failure mode': 14, 'fabricated an answer for a query with no relevant evidence': 6, 'approved action failed: invalid arguments': 5 },
  by_kind: [
    { kind: 'single_service', n: 40, task_success: 0.72, median_latency_s: 88 }, { kind: 'cascading', n: 25, task_success: 0.4, median_latency_s: 110 },
    { kind: 'no_retrieval', n: 15, task_success: 0.6, median_latency_s: 60 }, { kind: 'approval_required', n: 10, task_success: 0.8, median_latency_s: 101 },
    { kind: 'tool_failure', n: 10, task_success: 0.7, median_latency_s: 119 }],
}
export const DEMO_CAL: Calibration = { present: false }
