"""Trash restore never replaces an existing file, and trash ids or entries never reach folders outside the trash."""

import json

import pytest

from atelierx.core.i18n import AppError
from atelierx.core.works import Work


@pytest.fixture
def work(unlocked, tmp_path):
    wid = unlocked.post('/api/samples/single/install').json()['id']
    folder = next(p for p in (tmp_path / 'data' / 'works').iterdir() if p.is_dir())
    return wid, folder


def trashed(client, wid):
    return client.get(f'/api/works/{wid}/trash').json()[0]['id']


def test_restore_picks_a_free_name_instead_of_overwriting(unlocked, work):
    wid, folder = work
    deleted = (folder / '메인.md').read_text(encoding='utf-8')
    unlocked.delete(f'/api/works/{wid}/file', params={'path': '메인.md'})
    (folder / '메인.md').write_text('지금의 메인\n', encoding='utf-8')
    (folder / '메인 (되살림).md').write_text('먼저 되살린 것\n', encoding='utf-8')

    assert unlocked.post(f'/api/works/{wid}/trash/{trashed(unlocked, wid)}/restore').status_code == 200
    assert (folder / '메인.md').read_text(encoding='utf-8') == '지금의 메인\n'
    assert (folder / '메인 (되살림).md').read_text(encoding='utf-8') == '먼저 되살린 것\n'
    assert (folder / '메인 (되살림 2).md').read_text(encoding='utf-8') == deleted


def test_trash_ids_cannot_name_folders_outside_the_trash(unlocked, work, tmp_path):
    wid, folder = work
    (folder / 'keep').mkdir()
    (folder / 'keep' / 'note.md').write_text('남아야 함\n', encoding='utf-8')
    for bid in ('..%5C..%5Ckeep', '%2E%2E%5C%2E%2E%5Ckeep', 'C%3Akeep', '...'):
        assert unlocked.delete(f'/api/works/{wid}/trash/{bid}').status_code in (400, 404), bid
        assert unlocked.post(f'/api/works/{wid}/trash/{bid}/restore').status_code in (400, 404), bid
    for bid in ('..%5Cworks', '%2E%2E%5Cworks'):
        assert unlocked.delete(f'/api/trash/{bid}').status_code in (400, 404), bid
    assert (folder / 'keep' / 'note.md').is_file()
    assert (tmp_path / 'data' / 'works').is_dir() and folder.is_dir()

    # Without the request check, the store refuses the same names itself.
    for bid in ('..\\..\\keep', '../keep', 'C:keep', '..'):
        with pytest.raises(AppError):
            Work(folder).purge_trash(bid)
    assert (folder / 'keep' / 'note.md').is_file()


def test_a_damaged_entry_restores_nothing(unlocked, work, tmp_path):
    wid, folder = work
    unlocked.delete(f'/api/works/{wid}/file', params={'path': '메인.md'})
    bid = trashed(unlocked, wid)
    entry_path = folder / '.atelierx' / 'trash' / bid / 'entry.json'
    entry = json.loads(entry_path.read_text(encoding='utf-8'))
    for bad in ('../outside.md', '.atelierx/history/x.md', '메인.md\\..\\..\\x.md'):
        entry_path.write_text(json.dumps({**entry, 'paths': ['메인.md', bad]}), encoding='utf-8')
        assert unlocked.post(f'/api/works/{wid}/trash/{bid}/restore').status_code == 400, bad
        assert not (folder / '메인.md').exists()
    assert not (tmp_path / 'data' / 'works' / 'outside.md').exists()


def test_plain_files_and_directories_with_item_suffix_round_trip(unlocked, work):
    wid, folder = work
    (folder / 'plain.bin').write_bytes(bytes([0, 255]))
    inner = folder / 'outer' / 'chapter.md'
    inner.mkdir(parents=True)
    (inner / 'entry.md').write_text('entry', encoding='utf-8')
    for rel, kind in [('plain.bin', 'item'), ('outer', 'folder')]:
        deleted = unlocked.delete(f'/api/works/{wid}/file', params={'path': rel})
        assert deleted.status_code == 200, deleted.text
        bundle = deleted.json()['bundle']
        restored = unlocked.post(f'/api/works/{wid}/trash/{bundle}/restore')
        assert restored.status_code == 200 and restored.json()['kind'] == kind
    assert (folder / 'plain.bin').read_bytes() == bytes([0, 255])
    assert (inner / 'entry.md').read_text(encoding='utf-8') == 'entry'


def test_trash_entries_do_not_collide_when_the_clock_stands_still(unlocked, monkeypatch):
    monkeypatch.setattr('atelierx.core.works.stamp', lambda: '20261210T100000')
    store = unlocked.app.state.app.works
    original = store.create('First', 'W090')
    for name in ('a.md', 'b.md', 'c.md'):
        (original.folder / name).write_bytes(name.encode())
    first = original.delete('a.md')['bundle']
    second = original.delete('b.md')['bundle']
    original.purge_trash(first)
    third = original.delete('c.md')['bundle']
    assert second != third
    original.restore_trash(second)
    original.restore_trash(third)

    first_work = store.delete(original.id)['bundle']
    store.create('Second', 'W090')
    second_work = store.delete('W090')['bundle']
    assert first_work != second_work
    store.restore(second_work)
    store.restore(first_work)
    assert (original.folder / 'b.md').read_bytes() == b'b.md'


def test_restore_accepts_existing_work_and_item_trash_names(unlocked, work):
    wid, folder = work
    item = Work(folder)
    name = 'legacy.md'
    (folder / name).write_bytes(b'legacy')
    recent = item.delete(name)['bundle']
    old_item = '20260701T121314-001'
    (item.app / 'trash' / recent).rename(item.app / 'trash' / old_item)
    item.restore_trash(old_item)
    store = unlocked.app.state.app.works
    recent = store.delete(wid)['bundle']
    old_work = f'20260701T121314-{wid}'
    (store.paths.data_trash / recent).rename(store.paths.data_trash / old_work)
    store.restore(old_work)
    assert (folder / name).read_bytes() == b'legacy'
