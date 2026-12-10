"""Single free-prompt generation uses the existing service worker without external requests."""

import io
from types import SimpleNamespace

import pytest
from PIL import Image

from atelierx.image import library
from atelierx.image.generation import GenerationMixin
from atelierx.image.preset_models import PresetModels
from atelierx.image.uuid_migration import resolve
from test_image import FakeComfy


def _png():
    out = io.BytesIO()
    Image.new('RGB', (32, 24), (60, 120, 180)).save(out, format='PNG')
    return out.getvalue()


def test_single_checks_selected_preset_hash_without_replacing_frozen_sources(paths, monkeypatch):
    generation = GenerationMixin()
    generation.paths = paths
    generation.comfy = FakeComfy()
    generation.comfy.url = 'http://127.0.0.1:8188'
    generation.services = {'comfyui': SimpleNamespace(id='comfyui')}
    generation.preset_models = PresetModels(generation)
    preset = {
        'name': 'Ink',
        'service': 'comfyui',
        'family': 'anima',
        'settings': {'model': 'fixture.safetensors'},
        'artist': {'positive': ['current preset tag']},
        'resources': [{'kind': 'model', 'name': 'fixture.safetensors', 'sha256': 'a' * 64}],
    }
    library.save_preset(paths, 'ink', preset)
    request = {
        'preset_id': 'ink',
        'positive': 'scene',
        'settings': {'model': 'fixture.safetensors', 'seed': 42},
        'prompt_sources': [],
    }
    verified = []

    def check(resource, *_args, **_kwargs):
        verified.append(resource['sha256'])
        return len(verified) > 1

    monkeypatch.setattr(generation.preset_models, '_existing', check)
    monkeypatch.setattr('atelierx.image.generation.validate_settings', lambda settings, _catalog: settings)
    with pytest.raises(ValueError) as failure:
        generation._single_job(None, request, reference_entry=None)
    assert failure.value.args[0].key == 'server.presets.models.not_ready'
    assert generation._single_job(None, request, reference_entry=None)['snapshot']['positive'] == 'scene'
    assert verified == ['a' * 64, 'a' * 64]
    assert generation._single_job(None, {**request, 'preset_id': 'deleted'}, reference_entry=None)
    assert len(verified) == 2


def _setup(client, standalone=False):
    wid = None if standalone else client.post('/api/works', json={'name': 'A blank work'}).json()['id']
    runtime = client.app.state.app.image
    runtime.set_paused(True)
    runtime.comfy = FakeComfy()
    return wid, runtime


def test_standalone_saved_history_survives_app_restart_and_queue_clear(paths, monkeypatch):
    from starlette.testclient import TestClient

    from atelierx.api.app import build_app
    from conftest import FAST_KDF

    with TestClient(build_app(paths, kdf=FAST_KDF), base_url='http://127.0.0.1:8765') as client:
        assert client.get('/api/image/single/runs').status_code == 401
        assert client.post('/api/image/single', json={'positive': 'test'}).status_code == 401
        client.post('/api/auth/setup', json={'password': 'pass1234', 'language': 'ko'})
        _, runtime = _setup(client, True)
        draft = {
            'schema_version': 3,
            'positive': 'Unfinished scene',
            'negative': '',
            'preset': '',
            'service': 'comfyui',
            'settings': {'comfyui': {'seed': 17}, 'novelai': {}, 'pixai': {}},
            'sources': [],
        }
        revision = client.get('/api/image/single/draft').json()['revision']
        assert (
            client.put('/api/image/single/draft', json={'draft': draft, 'revision': revision}).status_code
            == 200
        )
        adapter = runtime.services['comfyui']
        monkeypatch.setattr(adapter, 'busy', lambda: False)
        monkeypatch.setattr(adapter, 'submit', lambda job: {'id': 'fake', 'record': {}})
        monkeypatch.setattr(adapter, 'poll', lambda job, request: {'image': _png()})
        response = client.post(
            '/api/image/single',
            json={
                'positive': 'lakeside',
                'settings': {'seed': 42},
                'prompt_sources': [
                    {
                        'kind': 'style',
                        'id': 'deleted',
                        'name': 'Past style',
                        'positive': 'soft light',
                        'negative': '',
                    }
                ],
            },
        )
        assert response.status_code == 200, response.text
        job_id = response.json()['job_id']
        job = runtime.queue.get(job_id)
        job['status'] = 'running'
        runtime.run_job(job)
        assert job['status'] == 'done'
        runtime.remove_finished(job_id)
        before = client.get('/api/image/single/runs').json()['runs']
        assert before[0]['actual']['positive'] == 'lakeside, soft light'
    with TestClient(build_app(paths, kdf=FAST_KDF), base_url='http://127.0.0.1:8765') as restarted:
        assert restarted.post('/api/auth/unlock', json={'password': 'pass1234'}).status_code == 200
        after = restarted.get('/api/image/single/runs').json()['runs']
        assert after == before
        assert restarted.get('/api/works').json()['works'] == []
        assert restarted.get(after[0]['image_url']).status_code == 200
        assert restarted.get('/api/image/single/draft').json()['draft'] == draft


def test_standalone_draft_rejects_stale_and_invalid_saves(unlocked):
    client = unlocked
    url = '/api/image/single/draft'
    revision = client.get(url).json()['revision']
    draft = {
        'schema_version': 3,
        'positive': 'First window',
        'negative': '',
        'preset': '',
        'service': 'comfyui',
        'settings': {key: {} for key in ('comfyui', 'novelai', 'pixai')},
        'sources': [],
    }
    saved = client.put(url, json={'draft': draft, 'revision': revision})
    assert saved.status_code == 200
    stale = client.put(url, json={'draft': {**draft, 'positive': 'Second window'}, 'revision': revision})
    assert stale.status_code == 409 and stale.json()['error']['key'] == 'server.single.draft_stale'
    for invalid in (
        None,
        {},
        {**draft, 'schema_version': 99},
        {**draft, 'settings': []},
        {**draft, 'positive': 'x' * 30001},
    ):
        assert (
            client.put(url, json={'draft': invalid, 'revision': saved.json()['revision']}).status_code == 400
        )
    assert client.get(url).json()['draft'] == draft
    assert client.get('/api/works').json()['works'] == []


@pytest.mark.parametrize('service', ['comfyui', 'novelai', 'pixai'])
@pytest.mark.parametrize('standalone', [False, True])
def test_single_generation_saves_and_restores_without_character(unlocked, monkeypatch, service, standalone):
    client = unlocked
    wid, runtime = _setup(client, standalone)
    url = '/api/image/single' if standalone else f'/api/works/{wid}/image/single'
    adapter = runtime.services[service]
    sent = []
    monkeypatch.setattr(adapter, 'busy', lambda: False)
    monkeypatch.setattr(
        adapter, 'submit', lambda job: (sent.append(job['snapshot']), {'id': 'remote-id', 'record': {}})[1]
    )
    monkeypatch.setattr(adapter, 'poll', lambda job, request: {'image': _png()})
    request = {
        'service': service,
        'positive': 'two people beside a lake',
        'negative': 'blur',
        'settings': {'seed': 17},
    }
    response = client.post(url, json=request)
    assert response.status_code == 200, response.text
    job_id = response.json()['job_id']
    job = runtime.queue.get(job_id)
    assert job['kind'] == 'single' and job['work_id'] == wid
    assert 'character_id' not in job and job['review_requested'] is False
    assert job['snapshot']['positive'] == request['positive']
    assert job['snapshot']['negative'] == request['negative']
    job['status'] = 'running'
    runtime.run_job(job)
    assert job['status'] == 'done' and sent[0]['settings']['seed'] == 17
    runs = client.get(f'{url}/runs').json()['runs']
    assert runs[0]['id'] == job_id and runs[0]['status'] == 'done'
    assert runs[0]['request']['positive'] == request['positive']
    assert runs[0]['path'].startswith('_standalone/' if standalone else f'_single/{wid}/')
    assert client.get(runs[0]['image_url']).status_code == 200
    record = runtime.gallery.metadata(runs[0]['path'])
    assert record['schema_version'] == (4 if standalone else 2) and record['kind'] == 'single'
    runtime.remove_finished(job_id)
    saved = client.get(f'{url}/runs').json()['runs']
    assert saved[0]['id'] == job_id and saved[0]['request']['settings']['seed'] == 17
    assert saved[0]['actual']['positive'] == request['positive']
    assert saved[0]['actual']['negative'] == request['negative']
    assert saved[0]['actual']['settings']['seed'] == 17
    assert 'generation_preset' not in saved[0]['actual']
    if standalone:
        assert client.get('/api/works').json()['works'] == []
        other = client.post('/api/works', json={'name': 'Unrelated'}).json()['id']
        assert client.get(f'/api/works/{other}/image/single/runs').json()['runs'] == []
    else:
        assert client.get('/api/image/single/runs').json()['runs'] == []


@pytest.mark.parametrize('service', ['comfyui', 'novelai', 'pixai'])
@pytest.mark.parametrize('standalone', [False, True])
def test_single_cancel_retry_failure_and_queue_resume(unlocked, monkeypatch, service, standalone):
    client = unlocked
    wid, runtime = _setup(client, standalone)
    url = '/api/image/single' if standalone else f'/api/works/{wid}/image/single'
    body = {'positive': 'a city at dusk', 'service': service, 'settings': {'seed': 3}}
    first = client.post(url, json=body).json()['job_id']
    assert client.post(f'/api/image/jobs/{first}/cancel').status_code == 200
    assert runtime.queue.get(first)['status'] == 'cancelled'
    retried = client.post(f'/api/image/jobs/{first}/retry').json()['job_id']
    assert retried != first
    assert runtime.queue.get(retried)['snapshot']['request']['positive'] == body['positive']
    adapter = runtime.services[service]
    monkeypatch.setattr(adapter, 'busy', lambda: False)
    monkeypatch.setattr(adapter, 'submit', lambda job: (_ for _ in ()).throw(RuntimeError('fake failure')))
    job = runtime.queue.get(retried)
    job['status'] = 'running'
    runtime.run_job(job)
    assert job['status'] == 'failed' and runtime.paused
    again = client.post(f'/api/image/jobs/{retried}/retry').json()['job_id']
    assert client.get('/api/image/queue?paused_only=true').json() == {'paused': True}
    assert runtime.queue.get(again)['status'] == 'queued'
    assert client.post('/api/image/queue/resume').json()['paused'] is False
    assert client.get('/api/image/queue?paused_only=true').json() == {'paused': False}
    assert runtime.queue.get(again)['status'] == 'queued'
    runs = client.get(f'{url}/runs').json()['runs']
    assert {row['status'] for row in runs} == {'cancelled', 'failed', 'queued'}
    assert runtime.queue.get(again)['work_id'] == wid


def test_single_validation_rejects_empty_and_unsupported_settings(unlocked):
    client = unlocked
    wid, runtime = _setup(client)
    url = f'/api/works/{wid}/image/single'
    assert client.post(url, json={'positive': ''}).status_code == 400
    for service in ('comfyui', 'novelai', 'pixai'):
        response = client.post(
            url, json={'positive': 'test', 'service': service, 'settings': {'unused_option': 1}}
        )
        assert response.status_code == 400
        assert response.json()['error']['key'] == 'server.single.unsupported_settings'
    assert runtime.queue.queued_count() == 0


@pytest.mark.parametrize('standalone', [False, True])
def test_single_frozen_sources_are_ordered_saved_and_not_reexpanded(unlocked, monkeypatch, standalone):
    client = unlocked
    wid, runtime = _setup(client, standalone)
    url = '/api/image/single' if standalone else f'/api/works/{wid}/image/single'
    library.save_preset(
        runtime.paths,
        'soft',
        {
            'service': 'comfyui',
            'family': 'anima',
            'settings': {'cfg': 6.5},
            'artist': {'positive': 'live preset text', 'negative': 'live negative'},
        },
    )
    sources = [
        {
            'kind': 'style',
            'id': 'old-style',
            'name': 'Old style',
            'positive': 'gentle # keep literally',
            'negative': '',
        },
        {'kind': 'direct', 'id': '', 'name': '', 'positive': 'forest', 'negative': 'noise'},
        {
            'kind': 'common',
            'id': 'old-common',
            'name': 'Old common',
            'positive': 'warm daylight # saved note',
            'negative': '',
        },
    ]
    response = client.post(
        url,
        json={
            'service': 'comfyui',
            'positive': 'forest # note',
            'negative': 'noise',
            'preset_id': 'soft',
            'settings': {'seed': 27, 'cfg': 4},
            'prompt_sources': sources,
        },
    )
    assert response.status_code == 200, response.text
    job = runtime.queue.get(response.json()['job_id'])
    snapshot = job['snapshot']
    expected = [sources[2], sources[1], sources[0]]
    assert snapshot['prompt_sources'] == expected
    assert snapshot['positive'] == 'warm daylight # saved note, forest, gentle # keep literally'
    assert snapshot['negative'] == 'noise'
    assert snapshot['settings']['cfg'] == 4
    assert snapshot['request']['prompt_sources'] == expected
    assert snapshot['request']['positive'] == 'forest'
    assert 'generation_preset' not in snapshot

    library.save_preset(
        runtime.paths,
        'soft',
        {
            'service': 'comfyui',
            'family': 'anima',
            'settings': {'cfg': 9},
            'artist': {'positive': 'changed preset', 'negative': 'changed negative'},
        },
    )
    (runtime.paths.data / 'image' / 'presets' / f'{resolve(runtime.paths, "presets", "soft")}.json').unlink()
    adapter = runtime.services['comfyui']
    monkeypatch.setattr(adapter, 'busy', lambda: False)
    monkeypatch.setattr(adapter, 'submit', lambda job: {'id': 'frozen-id', 'record': {}})
    monkeypatch.setattr(adapter, 'poll', lambda job, request: {'image': _png()})
    job['status'] = 'running'
    runtime.run_job(job)
    assert job['status'] == 'done'
    metadata = runtime.gallery.metadata(job['image_url'].removeprefix('/api/image/files/'))
    assert metadata['schema_version'] == (4 if standalone else 3)
    assert metadata['prompt_sources'] == expected

    # Restoring the saved run cannot depend on a deleted or modified preset.
    again = client.get(f'{url}/runs').json()['runs'][0]
    assert again['actual']['prompt_sources'] == expected
    assert again['actual']['positive'] == snapshot['positive']


@pytest.mark.parametrize(
    'sources',
    [
        'not a list',
        [
            {'kind': 'direct', 'id': '', 'name': '', 'positive': 'x', 'negative': ''},
            {'kind': 'direct', 'id': '', 'name': '', 'positive': 'x', 'negative': ''},
        ],
        [{'kind': 'unknown', 'id': '', 'name': '', 'positive': 'x', 'negative': ''}],
        [{'kind': 'style', 'id': '', 'name': '', 'positive': 'x' * 30001, 'negative': ''}],
        [{'kind': 'direct', 'id': '', 'name': '', 'positive': 'different', 'negative': ''}],
    ],
)
def test_single_rejects_malformed_or_mismatched_frozen_sources(unlocked, sources):
    client = unlocked
    wid, runtime = _setup(client)
    response = client.post(
        f'/api/works/{wid}/image/single',
        json={
            'service': 'comfyui',
            'positive': 'x',
            'negative': '',
            'prompt_sources': sources,
        },
    )
    assert response.status_code == 400
    assert runtime.queue.queued_count() == 0


@pytest.mark.parametrize('standalone', [False, True])
def test_single_preset_common_and_actual_snapshot_survive_preset_changes(unlocked, standalone):
    client = unlocked
    wid, runtime = _setup(client, standalone)
    work = runtime.works.get(wid) if wid else None
    url = '/api/image/single' if standalone else f'/api/works/{wid}/image/single'
    library.save_item(
        runtime.paths,
        work,
        'common',
        'global' if standalone else 'work',
        'sunlit',
        {'name': 'Sunlit', 'prompt': ['warm daylight # note'], 'target': 'positive'},
    )
    library.save_item(
        runtime.paths,
        work,
        'common',
        'global' if standalone else 'work',
        'avoid',
        {'name': 'Avoid', 'prompt': ['blurry'], 'target': 'negative'},
    )
    library.save_preset(
        runtime.paths,
        'soft',
        {
            'service': 'comfyui',
            'family': 'anima',
            'settings': {'cfg': 6.5},
            'common': ['sunlit', 'avoid'],
            'artist': {'positive': 'gentle color', 'negative': 'darkness'},
        },
    )
    first = client.post(
        url,
        json={
            'service': 'comfyui',
            'positive': 'forest',
            'negative': 'noise',
            'preset_id': 'soft',
            'settings': {'seed': 27},
        },
    )
    assert first.status_code == 200, first.text
    first_job = runtime.queue.get(first.json()['job_id'])
    snapshot = first_job['snapshot']
    assert snapshot['positive'] == 'warm daylight, forest, gentle color'
    assert snapshot['negative'] == 'blurry, noise, darkness'
    run = client.get(f'{url}/runs').json()['runs'][0]
    assert run['actual']['positive'] == snapshot['positive']
    assert run['actual']['generation_preset'] == snapshot['generation_preset']
    assert run['actual']['settings']['cfg'] == 6.5
    assert 'model_loader' not in run['actual']['settings']
    (runtime.paths.data / 'image' / 'presets' / f'{resolve(runtime.paths, "presets", "soft")}.json').unlink()
    second = client.post(
        url,
        json={
            'service': 'comfyui',
            'positive': run['actual']['positive'],
            'negative': run['actual']['negative'],
            'settings': run['actual']['settings'],
        },
    )
    assert second.status_code == 200, second.text
    repeated = runtime.queue.get(second.json()['job_id'])['snapshot']
    assert repeated['positive'] == snapshot['positive'] and repeated['negative'] == snapshot['negative']
    assert repeated['settings'] == snapshot['settings']


@pytest.mark.parametrize('service', ['comfyui', 'novelai', 'pixai'])
def test_gallery_regeneration_keeps_single_kind_and_history(unlocked, monkeypatch, service):
    client = unlocked
    wid, runtime = _setup(client)
    adapter = runtime.services[service]
    monkeypatch.setattr(adapter, 'busy', lambda: False)
    monkeypatch.setattr(adapter, 'submit', lambda job: {'id': 'fake-id', 'record': {}})
    monkeypatch.setattr(adapter, 'poll', lambda job, request: {'image': _png()})
    client.put('/api/image/review/settings', json={'enabled': True})

    first = client.post(
        f'/api/works/{wid}/image/single',
        json={
            'service': service,
            'positive': 'a lantern at dusk',
            'settings': {'seed': 17},
        },
    ).json()['job_id']
    paths = []
    for index in range(3):
        job = runtime.queue.get(first) if index == 0 else runtime.jobs[-1]
        assert job['kind'] == 'single' and job['service'] == service
        assert job.get('review_requested') is False
        job['status'] = 'running'
        runtime.run_job(job)
        assert job['status'] == 'done', job.get('error')
        path = runtime.gallery.metadata(job['image_url'].removeprefix('/api/image/files/'))
        assert path['kind'] == 'single' and path['service'] == service
        assert path['work_id'] == wid and path['request']['positive'] == 'a lantern at dusk'
        paths.append(job['image_url'].removeprefix('/api/image/files/'))
        if index < 2:
            response = client.post('/api/image/gallery/regenerate', json={'items': [paths[-1]]})
            assert response.status_code == 200, response.text
            assert response.json()['reviewing'] is False
            fresh = runtime.jobs[-1]
            assert fresh['seed'] != job['seed']
            assert fresh['snapshot']['settings']['seed'] == fresh['seed']
            assert fresh['snapshot']['request']['settings']['seed'] == 17

    assert all(path.startswith(f'_single/{wid}/') for path in paths)
    for job in list(runtime.jobs):
        runtime.remove_finished(job['id'])
    saved = client.get(f'/api/works/{wid}/image/single/runs').json()['runs']
    assert {run['path'] for run in saved} == set(paths)
    assert not runtime.rounds.rounds


def test_missing_character_identity_cannot_create_none_folder(unlocked):
    _, runtime = _setup(unlocked)
    with pytest.raises(ValueError):
        runtime.save_result(
            {
                'id': 'invalid',
                'work_id': 'W001',
                'character_id': None,
                'outfit_id': 'O001',
                'expression_id': 'E001',
            },
            _png(),
            {},
            'fake-id',
        )
    assert not (runtime.paths.output / 'W001' / 'None').exists()


def test_single_composition_source_survives_saved_history(unlocked, monkeypatch):
    client = unlocked
    wid, runtime = _setup(client)
    adapter = runtime.services['comfyui']
    monkeypatch.setattr(adapter, 'busy', lambda: False)
    monkeypatch.setattr(adapter, 'submit', lambda job: {'id': 'remote-id', 'record': {}})
    monkeypatch.setattr(adapter, 'poll', lambda job, request: {'image': _png()})
    source = {
        'kind': 'composition',
        'id': 'shot:face:side:high',
        'name': 'Face · Side · High angle',
        'positive': 'portrait, from side, from above',
        'negative': '',
    }
    response = client.post(
        f'/api/works/{wid}/image/single',
        json={
            'positive': 'by a window',
            'negative': 'blurry',
            'prompt_sources': [source],
            'settings': {'seed': 17},
        },
    )
    assert response.status_code == 200, response.text
    job = runtime.queue.get(response.json()['job_id'])
    job['status'] = 'running'
    runtime.run_job(job)
    assert job['status'] == 'done'
    runtime.remove_finished(job['id'])
    run = client.get(f'/api/works/{wid}/image/single/runs').json()['runs'][0]
    assert run['actual']['prompt_sources'] == run['request']['prompt_sources']
    assert run['actual']['prompt_sources'][1] == source
    assert run['actual']['positive'].split(', ') == ['by a window', 'portrait', 'from side', 'from above']
    assert run['actual']['negative'] == 'blurry'


def test_single_enqueue_multiple_count_work_and_standalone_limits_and_seeds(unlocked, monkeypatch):
    client = unlocked
    wid, runtime = _setup(client)

    # Out-of-range and non-integer counts are rejected without queueing.
    for bad in (0, -1, 51, True, '3', 1.5):
        resp = client.post(f'/api/works/{wid}/image/single', json={'positive': 'lake', 'count': bad})
        assert resp.status_code == 400, bad
        assert resp.json()['error']['key'] == 'server.queue.the_count_must_be_a_whole'
    assert runtime.jobs == []

    # Work-scoped request with count=3 and random seed queues 3 distinct seeds.
    res = client.post(
        f'/api/works/{wid}/image/single',
        json={'positive': 'sunlit room', 'settings': {'seed': -1}, 'count': 3},
    )
    assert res.status_code == 200, res.text
    payload = res.json()
    assert payload['count'] == 3
    assert len(payload['job_ids']) == 3
    assert payload['job_id'] == payload['job_ids'][0]
    jobs = [runtime.queue.get(jid) for jid in payload['job_ids']]
    assert len({j['seed'] for j in jobs}) == 3
    assert all(j['work_id'] == wid for j in jobs)

    # Standalone request with count=2 and fixed seed preserves the fixed seed on each job.
    standalone = client.post(
        '/api/image/single',
        json={'positive': 'night forest', 'settings': {'seed': 1234}, 'count': 2},
    )
    assert standalone.status_code == 200, standalone.text
    sdata = standalone.json()
    assert sdata['count'] == 2 and len(sdata['job_ids']) == 2
    sjobs = [runtime.queue.get(jid) for jid in sdata['job_ids']]
    assert [j['seed'] for j in sjobs] == [1234, 1234]
    assert all(j['work_id'] is None for j in sjobs)

    # Queue room limit refuses the whole request before creating jobs.
    def deny_room(n):
        raise ValueError(f'no room for {n}')

    monkeypatch.setattr(runtime.queue, 'check_room', deny_room)
    before = len(runtime.jobs)
    assert client.post('/api/image/single', json={'positive': 'overflow', 'count': 4}).status_code == 400
    assert len(runtime.jobs) == before


def test_single_enqueue_internet_service_limit_and_repeat_with_count(unlocked, monkeypatch):
    client = unlocked
    wid, runtime = _setup(client)
    monkeypatch.setattr(runtime.service_config, 'limit', lambda: 2)
    monkeypatch.setattr(
        runtime.services['novelai'], 'validate_settings', lambda s: {**s, 'seed': s.get('seed', -1)}
    )

    over = client.post(
        f'/api/works/{wid}/image/single',
        json={'positive': 'harbor', 'service': 'novelai', 'count': 3},
    )
    assert over.status_code == 400
    assert over.json()['error']['key'] == 'server.image.services.over_limit'

    ok = client.post(
        f'/api/works/{wid}/image/single',
        json={'positive': 'harbor', 'service': 'novelai', 'count': 2},
    )
    assert ok.status_code == 200 and ok.json()['count'] == 2

    dup = client.post(
        f'/api/works/{wid}/image/single',
        json={'positive': 'harbor', 'service': 'novelai', 'count': 2},
    )
    assert dup.status_code == 409
    assert dup.json()['error']['key'] == 'server.image.services.repeat'

    again = client.post(
        f'/api/works/{wid}/image/single',
        json={'positive': 'harbor', 'service': 'novelai', 'count': 2, 'repeat_ok': True},
    )
    assert again.status_code == 200 and again.json()['count'] == 2


def test_single_batch_inherits_fixed_preset_seed_unless_overridden(unlocked, monkeypatch):
    client = unlocked
    _, runtime = _setup(client, standalone=True)
    library.save_preset(
        runtime.paths, 'fixed-seed', {'name': 'Fixed seed', 'service': 'novelai', 'settings': {'seed': 123}}
    )
    request = {'positive': 'harbor', 'service': 'novelai', 'preset_id': 'fixed-seed', 'count': 3}
    seeds = iter(range(1000, 1010))
    monkeypatch.setattr('atelierx.image.generation.secrets.randbits', lambda bits: next(seeds))

    def batch_seeds(body):
        res = client.post('/api/image/single', json=body)
        assert res.status_code == 200, res.text
        jobs = [runtime.queue.get(ident) for ident in res.json()['job_ids']]
        assert all(job['snapshot']['settings']['seed'] == job['seed'] for job in jobs)
        return [job['seed'] for job in jobs]

    assert batch_seeds(request) == [123, 123, 123]
    assert batch_seeds({**request, 'settings': {'seed': -1}, 'repeat_ok': True}) == [1000, 1001, 1002]


def test_single_batch_retry_after_queue_save_failure_is_not_a_duplicate(unlocked, monkeypatch):
    client = unlocked
    _, runtime = _setup(client, standalone=True)
    request = {'positive': 'harbor', 'service': 'novelai', 'count': 2}

    def fail_save():
        raise PermissionError('test queue write failed')

    with monkeypatch.context() as context:
        context.setattr(runtime.queue, 'persist', fail_save)
        with pytest.raises(PermissionError):
            runtime.enqueue_single(None, request)
    assert runtime.queue.queued_count() == 0
    saved = client.post('/api/image/single', json=request)
    assert saved.status_code == 200, saved.text
    assert len(saved.json()['job_ids']) == runtime.queue.queued_count() == 2
    assert client.post('/api/image/single', json=request).status_code == 409
    assert runtime.queue.queued_count() == 2
