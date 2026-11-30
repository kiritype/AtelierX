import pytest

from atelierx.core import rename
from atelierx.core.i18n import AppError
from atelierx.core.relations import Relations
from atelierx.core.works import WorkStore


def test_bulk_rename_preflights_filenames_before_writing(paths):
    work = WorkStore(paths).create('Example')
    original = {'Old.md': 'Old appears here.', 'Another.md': 'So does Old.'}
    for path, body in original.items():
        item = work.create_file(path, 'note')
        work.save_item(path, None, body, item['hash'])
    work.create_file('New.md', 'note')
    relations = Relations(work)
    doc = relations.load()
    doc['people'] = [{'id': 'N01', 'name': 'Old'}]
    relations.save(doc)
    chosen = [hit['id'] for hit in rename.preview(work, 'Old', 'New')]

    with pytest.raises(AppError) as error:
        rename.apply(work, 'Old', 'New', chosen)
    assert error.value.status == 409
    assert {path: work.read_item(work.resolve(path))['body'].strip() for path in original} == original
    assert relations.load()['people'][0]['name'] == 'Old'

    work.resolve('New.md').unlink()
    assert rename.apply(work, 'Old', 'New', chosen)['moved'] == [{'path': 'New.md'}]
    assert work.read_item(work.resolve('New.md'))['body'].strip() == 'New appears here.'
    assert work.read_item(work.resolve('Another.md'))['body'].strip() == 'So does New.'
    assert relations.load()['people'][0]['name'] == 'New'
