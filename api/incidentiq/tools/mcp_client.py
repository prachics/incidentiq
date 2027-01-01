"""The agent's side of MCP: runs the read-only tools on the MCP server.

The agent launches `python -m incidentiq.mcp_server` and talks to it over stdio,
the same way any other MCP client would. The server holds a read-only database
session and does not list write tools, so the agent has no path to a change here
even if a model asks for one.

The graph is synchronous and the MCP SDK is not, so one background event loop
(anyio's "blocking portal") owns the session. It is opened on the first call: a
resume that only carries out an approved action never starts a server.
"""

from __future__ import annotations

import logging
import os
import sys
from pathlib import Path
from typing import Any

from anyio.from_thread import start_blocking_portal
from mcp import Client, StdioServerParameters

from incidentiq.config import Settings
from incidentiq.tools.base import ToolError, ToolStatus

log = logging.getLogger(__name__)

PACKAGE_ROOT = Path(__file__).resolve().parents[2]   # the directory holding `incidentiq`
CALL_TIMEOUT_S = 120.0   # the first search loads the embedding model


class McpToolClient:
    """Calls one tool at a time on a server process it owns."""

    def __init__(self, settings: Settings):
        self._params = StdioServerParameters(
            command=sys.executable, args=["-m", "incidentiq.mcp_server"],
            env={
                **os.environ,
                "PYTHONPATH": os.pathsep.join(
                    p for p in (str(PACKAGE_ROOT), os.environ.get("PYTHONPATH")) if p),
                # The runner's settings win over the environment's, as everywhere else.
                "DATABASE_URL": settings.database_url,
                "EMBEDDING_PROVIDER": settings.embedding_provider,
                "EMBEDDING_MODEL": settings.embedding_model,
                "EMBEDDING_DIM": str(settings.embedding_dim),
                "OPENAI_API_KEY": settings.openai_api_key,
            },
        )
        self._portal_cm: Any = None
        self._portal: Any = None
        self._session_cm: Any = None
        self._session: Any = None

    def call(self, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
        """The tool's data, or ToolError with the status the server reported."""
        try:
            self._open()
            result = self._portal.call(self._call, name, arguments)
        except Exception as exc:  # noqa: BLE001 - a dead server is a failed call, and retried
            log.warning("MCP call %s failed: %s", name, exc)
            self.close()          # the retry starts a fresh server
            raise ToolError(f"MCP tool server unavailable: {type(exc).__name__}: {exc}") from exc
        data = result.structured_content or {}
        if result.is_error:
            text = result.content[0].text if result.content else f"{name} failed"
            raise ToolError(data.get("error") or text,
                            status=ToolStatus(data.get("status") or ToolStatus.FAILED))
        return data

    async def _call(self, name: str, arguments: dict[str, Any]) -> Any:
        import anyio

        with anyio.fail_after(CALL_TIMEOUT_S):
            return await self._session.call_tool(name, arguments)

    def _open(self) -> None:
        if self._session is not None:
            return
        self._portal_cm = start_blocking_portal()
        self._portal = self._portal_cm.__enter__()
        self._session_cm = self._portal.wrap_async_context_manager(Client(self._params))
        self._session = self._session_cm.__enter__()

    def close(self) -> None:
        """Stop the server and the event loop. Safe to call twice."""
        session_cm, portal_cm = self._session_cm, self._portal_cm
        self._session = self._session_cm = self._portal = self._portal_cm = None
        for cm in (session_cm, portal_cm):
            if cm is None:
                continue
            try:
                cm.__exit__(None, None, None)
            except Exception:  # noqa: BLE001 - closing a server that already died
                log.debug("MCP client did not close cleanly", exc_info=True)
