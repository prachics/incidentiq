"""The agent using its tools through the real MCP server, in a separate process.

Everything else in the suite runs tools in-process for speed; these tests cover the
transport the running system uses."""

import psycopg
import pytest
from conftest import database_missing
from incidentiq.agent.graph import InvestigationRunner
from incidentiq.config import get_settings
from incidentiq.tools.base import ToolError, ToolStatus
from incidentiq.tools.mcp_client import McpToolClient


DEPLOYS = {"service": "web-frontend", "time_window": "7d"}


@pytest.fixture(scope="module")
def client():
    try:
        with psycopg.connect(get_settings().database_url, connect_timeout=3) as conn:
            if conn.execute("SELECT count(*) FROM services").fetchone()[0] == 0:
                database_missing("no seed data")
    except psycopg.OperationalError:
        database_missing("Postgres not reachable")
    c = McpToolClient(get_settings())
    yield c
    c.close()


def test_returns_the_tools_data(client):
    data = client.call("get_service_logs", {"service": "order-service", "time_window": "24h"})
    assert data["service"] == "order-service" and data["distinct_signatures"]


def test_log_total_counts_every_line_not_only_the_listed_ones(client):
    data = client.call("get_service_logs", {"service": "api-gateway", "time_window": "24h"})
    with psycopg.connect(get_settings().database_url) as conn:
        newest = conn.execute("SELECT max(ts) FROM log_entries").fetchone()[0]
        total = conn.execute(
            "SELECT count(*) FROM log_entries WHERE service = 'api-gateway' "
            "AND level = ANY(%s) AND ts >= %s - interval '24 hours'",
            (["ERROR", "FATAL"], newest)).fetchone()[0]
    assert data["total_matching"] == total
    assert total > sum(s["count"] for s in data["distinct_signatures"][:3])


def test_a_wrong_argument_comes_back_as_malformed_so_it_is_not_retried(client):
    with pytest.raises(ToolError) as err:
        client.call("get_service_logs", {"service": "web-frontnd"})
    assert err.value.status is ToolStatus.MALFORMED
    assert "web-frontend" in str(err.value)


def test_write_tools_are_refused(client):
    with pytest.raises(ToolError, match="not available over MCP"):
        client.call("restart_service", {"service": "order-service", "reason": "testing this"})


def test_a_dead_server_is_replaced_on_the_next_call(client, monkeypatch):
    client.call("get_recent_deploys", DEPLOYS)

    async def gone(*_args):
        raise BrokenPipeError("server exited")

    monkeypatch.setattr(client, "_call", gone)
    with pytest.raises(ToolError, match="unavailable"):
        client.call("get_recent_deploys", DEPLOYS)
    monkeypatch.undo()
    assert client.call("get_recent_deploys", DEPLOYS)["deploys"]


def test_a_whole_investigation_over_mcp_ends_at_an_action_that_can_be_approved(client):
    """Offline rules, real graph, real server, real search: the web-frontend release."""
    settings = get_settings().model_copy(update={
        "llm_provider": "rules", "rules_step_delay_s": 0.0, "tool_transport": "mcp"})
    incident = "TEST-MCP-AGENT"
    with InvestigationRunner(settings=settings, mcp=client) as runner:
        try:
            final = runner.start(incident, "web-frontend is failing, what changed?")
        finally:
            runner.conn.execute("DELETE FROM investigations WHERE id = %s", (incident,))
            runner.checkpointer.delete_thread(incident)
    assert final["status"] == "awaiting_approval"
    assert {e["transport"] for e in final["events"] if e["node"] == "execute_tool"} == {"mcp"}
    proposal = final["proposal"]
    assert proposal["remediation_tool"] == "rollback_deploy"
    assert proposal["argument_problems"] == []
    held = {d["parent_doc_id"] for d in final["retrieved_docs"]}
    assert set(proposal["evidence_citations"]) <= held
