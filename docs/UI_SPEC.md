# IncidentIQ UI specification

## The idea: a case file where every conclusion opens its source

Diagnosis and decision sit beside the evidence. Opening a source never leaves the page. No gradients, glow, chat bubbles, robot icons or number tiles.

## Layout

**1440px:** 56px header; 280px incident list; flexible case column (content max 720px); 420px source panel. Columns scroll separately. Case order is fixed: report, Diagnosis, Decision, Steps. Source panel tabs: **Evidence**, **Audit trail**.

**Below 1280px:** list becomes a drawer. **Below 1024px:** one column.

**390px:** the list is its own page. Incidents have a back link and sticky tabs: Case, Steps, Evidence, Audit. Opening a source switches to Evidence; "Back to diagnosis" restores scroll and focus. Buttons stack full-width.

Hash URLs (`#/incidents/{id}`, `#/system`) survive refresh. Keep the role in sessionStorage; default viewer.

## Tokens (light only)

| Token | Hex | Lowest contrast |
|---|---|---|
| canvas / surface / sunken | #F3F5F6 / #FFFFFF / #E9EDEF | – |
| ink | #14212B | 13.9 |
| muted | #4A5A66 | 6.0 |
| link, primary button, focus | #0B5C7A | 6.3 |
| selected background | #E3F0F5 | link on it 6.4 |
| input border | #74848F | 3.3 |
| decorative divider | #D5DCE0 | – |
| ok | #1D6B45 on #E6F3EC | 5.5 |
| wait | #85500A on #FFF4DC | 5.7 |
| bad | #A52A2A on #FBEAEA | 6.0 |

**Type:** `system-ui, "Segoe UI", sans-serif`; `ui-monospace, Consolas, monospace` only for IDs, arguments, raw data. Report 22/30 semibold; cause 18/28; headings 15/22 semibold; body 14/22; metadata 12/18.

**Spacing:** 4, 8, 12, 16, 24, 32. Radius 6; no shadows. Only Decision is a bordered card; dividers separate the rest. Targets 40px, 44px on mobile. Focus: 2px outline, 2px offset. Every status has icon and text.

## Header

"IncidentIQ", Incidents, System, and "Viewing as" Viewer/Approver. Below, one quiet line: "Simulated infrastructure; its clock is fixed at 1 September 2026." Then "Reasoning: offline rules, no AI model" or "Reasoning: {model}", linked to System.

## Incident list and composer

"New incident" opens "What is going wrong?" and **Investigate**. Under 10 characters: "Add a little more detail (at least 10 characters)." Keep text if sending fails.

Rows: report (two lines), status, age. Statuses: Queued, Investigating, Needs approval (sorted first), Complete, Failed. Hide `EVA…` runs behind "Show test runs".

## Steps (live timeline)

Rows: icon, label, agent's sentence, duration. Match sentences to events by `node:` prefix, not position (a step may have several); strip the prefix.

Labels: Read the report; Searched past incidents; Chose a check; Ran {tool}; Searched again with new findings; Weighed the evidence; Proposed a cause; Asked for approval; Acted on the decision; Wrote the summary. Add "3 tries", "via MCP tool server" or "Needs more evidence" when reported.

While running, the last row counts: "Working on the next step · 6 s". After 15 seconds: "Still working. Last step finished 15 s ago." Never guess the running step. Announce steps politely; never move focus or scroll. After rejection, add a divider: "Revised after rejection: '{reason}'".

## Diagnosis

Initially "No diagnosis yet." Then **Likely cause**, **Suggested fix** and **Sources**:

- **Past incidents cited:** ID and title buttons, from `evidence_citations` only.
- **Checks run:** buttons with one-line findings, such as "payment-db logs: 42 errors".

Confidence: "Agent's own estimate: 90%. Not a measured probability." No gauge.

Abstained: "Not enough evidence to name a cause", the reason and checks run, styled neutrally.

When complete, add the summary. Offer "Check claims against evidence" only with a real model.

## Approval

Wait-coloured card: "**Approval needed: restart payment-db.** Nothing changes until someone approves." Show every argument, then the source buttons again. **Approve**, **Edit**, **Reject**.

- **Viewer:** buttons disabled, with "Viewers can't decide. Switch to Approver in the header."
- **Edit:** schema-built form with help text and "was → now"; **Approve with changes**.
- **Argument problems:** list them, disable Approve, open Edit.
- **Reject:** "What should the agent reconsider?" (5+ characters); **Reject and revise**.

While sending: "Recording decision…". Update only from the server's answer. Map `approved`, `modified`, `rejected` explicitly to "Approved", "Approved with changes", "Rejected"; print unknown values as received.

The card then becomes a receipt: decision, person, time, reason or changes. Actions add "Executed (simulated)" or "Failed", attempts, operation ID, raw result and "This approval can run the action only once." Earlier decisions stay below.

## Evidence

Cited items first, tagged "Cited in diagnosis"; other documents say "Found, not cited".

- **Document:** ID, title, excerpt, "Ranked 1st by meaning, 3rd by keywords"; omit missing ranks.
- **Check:** tool, arguments, finding, status, time, tries, expandable **Raw result**. Injected failures: "Failure added on purpose to test recovery".

Opening a source expands, highlights and focuses it.

## Audit trail

Oldest first: time, actor, plain sentence, expandable raw record. Top: "Entries are added, never edited." Refresh after every snapshot and decision.

## System

Plain tables: **Running now** (`/readyz`), **Can run alone**, **Needs approval**, **Quality results** (scenarios, completion, calibration). Empty: "No quality results yet." Under 100 scenarios: "Small sample; not conclusive."

## Other states

- **Empty:** "Describe an incident, or start with an example": "alert fired on recommendation-service. what's going on?"; "user-service looks slow but I don't think the problem is user-service"; "our nightly data warehouse export produced no rows". Test all three with offline rules.
- **Loading:** static grey lines; after 3 seconds, "Still loading…".
- **Error:** beside the action, with the next step; stays until fixed or dismissed.
- **Failed run:** reason and **Resume** (approver only): "Continues from the last saved step."
- **Offline:** persistent banner: "Can't reach the IncidentIQ server. Showing data from 14:02. Retrying…" Disable changes; keep drafts. After refetching: "Reconnected." If pending: "This decision is still waiting."
