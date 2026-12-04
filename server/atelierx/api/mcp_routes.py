"""The MCP HTTP transport and the private settings API."""

from contextlib import asynccontextmanager
from contextvars import ContextVar
from logging import getLogger

from mcp.server.fastmcp import FastMCP
from mcp.server.fastmcp.exceptions import ToolError
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import ToolAnnotations
from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from ..core import mcp_tools
from ..core.i18n import AppError
from ..core.mcp_auth import AUTHORIZE_PATH, PROTECTED_METADATA_PATH, SERVER_METADATA_PATH, TOKEN_PATH
from .common import body, ok, st

PUBLIC_PATHS = frozenset(('/mcp', AUTHORIZE_PATH, TOKEN_PATH, PROTECTED_METADATA_PATH, SERVER_METADATA_PATH))
READ_ONLY = ToolAnnotations(readOnlyHint=True, destructiveHint=False, openWorldHint=False)
_log = getLogger(__name__)


class McpTransport:
    def __init__(self, state):
        self.state = state
        self.token = ContextVar('atelierx_mcp_token', default='')
        self.app = None

    @asynccontextmanager
    async def run(self):
        # Guard verifies the configured public Host and Origin before dispatch. The SDK's default
        # allowed hosts are localhost and cannot follow the public URL when changed in Settings.
        server = FastMCP(
            'AtelierX',
            instructions='Search and inspect saved manuscript items in the approved AtelierX work.',
            json_response=True,
            stateless_http=True,
            max_request_body_size=64 * 1024,
            transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
        )

        @server.tool(title='Find manuscript items', annotations=READ_ONLY)
        async def find_items(
            kind: str | None = None, query: str | None = None, offset: int = 0, limit: int = 25
        ) -> dict:
            """List saved items by kind or search names, IDs and text. Return item paths and matching lines."""
            return await self.call(mcp_tools.item_find, kind=kind, query=query, offset=offset, limit=limit)

        @server.tool(title='Read a manuscript item', annotations=READ_ONLY)
        async def read_item(
            path: str, start_line: int = 1, line_count: int | None = None, start_column: int = 1
        ) -> dict:
            """Read saved manuscript text by a path from find_items. Line and column numbers start at 1."""
            return await self.call(
                mcp_tools.item_read,
                path,
                start_line=start_line,
                line_count=line_count,
                start_column=start_column,
            )

        @server.tool(title='Check the manuscript', annotations=READ_ONLY)
        async def check_work(offset: int = 0, limit: int = 25) -> dict:
            """Check the approved work using its platform preset, including size limits and missing JSX definitions."""
            return await self.call(mcp_tools.work_check, offset=offset, limit=limit, preset=True)

        @server.tool(title='Preview lorebook activation', annotations=READ_ONLY)
        async def preview_lorebook(message: str, offset: int = 0, limit: int = 25) -> dict:
            """Preview which lorebook entries activate or are excluded for a message, and why."""
            return await self.call(
                mcp_tools.lorebook_preview, message, offset=offset, limit=limit, preset=True
            )

        self.app = server.streamable_http_app()
        try:
            async with server.session_manager.run():
                yield
        finally:
            self.app = None

    async def call(self, function, *args, preset=False, **kwargs):
        token = self.token.get()
        access = self.state.mcp
        work = access.authorized_work(token)
        if work is None:
            raise ToolError('This connection can no longer read the work.')

        def invoke():
            leading = (work, self.state.presets.effective(work.doc())) if preset else (work,)
            return function(*leading, *args, **kwargs)

        try:
            result = await run_in_threadpool(invoke)
        except AppError as error:
            raise ToolError(str(error.msg)) from None
        except Exception:  # noqa: BLE001 - keep internal exception details out of MCP responses.
            _log.exception('MCP manuscript tool failed')
            raise ToolError('The requested manuscript data could not be read.') from None

        # A lock, revocation or work removal while a slow read is running must stop the result, too.
        if access.authorized_work(token) is None:
            raise ToolError('This connection can no longer read the work.')
        return result

    async def __call__(self, scope, receive, send):
        request = Request(scope)
        scheme, _, token = request.headers.get('authorization', '').partition(' ')
        access = self.state.mcp
        if scheme.lower() != 'bearer' or access.authorized_work(token) is None:
            origin = access.public_url.removesuffix('/mcp')
            response = JSONResponse(
                {'error': 'invalid_token'},
                status_code=401,
                headers={
                    'WWW-Authenticate': f'Bearer resource_metadata="{origin}{PROTECTED_METADATA_PATH}"',
                    'Cache-Control': 'no-store',
                },
            )
            await response(scope, receive, send)
            return
        if self.app is None:
            await JSONResponse({'error': 'service_unavailable'}, status_code=503)(scope, receive, send)
            return
        marker = self.token.set(token)
        try:
            await self.app(scope, receive, send)
        finally:
            self.token.reset(marker)


def _settings(request):
    host = request.scope.get('server')
    port = host[1] if host else request.url.port
    local_origin = f'http://127.0.0.1:{port}' if port else 'http://127.0.0.1'
    return ok({**st(request).mcp.view(), 'local_origin': local_origin})


async def settings_get(request):
    return _settings(request)


async def settings_put(request):
    st(request).mcp.configure(await body(request))
    return _settings(request)


async def access_create(request):
    return ok(st(request).mcp.create(await body(request)), 201)


async def access_delete(request):
    st(request).mcp.revoke(request.path_params['ident'])
    return ok()


def routes(transport, access):
    return [
        Route('/api/mcp', settings_get),
        Route('/api/mcp', settings_put, methods=['PUT']),
        Route('/api/mcp/access', access_create, methods=['POST']),
        Route('/api/mcp/access/{ident}', access_delete, methods=['DELETE']),
        Route('/mcp', transport),
        Route(AUTHORIZE_PATH, access.authorize, methods=['GET', 'POST']),
        Route(TOKEN_PATH, access.token, methods=['POST']),
        Route(PROTECTED_METADATA_PATH, access.protected_metadata),
        Route(SERVER_METADATA_PATH, access.server_metadata),
    ]
