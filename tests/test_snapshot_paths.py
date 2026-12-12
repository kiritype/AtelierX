"""Snapshot paths, ids and digests never reach files outside the work folder or the snapshot store."""

import json
from pathlib import Path

import pytest

from atelierx.core.snapshots import Snapshots
from atelierx.core.works import Work


def install(client, tmp_path):
    wid = client.post('/api/samples/single/install').json()['id']
    folder = next(p for p in (tmp_path / 'data' / 'works').iterdir() if p.is_dir())
    sid = client.get(f'/api/works/{wid}/snapshots').json()[0]['id']
    return wid, folder, sid


def test_compare_parent_uses_recorded_text_and_distinguishes_absent_files(unlocked, tmp_path):
    wid, folder, first = install(unlocked, tmp_path)
    base = f'/api/works/{wid}/snapshots'

    def read(sid, path, against='parent'):
        params = {'path': path, 'against': against}
        return unlocked.get(f'{base}/{sid}/file', params=params).raise_for_status().json()

    assert read(first, '메인.md')['parent'] is None
    (folder / 'one.md').write_bytes(b'parent')
    (folder / 'removed.md').write_bytes(b'removed')
    unlocked.post(base, json={}).raise_for_status()
    (folder / 'one.md').write_bytes(b'selected')
    (folder / 'removed.md').unlink()
    (folder / 'added.md').write_bytes(b'added')
    selected = unlocked.post(base, json={}).raise_for_status().json()['id']
    (folder / 'one.md').write_bytes(b'current')
    assert read(selected, 'one.md') == {'snapshot': 'selected', 'parent': 'parent'}
    assert read(selected, 'one.md', 'current') == {'snapshot': 'selected', 'current': 'current'}
    assert read(selected, 'removed.md') == {'snapshot': None, 'parent': 'removed'}
    assert read(selected, 'added.md') == {'snapshot': 'added', 'parent': None}


def test_compare_reads_only_files_in_the_work(unlocked, tmp_path):
    wid, folder, sid = install(unlocked, tmp_path)
    secret = tmp_path / 'outside.md'
    secret.write_text('not part of the work', encoding='utf-8')
    url = f'/api/works/{wid}/snapshots/{sid}/file'

    ok = unlocked.get(url, params={'path': '메인.md'})
    assert ok.status_code == 200 and ok.json()['current'] == (folder / '메인.md').read_text(encoding='utf-8')
    for bad in (
        str(secret),
        '../../outside.md',
        '..\\..\\outside.md',
        'C:outside.md',
        '/outside.md',
        '.atelierx/history/x',
    ):
        response = unlocked.get(url, params={'path': bad})
        assert response.status_code == 400, bad
        assert 'not part of the work' not in response.text


def test_snapshot_ids_cannot_name_other_files(unlocked, tmp_path):
    wid, folder, _ = install(unlocked, tmp_path)
    (folder / '.atelierx' / 'history' / 'outside.json').write_text(
        json.dumps({'files': {}}), encoding='utf-8'
    )
    for sid in ('..%5Coutside', '%2E%2E%5Coutside'):
        assert unlocked.get(f'/api/works/{wid}/snapshots/{sid}/diff').status_code in (400, 404)


def test_restore_refuses_a_damaged_snapshot_before_writing(unlocked, tmp_path):
    wid, folder, sid = install(unlocked, tmp_path)
    snaps = Snapshots(Work(folder))
    path = snaps.root / 'snapshots' / f'{sid}.json'
    doc = json.loads(path.read_text(encoding='utf-8'))
    digest = doc['files']['메인.md']
    before = len(snaps.list())

    for files in ({**doc['files'], '../../escaped.md': digest}, {**doc['files'], '메인.md': '../../x'}):
        path.write_text(json.dumps({**doc, 'files': files}), encoding='utf-8')
        assert unlocked.post(f'/api/works/{wid}/snapshots/{sid}/restore', json={}).status_code == 400
    assert not (tmp_path / 'data' / 'escaped.md').exists() and not (tmp_path / 'escaped.md').exists()
    assert len(snaps.list()) == before  # no "before restore" snapshot either

    path.write_text(json.dumps(doc), encoding='utf-8')
    response = unlocked.post(f'/api/works/{wid}/snapshots/{sid}/restore', json={'paths': ['../메인.md']})
    assert response.status_code == 400


def test_restore_still_brings_a_file_back(unlocked, tmp_path):
    wid, folder, sid = install(unlocked, tmp_path)
    original = (folder / '메인.md').read_text(encoding='utf-8')
    item = unlocked.get(f'/api/works/{wid}/file', params={'path': '메인.md'}).json()
    unlocked.put(
        f'/api/works/{wid}/file', params={'path': '메인.md'}, json={'body': '바뀜', 'base_hash': item['hash']}
    )
    restored = unlocked.post(f'/api/works/{wid}/snapshots/{sid}/restore', json={'paths': ['메인.md']}).json()
    assert restored == ['메인.md'] and (folder / '메인.md').read_text(encoding='utf-8') == original


def test_restoring_one_file_the_snapshot_lacked_moves_it_to_the_trash(unlocked, tmp_path):
    wid, folder, sid = install(unlocked, tmp_path)
    unlocked.post(f'/api/works/{wid}/file', json={'path': '나중.md', 'kind': 'note'})
    assert (folder / '나중.md').is_file()
    changed = unlocked.post(f'/api/works/{wid}/snapshots/{sid}/restore', json={'paths': ['나중.md']}).json()
    assert changed == ['나중.md'] and not (folder / '나중.md').exists()
    assert any('나중.md' in str(b) for b in unlocked.get(f'/api/works/{wid}/trash').json())


def test_restoring_an_unchanged_file_reports_nothing(unlocked, tmp_path):
    wid, folder, sid = install(unlocked, tmp_path)
    before = (folder / '메인.md').read_bytes()
    assert (
        unlocked.post(f'/api/works/{wid}/snapshots/{sid}/restore', json={'paths': ['메인.md']}).json() == []
    )
    assert (folder / '메인.md').read_bytes() == before


@pytest.mark.parametrize('failure', ['missing', 'unreadable', 'bad_content'])
def test_restore_preflights_changed_objects_before_first_write(unlocked, tmp_path, monkeypatch, failure):
    wid, folder, _ = install(unlocked, tmp_path)
    a, b = folder / 'a.md', folder / 'b.md'
    a.write_bytes(b'original A')
    b.write_bytes(b'original B')
    snaps = Snapshots(Work(folder))
    sid = snaps.create()['id']
    obj = snaps._object(snaps.get(sid)['files']['b.md'])
    a.write_bytes(b'edited A')
    b.write_bytes(b'edited B')
    if failure == 'missing':
        obj.unlink()
    elif failure == 'unreadable':
        read = Path.read_bytes

        def fail_read(path):
            if path == obj:
                raise PermissionError('file in use')
            return read(path)

        monkeypatch.setattr(Path, 'read_bytes', fail_read)
    else:
        obj.write_bytes(b'corrupted')

    url = f'/api/works/{wid}/snapshots/{sid}/restore'
    response = unlocked.post(url, json={})
    assert response.status_code == 400
    assert response.json()['error']['key'] == 'server.snapshots.damaged'
    assert (a.read_bytes(), b.read_bytes()) == (b'edited A', b'edited B')
    assert unlocked.post(url, json={'paths': ['a.md']}).json() == ['a.md']
    assert (a.read_bytes(), b.read_bytes()) == (b'original A', b'edited B')


@pytest.mark.parametrize('external_change', ['work_file', 'snapshot_object'])
def test_restore_uses_prepared_data_and_checks_for_edits_before_writing(
    unlocked, tmp_path, monkeypatch, external_change
):
    wid, folder, _ = install(unlocked, tmp_path)
    snaps = Snapshots(Work(folder))
    name = 'draft.md'
    manuscript = folder / name
    manuscript.write_bytes(b'original')
    snapshot = snaps.create()
    obj = snaps._object(snapshot['files'][name])
    manuscript.write_bytes(b'edited')
    create = Snapshots.create

    def change_after_staging(self, reason='manual', *args, **kwargs):
        if reason == 'before_restore':
            if external_change == 'work_file':
                manuscript.write_bytes(b'newer edit')
            else:
                obj.write_bytes(b'no longer the source')
        return create(self, reason, *args, **kwargs)

    monkeypatch.setattr(Snapshots, 'create', change_after_staging)
    response = unlocked.post(f'/api/works/{wid}/snapshots/{snapshot["id"]}/restore', json={'paths': [name]})
    if external_change == 'work_file':
        assert response.status_code == 409 and response.json()['error']['key'] == 'server.snapshots.changed'
        assert manuscript.read_bytes() == b'newer edit'
    else:
        assert response.status_code == 200 and response.json() == [name]
        assert manuscript.read_bytes() == b'original'
