"""An offline reasoner: fixed rules instead of a language model.

It exists so the whole system - graph, MCP tools, pgvector search, approval gate,
audit trail - can be run and demonstrated with no API key, no model download and
no network. It is not AI and the UI says so.

It sees exactly what a model would see, the prompt text, and answers with the same
JSON. Nothing here knows the seeded incidents or their expected answers: the cause
it names is the one recorded on the past incident whose error lines best match the
ones it has just read, and it abstains when nothing matches.

The method, in order:
  1. read the error logs of the service named in the report
  2. if most of them are about calls to one other service, examine that one too
  3. see which metrics moved, and what was deployed
  4. the cause is the named dependency if it is itself unhealthy, else the service
  5. search past incidents for the cause's exact error lines
  6. copy the diagnosis and the kind of fix from the closest one
"""

from __future__ import annotations

import json
import re
import time
from dataclasses import dataclass
from typing import Any

from incidentiq.agent import prompts
from incidentiq.llm.base import LLMProvider, LLMResponse

WINDOW = "24h"
MOVED_PCT = 30.0         # the same bar the action gate uses (agent/evidence.py)
MIN_MATCH = 0.5          # share of the error lines' words a past incident must contain

_SERVICE = re.compile(
    r"\b[a-z]+(?:-[a-z]+)*-(?:service|db|gateway|adapter|frontend|cluster|store|events|"
    r"cart|sessions|sync)\b")
_CALL = re.compile(r"^- (\w+)\((\{.*?\})\) \[attempt \d+\] -> (\w+)\n  (.*)$", re.M)
_DOC = re.compile(r"^\[([A-Z]+-[\w-]+)\] (.*?) \(type=(\w+), service=([\w-]+), relevance=[\d.]+\)\n"
                  r"(.*?)(?=^\[[A-Z]+-[\w-]+\] |\n\n(?:Tool|Tools|Reasoning)\b|\Z)", re.M | re.S)
_LOG = re.compile(r'\{"message": ("(?:[^"\\]|\\.)*"), "count": (\d+), "first_seen": "([^"]+)"')
_METRIC = re.compile(r'"metric_name": "(\w+)", "latest_hour": ([\d.]+|null), '
                     r'"same_hour_yesterday": ([\d.]+|null), '
                     r'"pct_change_vs_yesterday": (-?[\d.]+|null)')
_DEPLOY = re.compile(r'"id": "([^"]+)", "version": "([^"]+)", "previous_version": "([^"]+)", '
                     r'"deployed_at": "([^"]+)"')
_REJECTED = re.compile(r"act: the human REJECTED (\w+) on ([\w-]+|its target)\. "
                       r"Reason: (.*?)\. Revise the diagnosis")


@dataclass
class Case:
    """Everything the prompt says about the investigation so far."""
    service: str | None
    calls: list[tuple[str, dict[str, Any], str, str]]   # tool, arguments, status, body
    docs: list[tuple[str, str, str, str, str]]          # id, title, type, service, excerpt
    rejected: list[tuple[str, str, str]]                # tool, service, reason

    @classmethod
    def read(cls, prompt: str) -> Case:
        # The entities come first in every prompt; `null` there means none was named.
        entities = re.search(r'"service": (?:null|"([\w-]+)")', prompt)
        calls = []
        for tool, arguments, status, body in _CALL.findall(prompt):
            try:
                calls.append((tool, json.loads(arguments), status, body))
            except json.JSONDecodeError:
                continue
        return cls(service=entities.group(1) if entities else None, calls=calls,
                   docs=_DOC.findall(prompt), rejected=_REJECTED.findall(prompt))

    def called(self, tool: str, service: str) -> bool:
        return any(t == tool and a.get("service") == service for t, a, _, _ in self.calls)

    def _bodies(self, tool: str, service: str) -> str:
        return "\n".join(b for t, a, s, b in self.calls
                         if t == tool and a.get("service") == service
                         and s in ("SUCCESS", "PARTIAL"))

    def errors(self, service: str) -> list[tuple[str, int, str]]:
        """(message, count, first seen), most frequent first."""
        return [(json.loads(m), int(n), at)
                for m, n, at in _LOG.findall(self._bodies("get_service_logs", service))]

    def own_errors(self, service: str) -> list[tuple[str, int, str]]:
        """Errors about the service itself: not failed calls to another one, and not
        failures that a retry already fixed."""
        return [e for e in self.errors(service)
                if "retried successfully" not in e[0]
                and not set(_SERVICE.findall(e[0])) - {service}]

    def blamed(self, service: str) -> str | None:
        """Another service that this one's errors name more often than they describe a
        fault of its own."""
        calls: dict[str, int] = {}
        for message, count, _ in self.errors(service):
            for name in set(_SERVICE.findall(message)) - {service}:
                calls[name] = calls.get(name, 0) + count
        worst = max(calls, key=lambda name: calls[name], default=None)
        own = sum(count for _, count, _ in self.own_errors(service))
        return worst if worst and calls[worst] > own else None

    def moved(self, service: str) -> list[str]:
        out = []
        for name, now, before, change in _METRIC.findall(self._bodies("get_metrics", service)):
            if change != "null" and abs(float(change)) >= MOVED_PCT:
                out.append(f"{name} {float(change):+.0f}% against the same hour yesterday")
            elif before != "null" and float(before) == 0 and now != "null" and float(now):
                out.append(f"{name} rose from 0 to {float(now):g}")
        return out

    def deploys(self, service: str) -> list[tuple[str, str, str, str]]:
        return _DEPLOY.findall(self._bodies("get_recent_deploys", service))

    def suspects(self) -> list[str]:
        """Services to examine: the reported one, the one its errors blame, and any a
        person named when rejecting a proposal."""
        found = [self.service] if self.service else []
        if self.service and (blamed := self.blamed(self.service)):
            found.append(blamed)
        for _, _, reason in self.rejected:
            found += [s for s in _SERVICE.findall(reason) if s not in found]
        return found

    def cause(self) -> str | None:
        """The last suspect that is itself unhealthy: a service waiting on a broken
        dependency is a victim, and a healthy dependency is not a cause. Errors alone do
        not count, since every service logs a few; one of its metrics must have moved."""
        sick = [s for s in self.suspects() if self.own_errors(s) and self.moved(s)]
        return sick[-1] if sick else None

    def best_match(self, service: str) -> tuple[float, tuple[str, str, str, str, str]] | None:
        """The past incident that contains most of the words in the service's own error
        lines, each line counted as often as it was logged."""
        errors = self.own_errors(service)
        total = sum(count for _, count, _ in errors)
        scored = []
        for doc in self.docs:
            if doc[2] != "incident" or "Root cause:" not in doc[4] or not total:
                continue
            words = _words(doc[4])
            score = sum(count * len(_words(m) & words) / max(len(_words(m)), 1)
                        for m, count, _ in errors) / total
            scored.append((score + (0.15 if doc[3] == service else 0.0), doc))
        best = max(scored, key=lambda s: s[0], default=None)
        return best if best and best[0] >= MIN_MATCH else None


def _words(text: str) -> set[str]:
    return set(re.findall(r"[a-z]{3,}", text.lower()))


def _section(excerpt: str, name: str) -> str:
    found = re.search(rf"{name}: (.*?)(?=\n\n|\Z)", excerpt, re.S)
    return " ".join(found.group(1).split()) if found else ""


class RulesProvider(LLMProvider):
    def __init__(self, step_delay_s: float = 0.0):
        self._delay = step_delay_s
        self._answers = {prompts.INTAKE: self._intake, prompts.PLAN: self._plan,
                         prompts.REFLECT: self._reflect, prompts.PROPOSE: self._propose,
                         prompts.SUMMARIZE: self._summarize}

    @property
    def model_name(self) -> str:
        return "rules"

    def complete(self, system, messages, *, max_tokens=2048, temperature=None):
        if self._delay:
            time.sleep(self._delay)
        answer = self._answers.get(system)
        payload = answer(messages[-1]["content"]) if answer else {}
        return LLMResponse(text=json.dumps(payload), model="rules", stop_reason="end_turn")

    def complete_tool(self, system, messages, tools, *, max_tokens=2048):
        raise NotImplementedError("the rules reasoner answers in JSON only")

    # ── One rule set per node ───────────────────────────────
    def _intake(self, prompt: str) -> dict[str, Any]:
        named = list(dict.fromkeys(_SERVICE.findall(prompt.lower())))
        return {"service": named[0] if named else "", "related_services": named[1:],
                "time_window": WINDOW, "confidence": 0.9 if named else 0.1}

    def _next(self, case: Case) -> tuple[str, dict[str, Any], str] | None:
        """The next check worth making, or None when there is nothing left to learn."""
        for service in case.suspects():
            first = service == case.service
            if not case.called("get_service_logs", service):
                why = ("read its errors first; they usually name the failure" if first else
                       f"{service} was named as a possible cause, so check it directly")
                return "get_service_logs", {"service": service, "time_window": WINDOW}, why
            if not case.called("get_metrics", service):
                return "get_metrics", {"service": service}, \
                    f"see which of {service}'s metrics moved since yesterday"
        cause = case.cause()
        if cause and not case.called("get_recent_deploys", cause):
            return "get_recent_deploys", {"service": cause, "time_window": "7d"}, \
                f"check whether a release to {cause} lines up with the first error"
        if cause and not any(t == "search_similar_incidents" and cause in a.get("query", "")
                             for t, a, _, _ in case.calls):
            lines = " ".join(m for m, _, _ in case.own_errors(cause)[:4])
            return "search_similar_incidents", {"query": f"{cause} {lines}", "limit": 10}, \
                f"look for past incidents with the exact errors {cause} is logging"
        if case.rejected and case.service and \
                not case.called("get_service_dependencies", case.service):
            return "get_service_dependencies", {"service": case.service}, \
                "the last proposal was rejected, so look at what this service relies on"
        return None

    def _plan(self, prompt: str) -> dict[str, Any]:
        case = Case.read(prompt)
        step = self._next(case)
        if step is None:
            report = re.search(r"Original report: (.*)", prompt)
            step = ("search_similar_incidents",
                    {"query": report.group(1) if report else prompt[:200]},
                    "no service is named, so search every past incident for the report itself")
        return {"tool_name": step[0], "arguments": step[1], "rationale": step[2]}

    def _reflect(self, prompt: str) -> dict[str, Any]:
        step = self._next(Case.read(prompt))
        if step is None:
            return {"sufficient": True,
                    "reasoning": "no check is left that would change the answer"}
        return {"sufficient": False, "reasoning": f"still to do: {step[2]}"}

    def _propose(self, prompt: str) -> dict[str, Any]:
        case = Case.read(prompt)
        cause = case.cause()
        if case.service is None:
            return _abstain("the report does not name a service this system knows, and no check "
                            "could be run against one")
        if cause is None:
            return _abstain(f"{case.service} shows no errors together with a metric that moved "
                            f"{MOVED_PCT:.0f}% or more, so nothing separates this from a "
                            "normal day")
        match = case.best_match(cause)
        if match is None:
            return _abstain(f"{cause} is unhealthy, "
                            "but none of the past incidents found has matching errors")

        score, (doc_id, _title, _type, doc_service, excerpt) = match
        errors, moved, deploys = case.own_errors(cause), case.moved(cause), case.deploys(cause)
        message, count, first_seen = errors[0]
        root = f'{cause} is logging "{message}" ({count} times since {first_seen[11:16]} UTC'
        root += f"; {moved[0]}). "
        where = "the same service" if doc_service == cause else doc_service
        root += (f"The closest past incident is {doc_id} on {where}: "
                 f"{_section(excerpt, 'Root cause')}")
        if cause != case.service:
            root += f" {case.service} is affected because it depends on {cause}."

        fix = _section(excerpt, "Resolution")
        tool, arguments = self._action(cause, fix, deploys, first_seen, doc_id)
        refused = next((why for t, on, why in case.rejected
                        if (t, on) == (tool, cause)), None)
        if refused is not None:
            tool, arguments = "", {}
            remediation = (f'No action proposed: the earlier one was rejected ("{refused}"). '
                           f"For reference, {doc_id} was resolved this way: {fix}")
        elif tool:
            remediation = f"{arguments['reason']} What was done then: {fix}"
        else:
            remediation = ("None of the available actions fixes this, so it needs a person. "
                           f"What was done in {doc_id}: {fix}")
        confidence = 0.4 + 0.3 * min(score, 1.0) + (0.2 if doc_service == cause else 0)
        return {"root_cause": root, "confidence": round(confidence, 2),
                "evidence_citations": [doc_id], "remediation": remediation,
                "remediation_tool": tool, "remediation_arguments": arguments}

    @staticmethod
    def _action(service: str, fix: str, deploys: list[tuple[str, str, str, str]],
                first_seen: str, doc_id: str) -> tuple[str, dict[str, Any]]:
        """The kind of fix recorded on the matching incident, if an action exists for it."""
        before = [d for d in deploys if d[3] <= first_seen]
        if re.search(r"\b[Rr]olled\b.*\bback\b", fix) and before:
            deploy_id, version, previous, _ = before[0]
            return "rollback_deploy", {
                "service": service, "target_version": previous,
                "reason": f"Roll {service} back from {version} to {previous}: {deploy_id} went out "
                          f"before the first error, and a rollback resolved {doc_id}."}
        if re.search(r"\b[Rr]estarted\b", fix):
            return "restart_service", {
                "service": service,
                "reason": f"Restart {service}: a restart was part of the fix for {doc_id}, "
                          "which has similar errors."}
        return "", {}

    def _summarize(self, prompt: str) -> dict[str, Any]:
        def part(label: str) -> dict[str, Any]:
            found = re.search(rf"^{label}: (.*)$", prompt, re.M)
            try:
                return (json.loads(found.group(1)) if found else None) or {}
            except json.JSONDecodeError:
                return {}

        conclusion, action = part("Conclusion"), part("Action taken")
        if conclusion.get("abstained"):
            return {"summary": "No cause was named, because "
                               f"{conclusion.get('abstention_reason') or 'the evidence was thin'}. "
                               "Nothing was changed.",
                    "uncertainties": ["the cause of the reported problem"]}
        done = (f"{conclusion.get('remediation_tool')} was carried out after approval."
                if action else "Nothing was changed.")
        return {"summary": f"{conclusion.get('root_cause', '')} {done}",
                "uncertainties": ["whether the service has recovered; no check was run afterwards"]
                if action else ["the match to a past incident is by similar errors, not proof"]}


def _abstain(reason: str) -> dict[str, Any]:
    return {"abstained": True, "abstention_reason": reason}
