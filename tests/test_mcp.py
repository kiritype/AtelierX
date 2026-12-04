"""Exercise the public HTTP service on a separate host from the local AtelierX session."""

import base64
import hashlib
import json
from urllib.parse import parse_qs, urlsplit

import pytest

from atelierx.core.mcp_auth import CLIENTS, SCOPE, McpAccess

ORIGIN = 'https://mcp.atelierx.example'
RESOURCE = f'{ORIGIN}/mcp'
VERIFIER = 'v' * 50
CHALLENGE = base64.urlsafe_b64encode(hashlib.sha256(VERIFIER.encode()).digest()).decode().rstrip('=')


@pytest.fixture
def manuscripts(unlocked):
    state = unlocked.app.state.app
    work = state.works.create('MCP sample', 'W001')
    work.update_doc({'overrides': {'limits': {'main': {'max': 15}}, 'lorebook': {'max_active': 1}}})
    for name, kind, meta, body in (
        ('Main.md', 'main', {}, 'The scene opens in the city. <MissingCard />\nSecond line.'),
        ('Harbor.md', 'lorebook', {'keywords': ['harbor'], 'priority': 2}, 'The harbor is busy.'),
        ('Market.md', 'lorebook', {'keywords': ['harbor']}, 'The market opens at noon.'),
        ('Private.md', 'note', {}, 'AtelierX private note.'),
        ('Disabled.md', 'lorebook', {'enabled': False}, 'AtelierX disabled item.'),
    ):
        work.create_file(name, kind)
        work.save_item(name, meta, body, None)
    other = state.works.create('Unshared', 'W002')
    other.create_file('Evening.md', 'lorebook')
    other.save_item('Evening.md', {}, 'An unshared manuscript.', None)
    (work.folder / 'Extra.txt').write_text('plain unshared file', encoding='utf-8')
    response = unlocked.put('/api/mcp', json={'public_url': RESOURCE, 'enabled': True})
    assert response.status_code == 200
    return work


def _call(client, method, params=None, token=None):
    headers = {'Accept': 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-11-25'}
    if token:
        headers['Authorization'] = f'Bearer {token}'
    return client.post(
        RESOURCE, json={'jsonrpc': '2.0', 'method': method, 'id': 1, 'params': params or {}}, headers=headers
    )


def _tool(client, token, name, arguments=None):
    return _call(client, 'tools/call', {'name': name, 'arguments': arguments or {}}, token)


def _payload(response):
    assert response.status_code == 200, response.text
    result = response.json()['result']
    assert not result.get('isError'), result
    return result.get('structuredContent') or json.loads(result['content'][0]['text'])


def _pair(client, work, name):
    response = client.post('/api/mcp/access', json={'work_id': work.id, 'client_name': name})
    assert response.status_code == 201, response.text
    return response.json()


def _flow(name):
    client_id, callback = CLIENTS[name]
    return {
        'response_type': 'code',
        'client_id': client_id,
        'redirect_uri': callback,
        'resource': RESOURCE,
        'scope': SCOPE,
        'state': 'client-state',
        'code_challenge_method': 'S256',
        'code_challenge': CHALLENGE,
    }


def _approve(client, flow, pairing):
    response = client.post(
        f'{ORIGIN}/mcp/authorize',
        data={**flow, 'pairing_code': pairing},
        headers={'Origin': ORIGIN},
        follow_redirects=False,
    )
    assert response.status_code == 303, response.text
    url = urlsplit(response.headers['Location'])
    assert response.headers['Location'].split('?')[0] == flow['redirect_uri']
    params = parse_qs(url.query)
    assert params['iss'] == [ORIGIN] and params['state'] == ['client-state']
    return params['code'][0]


def _exchange(client, flow, code, **overrides):
    return client.post(
        f'{ORIGIN}/mcp/token',
        data={
            'grant_type': 'authorization_code',
            'code': code,
            'client_id': flow['client_id'],
            'resource': RESOURCE,
            'redirect_uri': flow['redirect_uri'],
            'code_verifier': VERIFIER,
            **overrides,
        },
    )


def _connect(client, work, name):
    pair = _pair(client, work, name)
    flow = _flow(name)
    reply = client.get(f'{ORIGIN}/mcp/authorize', params=flow)
    assert reply.status_code == 200
    assert (
        'pairing_code' in reply.text and "frame-ancestors 'none'" in reply.headers['Content-Security-Policy']
    )
    code = _approve(client, flow, pair['code'])
    tokens = _exchange(client, flow, code)
    assert tokens.status_code == 200, tokens.text
    return pair['id'], tokens.json()


def test_mcp_two_client_workflow_and_local_result_parity(unlocked, manuscripts):
    work = manuscripts
    index = f'/api/works/{work.id}'
    for name in CLIENTS:
        _, tokens = _connect(unlocked, work, name)
        token = tokens['access_token']
        initialized = _call(
            unlocked,
            'initialize',
            {
                'protocolVersion': '2025-11-25',
                'capabilities': {},
                'clientInfo': {'name': name, 'version': 'test'},
            },
            token,
        )
        assert initialized.json()['result']['serverInfo']['name'] == 'AtelierX'
        tools = _call(unlocked, 'tools/list', token=token).json()['result']['tools']
        assert {tool['name'] for tool in tools} == {
            'find_items',
            'read_item',
            'check_work',
            'preview_lorebook',
        }
        assert all(tool['annotations']['readOnlyHint'] for tool in tools)
        found = _payload(_tool(unlocked, token, 'find_items', {'query': 'opens'}))
        assert {item['path'] for item in found['items']} == {'Main.md', 'Market.md'}
        result = _payload(_tool(unlocked, token, 'check_work'))
        reported = {(row['path'], row['message']['key']) for row in result['issues']}
        screen_issues = unlocked.get(f'{index}/check').json()
        expected = {
            (row['path'], row['message']['key'])
            for row in screen_issues
            if row['path'] not in {'Private.md', 'Disabled.md'}
        }
        assert reported == expected
        assert {('Main.md', 'check.too_big'), ('Main.md', 'check.jsx_call_missing')} <= reported
        issues = {row['message']['key']: row['message']['text'] for row in result['issues']}
        assert '15' in issues['check.too_big'] and 'MissingCard' in issues['check.jsx_call_missing']
        excerpt = _payload(_tool(unlocked, token, 'read_item', {'path': 'Main.md', 'line_count': 1}))
        assert 'MissingCard' in excerpt['body'] and 'Second line' not in excerpt['body']
        preview = _payload(_tool(unlocked, token, 'preview_lorebook', {'message': 'Go to the harbor'}))
        screen = unlocked.post(f'{index}/chat/preview', json={'message': 'Go to the harbor'}).json()
        assert [(row['path'], row['keyword']) for row in preview['picked']] == [
            (row['path'], row['keyword']) for row in screen['picked']
        ]
        assert [(row['path'], row['why']) for row in preview['skipped']] == [
            (row['path'], row['why']) for row in screen['skipped']
        ]
        assert {'Harbor.md', 'Market.md'} == {row['path'] for row in preview['picked'] + preview['skipped']}


def test_mcp_access_is_scoped_revocable_and_blocked_by_lock(unlocked, manuscripts):
    chatgpt_id, chatgpt = _connect(unlocked, manuscripts, 'ChatGPT')
    _, claude = _connect(unlocked, manuscripts, 'Claude')
    gpt_token, claude_token = chatgpt['access_token'], claude['access_token']
    for private_path in ('Private.md', 'Disabled.md', 'Extra.txt', 'Evening.md', '../Unshared/Evening.md'):
        response = _tool(unlocked, gpt_token, 'read_item', {'path': private_path})
        assert response.json()['result']['isError'], response.text
    listing = _payload(_tool(unlocked, gpt_token, 'find_items'))
    assert {item['path'] for item in listing['items']} == {'Main.md', 'Harbor.md', 'Market.md'}
    assert unlocked.delete(f'/api/mcp/access/{chatgpt_id}').status_code == 200
    assert _call(unlocked, 'tools/list', token=gpt_token).status_code == 401
    assert _call(unlocked, 'tools/list', token=claude_token).status_code == 200
    assert unlocked.post('/api/auth/lock').status_code == 200
    assert _call(unlocked, 'tools/list', token=claude_token).status_code == 401
    assert unlocked.get('/api/mcp').status_code == 401

    assert unlocked.post('/api/auth/unlock', json={'password': 'pass1234'}).status_code == 200
    assert _call(unlocked, 'tools/list', token=claude_token).status_code == 200
    assert unlocked.post('/api/auth/reset', json={'confirm': 'RESET', 'password': 'short'}).status_code == 400
    assert _call(unlocked, 'tools/list', token=claude_token).status_code == 200
    assert (
        unlocked.post(
            '/api/auth/reset', json={'confirm': 'RESET', 'password': 'new-test-password'}
        ).status_code
        == 200
    )
    assert not unlocked.get('/api/mcp').json()['enabled']
    assert _call(unlocked, 'tools/list', token=claude_token).status_code == 404


def test_mcp_metadata_host_and_oauth_grant_validation(unlocked, manuscripts):
    unauthorized = _call(unlocked, 'tools/list')
    assert unauthorized.status_code == 401
    metadata_url = f'{ORIGIN}/.well-known/oauth-protected-resource/mcp'
    assert f'resource_metadata="{metadata_url}"' in unauthorized.headers['WWW-Authenticate']
    resource_metadata = unlocked.get(metadata_url).json()
    assert resource_metadata['resource'] == RESOURCE and resource_metadata['authorization_servers'] == [
        ORIGIN
    ]
    metadata = unlocked.get(f'{ORIGIN}/.well-known/oauth-authorization-server').json()
    assert metadata['issuer'] == ORIGIN and metadata['authorization_response_iss_parameter_supported']
    assert metadata['client_id_metadata_document_supported'] and metadata[
        'code_challenge_methods_supported'
    ] == ['S256']
    assert unlocked.get(f'{ORIGIN}/api/mcp').status_code == 400
    assert unlocked.get('/.well-known/oauth-authorization-server').status_code == 404
    assert unlocked.get('https://wrong.example/.well-known/oauth-authorization-server').status_code == 404
    assert unlocked.get(metadata_url, headers={'Origin': 'https://wrong.example'}).status_code == 403

    pair = _pair(unlocked, manuscripts, 'Claude')
    flow = _flow('Claude')
    # A locally assigned code for Claude cannot authorize ChatGPT.
    wrong = unlocked.post(
        f'{ORIGIN}/mcp/authorize',
        data={**_flow('ChatGPT'), 'pairing_code': pair['code']},
        follow_redirects=False,
    )
    assert wrong.status_code != 303
    code = _approve(unlocked, flow, pair['code'])
    assert _exchange(unlocked, flow, code, code_verifier='w' * 50).status_code == 400
    assert _exchange(unlocked, flow, code, resource='https://wrong.example/mcp').status_code == 400
    tokens = _exchange(unlocked, flow, code).json()
    assert _exchange(unlocked, flow, code).status_code == 400

    refresh_data = {
        'grant_type': 'refresh_token',
        'client_id': flow['client_id'],
        'refresh_token': tokens['refresh_token'],
        'resource': RESOURCE,
    }
    refresh = unlocked.post(f'{ORIGIN}/mcp/token', data=refresh_data)
    assert refresh.status_code == 200, refresh.text
    assert unlocked.post(f'{ORIGIN}/mcp/token', data=refresh_data).status_code == 400
    assert _call(unlocked, 'tools/list', token=tokens['access_token']).status_code == 401
    assert _call(unlocked, 'tools/list', token=refresh.json()['access_token']).status_code == 200


def test_mcp_persisted_access_is_bound_to_the_original_work(unlocked, manuscripts):
    state = unlocked.app.state.app
    _, tokens = _connect(unlocked, manuscripts, 'Claude')
    access_file = state.paths.config / 'mcp.json'
    stored = access_file.read_text(encoding='utf-8')
    assert tokens['access_token'] not in stored and tokens['refresh_token'] not in stored

    restored = McpAccess(access_file, state.works, lambda: state.vault.unlocked)
    token = tokens['access_token']
    assert restored.authorized_work(token).id == 'W001'
    state.works.rename('W001', 'Renamed manuscript')
    assert restored.authorized_work(token).name == 'Renamed manuscript'
    state.works.delete('W001')
    state.works.create('Replacement manuscript', 'W001')
    assert restored.authorized_work(token) is None
    assert _call(unlocked, 'tools/list', token=token).status_code == 401
