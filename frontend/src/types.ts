export type Status = 'queued' | 'running' | 'awaiting_approval' | 'complete' | 'failed'

export interface Summary {
  id: string
  user_query: string
  status: Status
  iteration: number
  failure_reason: string | null
  created_at: string
  updated_at: string
}

export interface Approval {
  id: string
  proposed_tool: string
  proposed_arguments: Record<string, unknown>
  decision: 'approve' | 'reject' | null
  decided_by: string | null
  rejection_reason: string | null
  modified_arguments: Record<string, unknown> | null
  reasoning?: string
  evidence?: { ref: string; text: string }[]
}

export interface ToolCall {
  tool_name: string
  arguments: Record<string, unknown>
  status: 'success' | 'failed' | 'timeout' | 'malformed' | 'partial'
  result: unknown
  error: string | null
  latency_ms: number | null
  attempt: number
  injected_failure?: boolean
}

export interface Claim { text: string; verdict: 'supported' | 'unsupported' | 'contradicted'; ref: string | null }

export interface ClaimsPayload {
  checked: boolean; judge_model?: string; calibrated?: boolean
  grounded_fraction?: number; notes?: string; claims?: Claim[]
}

export interface EvalSummary {
  n_scenarios?: number; model?: string; task_completion?: number; grounded_response_rate?: number
  tool_success_rate?: number; tool_attempts?: number; median_latency_s?: number; p95_latency_s?: number
  iteration_cap_override?: number | null; n_judged?: number
}
export interface EvalRun {
  id: string; n: number; harness_errors: number; valid: boolean; summary: EvalSummary
  failure_analysis: Record<string, number>; by_kind: { kind: string; n: number; task_success: number; median_latency_s: number }[]
}
export interface EvalRunRow { id: string; n: number; valid: boolean; harness_errors: number; model: string; task_completion: number }
export interface Calibration { present: boolean; id?: string; data?: Record<string, unknown> }

export interface Detail extends Summary {
  proposal?: { root_cause?: string; remediation?: string; confidence?: number; abstained?: boolean }
  final_summary?: string | null
  retrieved_docs?: { parent_doc_id: string; title?: string; doc_type: string; score?: number; rrf_score?: number; excerpt?: string }[]
  approvals: Approval[]
  tool_calls: ToolCall[]
  claims?: Claim[]
  claims_meta?: ClaimsPayload
}

/** A decision is either an approval (optionally with edited arguments) or a rejection that must carry a reason. */
export type DecisionBody =
  | { decision: 'approve'; arguments?: Record<string, unknown> }
  | { decision: 'reject'; reason: string }
