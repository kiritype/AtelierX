"""OAuth pairing and work-scoped access for the optional remote MCP endpoint."""

import re
from base64 import urlsafe_b64encode
from dataclasses import dataclass
from hashlib import sha256
from hmac import compare_digest
from html import escape
from ipaddress import IPv4Address
from pathlib import Path
from secrets import token_urlsafe
from threading import RLock
from time import time
from urllib.parse import parse_qsl, urlencode, urlsplit

from starlette.requests import ClientDisconnect, Request
from starlette.responses import HTMLResponse, JSONResponse, RedirectResponse

from .fsutil import read_json, write_json
from .i18n import AppError, Msg

PROTECTED_METADATA_PATH = '/.well-known/oauth-protected-resource/mcp'
SERVER_METADATA_PATH = '/.well-known/oauth-authorization-server'
AUTHORIZE_PATH = '/mcp/authorize'
TOKEN_PATH = '/mcp/token'
SCOPE = 'works:read'

# The web clients publish these relationships. There is no open client registration
# or fetching of client-supplied metadata URLs.
CLIENTS = {
    'ChatGPT': (
        'https://chatgpt.com/oauth/client.json',
        'https://chatgpt.com/connector_platform_oauth_redirect',
    ),
    'Claude': (
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        'https://claude.ai/api/mcp/auth_callback',
    ),
}
PAIRING_SECONDS = 10 * 60
CODE_SECONDS = 2 * 60
ACCESS_SECONDS = 60 * 60
REFRESH_SECONDS = 7 * 24 * 60 * 60
MAX_FORM_BYTES = 8192
OAUTH_CHARS = re.compile(r'[A-Za-z0-9._~-]{43,128}')
GENERATED_SECRET = re.compile(r'[A-Za-z0-9_-]{43}')
HOST_LABEL = re.compile(r'(?!-)[a-z0-9-]{1,63}(?<!-)', re.ASCII)
HEADERS = {
    'Cache-Control': 'no-store',
    'Pragma': 'no-cache',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': (
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://chatgpt.com https://claude.ai; "
        "frame-ancestors 'none'; base-uri 'none'"
    ),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
}


def _public_url(value):
    if not isinstance(value, str) or len(value) > 280 or not value.isascii():
        raise ValueError
    parsed = urlsplit(value)
    host = parsed.hostname
    if not host or not all(HOST_LABEL.fullmatch(label) for label in host.split('.')):
        raise ValueError
    if host == 'localhost' or host.endswith('.localhost'):
        raise ValueError
    try:
        ip = IPv4Address(host)
    except ValueError:
        pass
    else:
        if ip.is_loopback:
            raise ValueError
    valid = (f'https://{host}/mcp', f'https://{host}:443/mcp')
    if value.lower() not in valid or not value.startswith('https://') or parsed.path != '/mcp':
        raise ValueError
    return valid[int(parsed.port == 443)]


def _secret():
    value = token_urlsafe(32)
    return value, _digest(value)


def _digest(value):
    return sha256(value.encode('ascii')).hexdigest()


def _challenge(value):
    return urlsafe_b64encode(sha256(value.encode('ascii')).digest()).decode('ascii').rstrip('=')


def _matches(record, key, digest):
    return record.get(f'{key}_until', 0) > time() and compare_digest(record.get(key, ''), digest)


def _params(raw):
    if len(raw) > MAX_FORM_BYTES:
        raise ValueError
    pairs = parse_qsl(raw.decode('utf-8'), keep_blank_values=True, max_num_fields=20, errors='strict')
    if len(pairs) != len(dict(pairs)):
        raise ValueError
    return dict(pairs)


async def _form(request):
    if (
        request.headers.get('content-type', '').split(';')[0].strip().lower()
        != 'application/x-www-form-urlencoded'
    ):
        raise ValueError
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > MAX_FORM_BYTES:
            raise ValueError
        raw.extend(chunk)
    return _params(raw)


def _oauth_error(error, status=400):
    return JSONResponse({'error': error}, status_code=status, headers=HEADERS)


@dataclass(frozen=True)
class _Authorization:
    issuer: str
    resource: str
    client_name: str
    client_id: str
    redirect_uri: str
    state: str
    challenge: str

    def redirect(self, **params):
        values = {'iss': self.issuer, **params}
        if self.state:
            values['state'] = self.state
        return RedirectResponse(f'{self.redirect_uri}?{urlencode(values)}', status_code=303, headers=HEADERS)

    def fields(self):
        return {
            'client_id': self.client_id,
            'redirect_uri': self.redirect_uri,
            'response_type': 'code',
            'scope': SCOPE,
            'code_challenge': self.challenge,
            'code_challenge_method': 'S256',
            'resource': self.resource,
            'state': self.state,
        }


def _consent(flow, error=False):
    name = escape(flow.client_name)
    host = escape(urlsplit(flow.redirect_uri).hostname or '')
    fields = ''.join(
        f'<input type="hidden" name="{escape(key)}" value="{escape(value)}">'
        for key, value in flow.fields().items()
    )
    notice = (
        '<p role="alert">코드가 만료되었거나 사용할 수 없습니다. AtelierX에서 새 코드를 발급하세요.<br>'
        '<span lang="en">This code has expired or cannot be used. Generate a new code in AtelierX.</span></p>'
        if error
        else ''
    )
    return HTMLResponse(
        f"""<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>AtelierX 연결 승인 · Approve connection</title>
<style>
:root {{ color-scheme: light dark; font: 1rem/1.55 system-ui, sans-serif; }}
main {{ max-width: 36rem; margin: 3rem auto; padding: 0 1rem; }}
label {{ display: block; font-weight: 600; }}
input, button {{ font: inherit; padding: .5rem; margin: .35rem .35rem .35rem 0; max-width: 100%; }}
</style></head>
<body><main>
<h1>AtelierX 연결 승인 <span lang="en">· Approve connection</span></h1>
<p>{name} ({host})에서 선택한 작품의 활성 원고를 읽고 검사할 수 있습니다. 도구 응답은 {name}으로 전송됩니다.</p>
<p lang="en">{name} ({host}) can read and check the active manuscript of the selected work.
Tool results will be sent to {name}.</p>
{notice}
<form method="post" action="{AUTHORIZE_PATH}">
{fields}
<label for="pairing_code">AtelierX 연결 코드 <span lang="en">· Connection code</span></label>
<input id="pairing_code" name="pairing_code" type="password" autocomplete="off"
       maxlength="43" aria-describedby="connection-help">
<p id="connection-help">AtelierX에서 발급한 일회용 코드를 입력하세요.<br>
<span lang="en">Enter the one-time code generated in AtelierX.</span></p>
<button type="submit" name="decision" value="approve">연결 승인 <span lang="en">· Approve</span></button>
<button type="submit" name="decision" value="deny">취소 <span lang="en">· Cancel</span></button>
</form></main></body></html>""",
        status_code=400 if error else 200,
        headers=HEADERS,
    )


def _stored_link(link):
    if not isinstance(link, dict) or not isinstance(link.get('client_name'), str):
        return False
    if link['client_name'] not in CLIENTS or not isinstance(link.get('identity'), list):
        return False
    if not isinstance(link.get('work_id'), str) or not isinstance(link.get('work_name'), str):
        return False
    return all(
        isinstance(link.get(key, ''), str) and type(link.get(f'{key}_until', 0)) in (int, float)
        for key in ('pairing', 'authorization_code', 'access_token', 'refresh_token')
    )


class McpAccess:
    def __init__(self, path, works, is_unlocked):
        self._path = Path(path)
        self._works = works
        self._is_unlocked = is_unlocked
        self._lock = RLock()
        try:
            doc = read_json(self._path, {})
            if not isinstance(doc, dict) or doc.get('schema_version') not in (None, 1):
                raise ValueError
            url = doc.get('public_url', '')
            self._url = _public_url(url) if url else ''
            access = doc.get('access', {})
            if not isinstance(access, dict) or not all(_stored_link(link) for link in access.values()):
                raise ValueError
        except (OSError, ValueError):
            doc, self._url, access = {}, '', {}
        self._enabled = bool(self._url and doc.get('enabled') is True)
        self._access = access if self._url else {}

    def _save(self, public_url, enabled, access):
        write_json(
            self._path,
            {'schema_version': 1, 'public_url': public_url, 'enabled': enabled, 'access': access},
        )
        self._url, self._enabled, self._access = public_url, enabled, access

    def _replace(self, id_, link):
        self._save(self._url, self._enabled, self._access | {id_: link})

    @property
    def public_url(self):
        with self._lock:
            return self._url

    def accepts_host(self, host):
        with self._lock:
            dns_name = urlsplit(self._url).hostname
            return bool(self._enabled and dns_name and host.lower() in (dns_name, f'{dns_name}:443'))

    def view(self):
        with self._lock:
            return {
                'public_url': self._url,
                'enabled': self._enabled,
                'access': [
                    {
                        'id': id_,
                        'work_id': link['work_id'],
                        'work_name': link['work_name'],
                        'client_name': link['client_name'],
                    }
                    for id_, link in self._access.items()
                ],
            }

    def configure(self, data):
        with self._lock:
            if not isinstance(data, dict) or type(data.get('enabled', self._enabled)) is not bool:
                raise AppError(Msg('server.mcp.bad_settings', 'Invalid MCP settings.'), 400)
            enabled = data.get('enabled', self._enabled)
            url = data.get('public_url', self._url)
            try:
                if enabled or url != '':
                    url = _public_url(url)
            except ValueError:
                raise AppError(
                    Msg('server.mcp.bad_url', 'Enter a fixed HTTPS URL ending in /mcp.'), 400
                ) from None
            access = self._access if url == self._url else {}
            self._save(url, enabled, access)
            return self.view()

    def create(self, data):
        with self._lock:
            if not self._enabled or not self._is_unlocked():
                raise AppError(Msg('server.mcp.disabled', 'Enable MCP and unlock AtelierX first.'), 403)
            if not isinstance(data, dict):
                raise AppError(Msg('server.mcp.bad_connection', 'Select a service and a work.'), 400)
            client_name, work_id = data.get('client_name'), data.get('work_id')
            if (
                not isinstance(client_name, str)
                or client_name not in CLIENTS
                or not isinstance(work_id, str)
                or not work_id
            ):
                raise AppError(Msg('server.mcp.bad_connection', 'Select a service and a work.'), 400)
            work = self._works.get(work_id)
            try:
                identity = self._identity(work)
            except (AppError, OSError, ValueError):
                raise AppError(
                    Msg('server.mcp.unavailable_work', 'This work cannot be shared through MCP.'), 404
                ) from None
            code, digest = _secret()
            id_ = token_urlsafe(18)
            self._replace(
                id_,
                {
                    'work_id': work.id,
                    'work_name': work.name,
                    'identity': identity,
                    'client_name': client_name,
                    'pairing': digest,
                    'pairing_until': time() + PAIRING_SECONDS,
                },
            )
            return {'id': id_, 'code': code}

    def revoke(self, id_):
        with self._lock:
            if id_ not in self._access:
                raise AppError(Msg('server.mcp.missing_connection', 'MCP connection was not found.'), 404)
            self._save(self._url, self._enabled, {k: v for k, v in self._access.items() if k != id_})

    def reset(self):
        with self._lock:
            if self._url or self._path.exists():
                self._save('', False, {})

    def _identity(self, work):
        folder = work.folder.resolve(strict=True)
        if (
            work.folder.is_symlink()
            or work.folder.is_junction()
            or folder.parent != self._works.paths.works.resolve()
            or work.doc_path.resolve(strict=True) != folder / work.app.name / work.doc_path.name
        ):
            raise ValueError
        info = folder.stat()
        return [info.st_dev, info.st_ino, getattr(info, 'st_birthtime_ns', 0), work.doc().get('created_at')]

    def _bound_work(self, link):
        try:
            work = self._works.get(link['work_id'])
            return work if self._identity(work) == link['identity'] else None
        except (AppError, OSError, ValueError):
            return None

    def _connection(self, key, value):
        if not GENERATED_SECRET.fullmatch(value):
            return None
        digest = _digest(value)
        for id_, link in self._access.items():
            if _matches(link, key, digest):
                return id_, link
        return None

    def authorized_work(self, token):
        with self._lock:
            if not token or not self._enabled or not self._is_unlocked():
                return None
            result = self._connection('access_token', token)
            if result is None:
                return None
            work = self._bound_work(result[1])
            return work if self._is_unlocked() else None

    def _request_url(self, request):
        if self.accepts_host(request.headers.get('host', '')):
            return self._url
        return ''

    async def protected_metadata(self, request: Request):
        with self._lock:
            url = self._request_url(request)
        if not url:
            return _oauth_error('not_found', 404)
        return JSONResponse(
            {
                'resource': url,
                'authorization_servers': [url.removesuffix('/mcp')],
                'scopes_supported': [SCOPE],
                'bearer_methods_supported': ['header'],
            },
            headers=HEADERS,
        )

    async def server_metadata(self, request: Request):
        with self._lock:
            url = self._request_url(request)
        if not url:
            return _oauth_error('not_found', 404)
        issuer = url.removesuffix('/mcp')
        return JSONResponse(
            {
                'issuer': issuer,
                'authorization_endpoint': issuer + AUTHORIZE_PATH,
                'token_endpoint': issuer + TOKEN_PATH,
                'response_types_supported': ['code'],
                'scopes_supported': [SCOPE],
                'grant_types_supported': ['authorization_code', 'refresh_token'],
                'token_endpoint_auth_methods_supported': ['none'],
                'code_challenge_methods_supported': ['S256'],
                'client_id_metadata_document_supported': True,
                'authorization_response_iss_parameter_supported': True,
            },
            headers=HEADERS,
        )

    async def authorize(self, request: Request):
        try:
            params = (
                await _form(request) if request.method == 'POST' else _params(request.scope['query_string'])
            )
        except (ValueError, ClientDisconnect):
            return _oauth_error('invalid_request')

        with self._lock:
            url = self._request_url(request)
            if not url:
                return _oauth_error('not_found', 404)
            issuer = url.removesuffix('/mcp')
            origin = request.headers.get('origin')
            if (
                request.method == 'POST'
                and origin is not None
                and origin
                not in (
                    issuer,
                    issuer.removesuffix(':443'),
                )
            ):
                return _oauth_error('invalid_request', 403)
            client_id = params.get('client_id', '')
            redirect = params.get('redirect_uri', '')
            client_name = next(
                (name for name, entry in CLIENTS.items() if entry == (client_id, redirect)), ''
            )
            if not client_name:
                return _oauth_error('invalid_request')
            state = params.get('state', '')
            if len(state) > 1024:
                return _oauth_error('invalid_request')
            flow = _Authorization(
                issuer, url, client_name, client_id, redirect, state, params.get('code_challenge', '')
            )
            if params.get('response_type') != 'code':
                return flow.redirect(error='unsupported_response_type')
            if params.get('scope', SCOPE).split() not in ([], [SCOPE]):
                return flow.redirect(error='invalid_scope')
            if (
                params.get('resource', url) != url
                or params.get('code_challenge_method') != 'S256'
                or not GENERATED_SECRET.fullmatch(flow.challenge)
            ):
                return flow.redirect(error='invalid_request')
            if request.method == 'GET':
                return _consent(flow)
            if params.get('decision') == 'deny':
                return flow.redirect(error='access_denied')
            result = self._connection('pairing', params.get('pairing_code', '').strip())
            if result is None or not self._is_unlocked():
                return _consent(flow, error=True)
            id_, link = result
            if client_name != link['client_name'] or self._bound_work(link) is None:
                return _consent(flow, error=True)
            value, digest = _secret()
            updated = {
                **link,
                'authorization_code': digest,
                'authorization_code_until': time() + CODE_SECONDS,
                'challenge': flow.challenge,
            }
            del updated['pairing'], updated['pairing_until']
            self._replace(id_, updated)
            return flow.redirect(code=value)

    async def token(self, request: Request):
        try:
            params = await _form(request)
        except (ValueError, ClientDisconnect):
            return _oauth_error('invalid_request')
        grant_type = params.get('grant_type')
        if grant_type not in ('authorization_code', 'refresh_token'):
            return _oauth_error('unsupported_grant_type')
        parameter = 'code' if grant_type == 'authorization_code' else 'refresh_token'
        with self._lock:
            url = self._request_url(request)
            if not url:
                return _oauth_error('not_found', 404)
            if params.get('resource', url) != url:
                return _oauth_error('invalid_target')
            if params.get('scope', SCOPE).split() not in ([], [SCOPE]):
                return _oauth_error('invalid_scope')
            result = self._connection(grant_type, params.get(parameter, ''))
            if result is None or not self._is_unlocked():
                return _oauth_error('invalid_grant')
            id_, link = result
            client_id, redirect = CLIENTS[link['client_name']]
            if params.get('client_id') != client_id:
                return _oauth_error('invalid_grant')
            if grant_type == 'authorization_code':
                verifier = params.get('code_verifier', '')
                if (
                    params.get('redirect_uri') != redirect
                    or not OAUTH_CHARS.fullmatch(verifier)
                    or not compare_digest(_challenge(verifier), link['challenge'])
                ):
                    return _oauth_error('invalid_grant')
            if self._bound_work(link) is None or not self._is_unlocked():
                return _oauth_error('invalid_grant')
            return self._issue_tokens(id_, link)

    def _issue_tokens(self, id_, link):
        access, access_hash = _secret()
        refresh, refresh_hash = _secret()
        now = time()
        updated = {
            **link,
            'access_token': access_hash,
            'access_token_until': now + ACCESS_SECONDS,
            'refresh_token': refresh_hash,
            'refresh_token_until': now + REFRESH_SECONDS,
        }
        for key in ('authorization_code', 'authorization_code_until', 'challenge'):
            updated.pop(key, None)
        self._replace(id_, updated)
        return JSONResponse(
            {
                'token_type': 'Bearer',
                'access_token': access,
                'refresh_token': refresh,
                'expires_in': ACCESS_SECONDS,
                'scope': SCOPE,
            },
            headers=HEADERS,
        )
