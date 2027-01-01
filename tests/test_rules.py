"""The offline reasoner (llm/rules.py): what it concludes from a prompt, and when it
refuses to. Prompts are built here by hand, so a passing test cannot depend on the
sample data."""

import json

from incidentiq.agent import prompts
from incidentiq.llm.rules import Case, RulesProvider

DOC = ("[{id}] {title} (type=incident, service={service}, relevance=0.03)\n"
       "Symptoms: {symptoms}\n\nRoot cause: {cause}\n\nResolution: {fix}\n\n")
DEADLOCK = DOC.format(id="INC-1", title="Orders stuck", service="orders-service",
                      symptoms="Found one Java-level deadlock; thread pool exhausted",
                      cause="Two locks were taken in a different order.",
                      fix="Restarted orders-service to clear the pool.")
BAD_RELEASE = DOC.format(id="INC-2", title="Null pointer", service="orders-service",
                         symptoms="NullPointerException in handler",
                         cause="A release added an unguarded null.",
                         fix="Rolled orders-service back to the prior version.")


def log_call(service, *errors):
    rows = [{"message": m, "count": n, "first_seen": "2026-09-01T04:56:00+00:00"}
            for m, n in errors]
    return call("get_service_logs", {"service": service}, {"distinct_signatures": rows})


def metric_call(service, change):
    return call("get_metrics", {"service": service}, {"metrics": [
        {"metric_name": "error_rate", "latest_hour": 2.0, "same_hour_yesterday": 1.0,
         "pct_change_vs_yesterday": change}]})


def call(tool, arguments, result, status="SUCCESS"):
    return f"- {tool}({json.dumps(arguments)}) [attempt 1] -> {status}\n  {json.dumps(result)}\n"


def prompt(service, calls=(), docs="", extra=""):
    entities = json.dumps({"service": service, "time_window": "24h"})
    return f"Entities: {entities}\nOriginal report: it broke\n\n{''.join(calls)}\n{docs}\n{extra}"


def ask(task, text):
    return json.loads(RulesProvider().complete(task, [{"role": "user", "content": text}]).text)


def propose(*args, **kwargs):
    return ask(prompts.PROPOSE, prompt(*args, **kwargs))


SICK = [log_call("orders-service", ("Found one Java-level deadlock", 20)),
        metric_call("orders-service", 400.0)]


def test_cause_and_fix_come_from_the_past_incident_with_the_same_errors():
    answer = propose("orders-service", SICK, DEADLOCK + BAD_RELEASE)
    assert answer["evidence_citations"] == ["INC-1"]
    assert "Two locks were taken in a different order." in answer["root_cause"]
    assert answer["remediation_tool"] == "restart_service"


def test_rollback_goes_to_the_version_before_the_release():
    release = call("get_recent_deploys", {"service": "orders-service"}, {"deploys": [
        {"id": "DEP-9", "version": "v2.0.0", "previous_version": "v1.9.3",
         "deployed_at": "2026-09-01T04:40:00+00:00"}]})
    sick = [log_call("orders-service", ("NullPointerException in handler", 20)),
            metric_call("orders-service", 400.0)]
    answer = propose("orders-service", [*sick, release], DEADLOCK + BAD_RELEASE)
    assert answer["remediation_tool"] == "rollback_deploy"
    assert answer["remediation_arguments"]["target_version"] == "v1.9.3"


def test_errors_without_a_moved_metric_are_not_a_cause():
    calls = [SICK[0], metric_call("orders-service", 4.0)]
    answer = propose("orders-service", calls, DEADLOCK)
    assert answer["abstained"] and "normal day" in answer["abstention_reason"]


def test_failures_a_retry_fixed_are_not_a_cause():
    calls = [log_call("orders-service", ("upstream error, retried successfully", 9)),
             metric_call("orders-service", 400.0)]
    assert propose("orders-service", calls, DEADLOCK)["abstained"]


def test_abstains_when_no_past_incident_matches():
    calls = [log_call("orders-service", ("certificate expired yesterday evening", 20)), SICK[1]]
    answer = propose("orders-service", calls, DEADLOCK)
    assert answer["abstained"] and "no" in answer["abstention_reason"]


def test_a_service_seen_only_in_tool_results_is_not_the_reported_one():
    text = prompt(None, [call("search_similar_incidents", {"query": "x"},
                              {"results": [{"service": "fraud-db"}]})])
    assert Case.read(text).service is None
    assert ask(prompts.PROPOSE, text)["abstained"]


def test_follows_a_dependency_only_when_it_dominates_the_errors():
    calling = ("context deadline exceeded calling users-db", 30)
    mostly_calls = [log_call("orders-service", calling, ("deadlock", 5))]
    mostly_own = [log_call("orders-service", calling, ("deadlock", 20), ("pool exhausted", 15))]
    assert Case.read(prompt("orders-service", mostly_calls)).suspects() == \
        ["orders-service", "users-db"]
    assert Case.read(prompt("orders-service", mostly_own)).suspects() == ["orders-service"]


def test_a_rejected_action_is_not_proposed_again():
    rejection = ("- act: the human REJECTED restart_service on orders-service. "
                 "Reason: we restarted it already. "
                 "Revise the diagnosis")
    answer = propose("orders-service", SICK, DEADLOCK, extra=rejection)
    assert answer["remediation_tool"] == ""
    assert "we restarted it already" in answer["remediation"]


def test_a_service_named_in_a_rejection_is_examined_next():
    rejection = ("- act: the human REJECTED restart_service on orders-service. "
                 "Reason: look at users-db first. "
                 "Revise the diagnosis")
    answer = ask(prompts.PLAN, prompt("orders-service", SICK, DEADLOCK, extra=rejection))
    assert answer["tool_name"] == "get_service_logs"
    assert answer["arguments"]["service"] == "users-db"


def test_a_rejection_on_one_service_does_not_rule_out_another():
    rejection = ("- act: the human REJECTED restart_service on users-db. Reason: wrong one. "
                 "Revise the diagnosis")
    answer = propose("orders-service", SICK, DEADLOCK, extra=rejection)
    assert answer["remediation_tool"] == "restart_service"
