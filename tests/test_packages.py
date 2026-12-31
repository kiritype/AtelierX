"""Work and settings packages (#46, #47)."""

import io
import json
import zipfile

import pytest
from starlette.testclient import TestClient

from atelierx.api.app import build_app
from atelierx.core.paths import REPO_ROOT, AppPaths
from conftest import FAST_KDF
from image_ids import image_id
from test_image import FakeComfy


def _other_app(tmp_path, password='other-pass-99'):
    root = tmp_path / 'other-app'
    paths = AppPaths(
        root=root, defaults=REPO_ROOT / 'defaults', samples=REPO_ROOT / 'samples', web=root / 'web'
    )
    client = TestClient(build_app(paths, kdf=FAST_KDF), base_url='http://127.0.0.1:8765')
    client.__enter__()
    assert client.post('/api/auth/setup', json={'password': password, 'language': 'ko'}).status_code == 200
    return client, paths


def _work_with_an_adopted_image(c):
    wid = c.post('/api/samples/single/install').json()['id']
    runtime = c.app.state.app.image
    runtime.comfy = FakeComfy()
    runtime.set_paused(True)
    c.post(
        f'/api/works/{wid}/image/jobs',
        json={
            'targets': [{'character_id': 'C001', 'outfit_id': 'o01', 'expression_id': 'smile'}],
            'count': 2,
        },
    )
    for job in list(runtime.jobs):
        job['status'] = 'running'
        runtime.run_job(job)
    first = c.get('/api/image/gallery', params={'work': wid, 'sort': 'code'}).json()['results'][0]['path']
    c.post('/api/image/gallery/review', json={'verdict': 'pass', 'items': [{'path': first}]})
    return wid, first


def _upload(c, data):
    return c.post('/api/packages/upload', content=data, headers={'Content-Type': 'application/zip'})


def test_a_work_package_comes_back_under_a_new_id_with_its_adopted_image(unlocked, tmp_path):
    c = unlocked
    wid, adopted = _work_with_an_adopted_image(c)
    work = c.app.state.app.works.get(wid)
    c.post(f'/api/works/{wid}/snapshots', json={})
    plan = c.post('/api/packages/works/plan', json={'ids': [wid], 'options': {'images': 'adopted'}}).json()
    assert plan['works'][0]['images'] == 1 and plan['bytes'] > 0

    package = c.post('/api/packages/works/export', json={'ids': [wid], 'options': {'images': 'adopted'}})
    assert package.status_code == 200 and package.headers['content-type'] == 'application/zip'
    names = zipfile.ZipFile(io.BytesIO(package.content)).namelist()
    assert 'atelierx-package.json' in names and f'works/0/output/{adopted}' in names
    assert not any('/.atelierx/history/' in n for n in names)  # no history unless asked
    assert sum(n.startswith('works/0/output/') and n.endswith('.png') for n in names) == 1

    seen = _upload(c, package.content).json()
    assert seen['kind'] == 'works' and seen['works'][0]['id_taken'] and seen['works'][0]['name_taken']
    done = c.post('/api/packages/works/import', json={'token': seen['token'], 'works': [{'index': 0}]}).json()
    (imported,) = done['imported']
    assert imported['renumbered'] and imported['id'] != wid and imported['name'] == f'{work.name} (2)'
    new_id = imported['id']
    copied = adopted.replace(f'{wid}/', f'{new_id}/', 1)
    output = c.app.state.app.paths.output
    assert (output / copied).is_file()
    assert json.loads((output / copied).with_suffix('.json').read_text(encoding='utf-8'))['work_id'] == new_id
    board = c.get(f'/api/works/{new_id}/image/board').json()
    assert (
        board['characters'][0]['cells'][f'o01/{image_id(c, "expressions", "smile", new_id)}']['state']
        == 'adopted'
    )
    assert c.get(f'/api/works/{wid}/image/board').json()['adopted'] == 1  # the original is untouched
    # The token is used up.
    again = c.post('/api/packages/works/import', json={'token': seen['token'], 'works': [{'index': 0}]})
    assert again.status_code == 404


def test_a_work_package_keeps_its_id_in_another_app(unlocked, tmp_path):
    c = unlocked
    wid, adopted = _work_with_an_adopted_image(c)
    package = c.post(
        '/api/packages/works/export', json={'ids': [wid], 'options': {'images': 'all', 'history': True}}
    ).content
    other, other_paths = _other_app(tmp_path)
    try:
        seen = _upload(other, package).json()
        assert not seen['works'][0]['id_taken']
        done = other.post(
            '/api/packages/works/import', json={'token': seen['token'], 'works': [{'index': 0}]}
        ).json()
        assert done['imported'][0]['id'] == wid and not done['imported'][0]['renumbered']
        assert (other_paths.output / adopted).is_file()
        items = other.get(f'/api/works/{wid}/tree').json()
        assert items  # the work opens
        page = other.get('/api/image/gallery', params={'work': wid}).json()
        assert page['total'] == 2 and sum(i['adopted'] for i in page['results']) == 1
    finally:
        other.__exit__(None, None, None)


def test_a_package_cannot_write_outside_where_it_goes(unlocked):
    c = unlocked
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w') as archive:
        archive.writestr(
            'atelierx-package.json',
            json.dumps(
                {'format': 'atelierx-package', 'kind': 'works', 'works': [{'id': 'W009', 'name': 'x'}]}
            ),
        )
        archive.writestr('works/0/work/../../../evil.txt', 'x')
    assert _upload(c, buffer.getvalue()).status_code == 400
    assert _upload(c, b'not a zip').status_code == 400


def test_settings_package_restores_design_style_and_theme(unlocked):
    preferences = {'theme': 'light', 'design_style': 'blue-studio'}
    assert unlocked.patch('/api/settings', json=preferences).status_code == 200
    package = unlocked.post('/api/packages/settings/export', json={'areas': ['settings']})
    changed = unlocked.patch('/api/settings', json={'theme': 'dark', 'design_style': 'echo-coral'})
    assert changed.json()['design_style'] == 'echo-coral'
    token = _upload(unlocked, package.content).json()['token']
    restored = unlocked.post('/api/packages/settings/import', json={'token': token, 'areas': ['settings']})
    assert restored.status_code == 200
    status = unlocked.get('/api/auth/status').json()
    assert status['theme'] == 'light'
    assert status['design_style'] == 'blue-studio'


def test_settings_travel_with_or_without_the_vault(unlocked, tmp_path):
    c = unlocked
    c.post(
        '/api/vault', json={'name': 'gemini', 'kind': 'llm_api_key', 'value': 'secret-value-123', 'note': ''}
    )
    personas = c.get('/api/personas').json()
    saved = c.put(
        '/api/personas',
        json={
            'base_revision': personas['revision'],
            'personas': [{'name': '도윤', 'description': '여러 줄\n설명'}],
        },
    )
    assert saved.status_code == 200, saved.text
    package = c.post(
        '/api/packages/settings/export', json={'areas': ['personas', 'providers', 'vault', 'nope']}
    )
    names = zipfile.ZipFile(io.BytesIO(package.content)).namelist()
    assert 'settings/personas/personas.json' in names and 'settings/vault/vault.json' in names

    other, other_paths = _other_app(tmp_path)
    try:
        mine = other.get('/api/personas').json()
        other.put(
            '/api/personas',
            json={'base_revision': mine['revision'], 'personas': [{'name': '원래', 'description': ''}]},
        )
        seen = _upload(other, package.content).json()
        assert {a['area'] for a in seen['areas']} == {'personas', 'providers', 'vault'}
        wrong = other.post(
            '/api/packages/settings/import',
            json={'token': seen['token'], 'areas': ['vault'], 'vault_password': 'nope'},
        )
        assert wrong.status_code == 401 and wrong.json()['error']['key'] == 'server.package.vault_password'
        done = other.post(
            '/api/packages/settings/import',
            json={'token': seen['token'], 'areas': ['personas', 'vault'], 'vault_password': 'pass1234'},
        ).json()
        assert set(done['applied']) == {'personas', 'vault'} and done['backup']
        assert [p['name'] for p in other.get('/api/personas').json()['personas']] == ['도윤']
        assert other.app.state.app.vault.reveal('gemini') == 'secret-value-123'
        assert (other_paths.state / 'packages' / 'backups' / done['backup']).is_file()
    finally:
        other.__exit__(None, None, None)


@pytest.mark.parametrize(
    'field,value',
    [
        ('name', '../outside'),
        ('name', 'nested/name'),
        ('name', 'C:/outside'),
        ('name', 'NUL'),
        ('name', 'folder.'),
        ('name', '...'),
        ('id', '../outside'),
        ('id', 'C:outside'),
        ('name', None),
    ],
)
def test_package_manifest_rejects_unsafe_identity_before_import(unlocked, field, value):
    entry = {'id': 'W009', 'name': 'Safe work'}
    entry[field] = value
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w') as archive:
        archive.writestr(
            'atelierx-package.json',
            json.dumps(
                {
                    'format': 'atelierx-package',
                    'kind': 'works',
                    'works': [entry],
                }
            ),
        )
        archive.writestr('works/0/work/note.md', 'synthetic fixture')
    before = list(unlocked.app.state.app.paths.works.glob('*'))
    assert _upload(unlocked, buffer.getvalue()).status_code == 400
    assert list(unlocked.app.state.app.paths.works.glob('*')) == before


def test_package_document_identity_must_match_manifest(unlocked):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w') as archive:
        archive.writestr(
            'atelierx-package.json',
            json.dumps(
                {
                    'format': 'atelierx-package',
                    'kind': 'works',
                    'works': [{'id': 'W009', 'name': 'Synthetic work'}],
                }
            ),
        )
        archive.writestr('works/0/work/.atelierx/work.json', json.dumps({'id': 'W010'}))
    assert _upload(unlocked, buffer.getvalue()).status_code == 400


@pytest.mark.parametrize('persistent', [False, True])
def test_partial_work_import_retries_rollback_before_admitting_requests(unlocked, monkeypatch, persistent):
    server = unlocked.app.state.app
    wid, adopted = _work_with_an_adopted_image(unlocked)
    before_works = {path.name for path in server.paths.works.iterdir()}
    reviews = server.paths.output / 'reviews.json'
    backup = reviews.with_suffix('.json.bak')
    if not persistent:
        backup.write_bytes(b'{"records": {}, "adopted": {}, "history": []}')
    backup_bytes = backup.read_bytes() if backup.is_file() else None
    before_files = {path for path in server.paths.output.rglob('*') if path.is_file()}
    before_reviews = reviews.read_bytes()
    before_image = (server.paths.output / adopted).read_bytes()
    archive = unlocked.post('/api/packages/works/export', json={'ids': [wid]}).content
    token = _upload(unlocked, archive).json()['token']
    merge = server.packages._merge_reviews
    scan = server.image.gallery.scan
    failed_scans = 0

    def interrupted_merge(*args):
        merge(*args)
        raise OSError('import interrupted')

    def scan_during_rollback(*args, **kwargs):
        nonlocal failed_scans
        failed_scans += 1
        if persistent or failed_scans == 1:
            raise OSError('gallery index unavailable')
        return scan(*args, **kwargs)

    monkeypatch.setattr(server.packages, '_merge_reviews', interrupted_merge)
    monkeypatch.setattr(server.image.gallery, 'scan', scan_during_rollback)
    url = '/api/packages/works/import'
    body = {'token': token, 'works': [{'index': 0}]}
    if persistent:
        response = unlocked.post(url, json=body)
        assert response.status_code == 409
        assert response.json()['error']['key'] == 'server.package.recovery_failed'
        assert 'gallery index unavailable' in response.json()['error']['text']
        blocked = unlocked.get('/api/works')
        assert (
            blocked.status_code == 409 and blocked.json()['error']['key'] == 'server.data.recovery_required'
        )
    else:
        with pytest.raises(OSError, match='gallery index unavailable'):
            unlocked.post(url, json=body)
        assert unlocked.get('/api/works').status_code == 200
    assert failed_scans >= 2
    assert {path.name for path in server.paths.works.iterdir()} == before_works
    assert {path for path in server.paths.output.rglob('*') if path.is_file()} == before_files
    assert reviews.read_bytes() == before_reviews
    assert (backup.read_bytes() if backup.exists() else None) == backup_bytes
    assert (server.paths.output / adopted).read_bytes() == before_image
