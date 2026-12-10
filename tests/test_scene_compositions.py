"""Compositions with a background, and one that hides the outfit (#162)."""

from image_ids import image_id


def _put(c, wid, kind, ident, item):
    response = c.put(f'/api/image/library/{kind}/{ident}', json={'scope': 'work', 'work': wid, 'item': item})
    assert response.status_code == 200, response.text
    return response.json()


def test_a_composition_without_outfit_leaves_the_outfit_out_for_its_expression(unlocked):
    c = unlocked
    wid = c.post('/api/samples/single/install').json()['id']
    _put(
        c,
        wid,
        'compositions',
        'bath',
        {
            'name': '욕실',
            'prompt': ['bathroom', 'shower', 'steam'],
            'hide_outfit': True,
            'suggest_slots': ['top'],
        },
    )
    _put(
        c,
        wid,
        'expressions',
        'shower',
        {
            'name': '샤워',
            'rating': 'general',
            'prompt': ['completely nude', 'showering'],
            'composition': 'bath',
        },
    )
    targets = [
        {'character_id': 'C001', 'outfit_id': 'o01', 'expression_id': expression}
        for expression in ('smile', 'shower')
    ]
    smile, shower = c.post(
        f'/api/works/{wid}/image/compose', json={'targets': targets, 'settings': {'family': 'anima'}}
    ).json()

    # The ordinary expression keeps its outfit and the default composition's white background.
    assert smile['outfit_hidden'] is False and smile['parts']['outfit']
    assert 'white background' in smile['positive']
    # The shower expression: no outfit tags, its own background, and the reason in the result.
    assert shower['outfit_hidden'] is True and shower['composition_name'] == '욕실'
    assert shower['parts']['outfit'] == '' and shower['outfit_slots'] == []
    assert 'bathroom' in shower['positive'] and 'completely nude' in shower['positive']
    assert 'white background' not in shower['positive']
    assert not set(smile['parts']['outfit'].split(', ')) & set(shower['positive'].split(', '))

    saved = c.get('/api/image/library/compositions', params={'work': wid}).json()
    assert saved[image_id(c, 'compositions', 'bath', wid)]['hide_outfit'] is True


def test_visual_shot_replaces_expression_composition_and_keeps_other_prompt_parts(unlocked):
    c = unlocked
    wid = c.post('/api/samples/single/install').json()['id']
    target = {'character_id': 'C001', 'outfit_id': 'o01', 'expression_id': 'smile'}
    url = f'/api/works/{wid}/image/compose'
    request = {
        'targets': [target],
        'artist': {'positive': 'soft color'},
        'overrides': {'appearance': 'blue eyes'},
    }
    baseline = c.post(url, json=request).json()[0]
    assert baseline['composition_id'] and baseline['outfit_slots']

    catalog = c.get('/api/image/library/rules').json()['shot_choices']
    expected_framing = {
        'face': 'close-up portrait, face focus, head and shoulders only',
        'upper': 'upper body, chest-up portrait, medium close-up',
        'cowboy': 'cowboy shot',
        'full': 'full body',
    }
    assert {key: value['prompt'] for key, value in catalog['framing'].items()} == expected_framing
    assert catalog['direction']['side'] == 'profile, from side, facing sideways'
    assert catalog['direction']['back'] == 'back view, facing away, back of head'
    for framing, expected in [
        ('face', expected_framing['face']),
        ('upper', expected_framing['upper']),
        ('cowboy', 'cowboy shot'),
        ('full', 'full body'),
    ]:
        shot = {'framing': framing, 'direction': 'back', 'height': 'high'}
        response = c.post(url, json={**request, 'shot': shot})
        assert response.status_code == 200, response.text
        result = response.json()[0]
        assert result['shot'] == shot and result['composition_id'] is None
        assert result['parts']['composition'] == (
            f'{expected}, {catalog["direction"]["back"]}, {catalog["height"]["high"]}'
        )
        assert catalog['framing'][framing]['prompt'] == expected
        assert result['parts']['composition'] in result['positive']
        assert 'white background' not in result['positive']
        assert 'from behind' not in result['negative']
        for part in ('common', 'artist', 'appearance', 'expression'):
            assert result['parts'][part] == baseline['parts'][part]
        if framing == 'face':
            assert not result['outfit_slots'] and not result['parts']['outfit']
        if framing == 'upper':
            assert 'top' in result['outfit_slots'] and 'bottom' not in result['outfit_slots']
        if framing in ('cowboy', 'full'):
            assert 'bottom' in result['outfit_slots']

    side = c.post(url, json={**request, 'shot': {**shot, 'direction': 'side'}}).json()[0]
    assert side['parts']['composition'] == (
        f'{catalog["framing"]["full"]["prompt"]}, {catalog["direction"]["side"]}, {catalog["height"]["high"]}'
    )

    invalid = c.post(url, json={**request, 'shot': {**shot, 'direction': ['back']}})
    assert invalid.status_code == 400
    assert invalid.json()['error']['key'] == 'server.image.compose.invalid_shot'
    assert c.post(url, json=request).json()[0] == baseline


def test_visual_shot_preview_matches_queued_prompt(unlocked):
    from test_image import FakeComfy

    c = unlocked
    wid = c.post('/api/samples/single/install').json()['id']
    runtime = c.app.state.app.image
    runtime.set_paused(True)
    runtime.comfy = FakeComfy()
    request = {
        'targets': [{'character_id': 'C001', 'outfit_id': 'o01', 'expression_id': 'smile'}],
        'shot': {'framing': 'cowboy', 'direction': 'three_quarter', 'height': 'low'},
        'settings': {'seed': 13},
    }
    preview = c.post(f'/api/works/{wid}/image/compose', json=request).json()[0]
    result = c.post(f'/api/works/{wid}/image/jobs', json=request)
    assert result.status_code == 200, result.text
    queued = runtime.queue.select(lambda item: item.get('work_id') == wid)[0]
    job = queued['snapshot']
    assert job['parts']['composition'] == 'cowboy shot, three-quarter view, from below'
    for key in ('shot', 'outfit_slots', 'positive', 'negative'):
        assert job[key] == preview[key]

    # Run the queued snapshot through the same workflow builder and ComfyUI submit path.
    queued['status'] = 'running'
    runtime.run_job(queued)
    assert queued['status'] == 'done', queued.get('error')
    graph = runtime.comfy.prompts[0]
    encoded_texts = [
        node['inputs']['text'] for node in graph.values() if node['class_type'] == 'CLIPTextEncode'
    ]
    assert len(encoded_texts) == 2
    assert set(encoded_texts) == {preview['positive'], preview['negative']}
    assert preview['parts']['composition'] in preview['positive']
    sampler = next(node for node in graph.values() if node['class_type'] == 'KSampler')
    assert sampler['inputs']['seed'] == 13


def test_scene_combines_its_own_tags_and_can_be_used_without_a_link(unlocked):
    c = unlocked
    wid = c.post('/api/samples/single/install').json()['id']
    saved = _put(
        c,
        wid,
        'expressions',
        'cafe',
        {
            'name': 'Cafe scene',
            'prompt': ['close-up', 'cafe', 'smile'],
            'negative': ['angry', 'outdoors'],
            'hide_outfit': True,
        },
    )
    ident = image_id(c, 'expressions', 'cafe', wid)
    assert saved[ident]['prompt'] == ['close-up', 'cafe', 'smile']
    assert 'scene' not in saved[ident] and 'composition' not in saved[ident]
    result = c.post(
        f'/api/works/{wid}/image/compose',
        json={
            'targets': [{'character_id': 'C001', 'outfit_id': 'o01', 'expression_id': ident}],
        },
    ).json()[0]
    assert result['parts']['composition'] == ''
    assert result['parts']['expression'] == 'close-up, cafe, smile'
    assert {'angry', 'outdoors'} <= set(result['negative'].split(', '))
    assert result['outfit_hidden'] and not result['outfit_slots']


def test_remove_empty_scene_folder_checks_revision_and_membership(unlocked):
    c = unlocked
    wid = c.post('/api/samples/single/install').json()['id']
    url = '/api/image/scene-folders'
    created = c.put(url, json={'work': wid, 'scope': 'work', 'name': 'Temporary'}).json()
    folder = next(folder for folder in created['folders'] if folder['id'] == created['id'])
    params = {'work': wid, 'scope': 'work', 'revision': folder['revision']}
    path = f'{url}/{folder["id"]}'
    assert c.delete(path, params={**params, 'revision': 'stale'}).status_code == 409

    items = _put(c, wid, 'expressions', 'folder-test', {'name': 'Scene', 'folder': folder['id']})
    ident = image_id(c, 'expressions', 'folder-test', wid)
    assert c.get(url, params={'work': wid}).json()[0]['entry_count'] == 1
    assert c.delete(path, params=params).status_code == 400
    moved = c.put(
        f'{url}/move',
        json={'work': wid, 'scope': 'work', 'folder': '', 'revisions': {ident: items[ident]['revision']}},
    )
    assert moved.status_code == 200
    assert 'folder' not in moved.json()[ident]
    removed = c.delete(path, params=params)
    assert removed.status_code == 200
    assert removed.json() == []


def test_adopted_zip_uses_gallery_scene_folder_for_files_manifest_and_board_missing(unlocked):
    import io
    import json
    import zipfile

    from PIL import Image

    c = unlocked
    wid = c.post('/api/samples/single/install').json()['id']
    folder = c.put('/api/image/scene-folders', json={'work': wid, 'scope': 'work', 'name': 'Indoor'}).json()[
        'id'
    ]
    ids = {}
    for key in ('inside', 'outside', 'missing'):
        _put(c, wid, 'expressions', key, {'name': key, 'folder': folder if key != 'outside' else ''})
        ids[key] = image_id(c, 'expressions', key, wid)
    runtime = c.app.state.app.image
    for key in ('inside', 'outside'):
        ident = ids[key]
        path = runtime.paths.output / wid / 'C001' / 'images' / 'o01' / ident / '001.png'
        path.parent.mkdir(parents=True)
        Image.new('RGB', (4, 4)).save(path)
        meta = {'work_id': wid, 'character_id': 'C001', 'outfit_id': 'o01', 'expression_id': ident}
        path.with_suffix('.json').write_text(json.dumps(meta), encoding='utf-8')
    runtime.gallery.scan(force=True)
    scope = {'work': wid, 'character': 'C001', 'outfit': 'o01'}
    images = c.get('/api/image/gallery', params=scope).json()['results']
    assert len(images) == 2
    assert c.post(
        '/api/image/gallery/review', json={'verdict': 'pass', 'items': [i['path'] for i in images]}
    ).is_success
    for selected, expected in ((folder, ['inside']), ('unfiled', ['outside']), ('', ['inside', 'outside'])):
        filters = {**scope, 'scene_folder': selected}
        plan = c.post('/api/image/gallery/export/plan', json={'filters': filters}).json()
        names = {f'C001/o01/{ids[key]}.png' for key in expected}
        assert set(plan['files']) == names
        assert plan['count'] == len(names) and plan['collisions'] == []
        assert (f'{wid}/C001/o01/{ids["missing"]}' in plan['missing']) == (selected != 'unfiled')
        if selected == folder:
            assert plan['missing'] == [f'{wid}/C001/o01/{ids["missing"]}']
        response = c.post('/api/image/gallery/export', json={'filters': filters, 'allow_partial': True})
        assert response.is_success, response.text
        with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
            assert set(archive.namelist()) == names | {'manifest.json'}
            assert json.loads(archive.read('manifest.json'))['source_to_export'] == plan['manifest']


def test_scenes_save_without_rating_preserve_legacy_rating_and_filter_board_gallery_and_captions(unlocked):
    from atelierx.image.lora.captions import caption

    c = unlocked
    wid = c.post('/api/samples/single/install').json()['id']
    folder = c.put('/api/image/scene-folders', json={'work': wid, 'scope': 'work', 'name': 'Indoor'}).json()
    fid = folder['id']

    # New scene saves without rating; legacy scene keeps its rating.
    saved = _put(c, wid, 'expressions', 'unrated-cafe', {'name': 'Cafe', 'prompt': ['cafe'], 'folder': fid})
    unrated_id = image_id(c, 'expressions', 'unrated-cafe', wid)
    assert 'rating' not in saved[unrated_id]
    assert saved[unrated_id]['folder'] == fid

    legacy = _put(
        c,
        wid,
        'expressions',
        'legacy-rated',
        {'name': 'Legacy', 'rating': 'sensitive', 'prompt': ['smile']},
    )
    legacy_id = image_id(c, 'expressions', 'legacy-rated', wid)
    assert legacy[legacy_id]['rating'] == 'sensitive'

    # Board exposes scene folder ids and keeps legacy rating compatibility.
    board = c.get(f'/api/works/{wid}/image/board').json()
    by_id = {e['id']: e for e in board['expressions']}
    assert by_id[unrated_id]['folder'] == fid
    assert by_id[legacy_id]['folder'] == ''
    assert by_id[legacy_id]['rating'] == 'sensitive'

    # Gallery filters by scene_folder and unfiled.
    import json

    from PIL import Image

    out_root = c.app.state.app.paths.output
    for expr_id, name in ((unrated_id, '001.png'), (legacy_id, '002.png')):
        img_path = out_root / wid / 'C001' / 'images' / 'o01' / expr_id / name
        img_path.parent.mkdir(parents=True, exist_ok=True)
        Image.new('RGB', (4, 4), (200, 100, 50)).save(img_path)
        meta = {'work_id': wid, 'character_id': 'C001', 'outfit_id': 'o01', 'expression_id': expr_id}
        img_path.with_suffix('.json').write_text(json.dumps(meta), encoding='utf-8')
    c.app.state.app.image.gallery.scan(force=True)

    in_folder = c.get('/api/image/gallery', params={'library_work': wid, 'scene_folder': fid}).json()
    assert [row['expression_id'] for row in in_folder['results']] == [unrated_id]
    unfiled = c.get('/api/image/gallery', params={'library_work': wid, 'scene_folder': 'unfiled'}).json()
    assert [row['expression_id'] for row in unfiled['results']] == [legacy_id]

    # Training captions default unrated scenes to safe and preserve legacy ratings.
    assert caption({'parts': {'expression': 'cafe'}}, {}).startswith('safe,')
    assert caption({'rating': 'sensitive', 'parts': {'expression': 'smile'}}, {}).startswith('sensitive,')
