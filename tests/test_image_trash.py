import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from PIL import Image

from atelierx.image.gallery import Gallery
from atelierx.image.trash import OutputTrash


@pytest.fixture
def example(paths):
    relative = 'W001/C001/images/o01/001/001.png'
    image = paths.output / relative
    image.parent.mkdir(parents=True)
    Image.new('RGB', (8, 8)).save(image)
    record = image.with_suffix('.json')
    record.write_text('{"example": true}', encoding='utf-8')
    trash = OutputTrash(paths, Gallery(paths), SimpleNamespace(public=lambda: {'items': []}))
    return trash, relative, image, record


def test_unchanged_on_index_save_error(example, monkeypatch):
    trash, relative, image, record = example

    def fail(_entries):
        raise PermissionError('index unavailable')

    monkeypatch.setattr(trash, '_save', fail)
    with pytest.raises(PermissionError):
        trash.delete([relative])

    assert image.is_file() and record.is_file()
    assert trash.list()['entries'] == []


@pytest.mark.parametrize('rollback_fails', [False, True])
def test_move_error_keeps_image_recoverable(example, monkeypatch, rollback_fails):
    trash, relative, image, record = example
    rename = Path.rename

    def fail_second_move(source, destination):
        if source == record or (rollback_fails and destination == image):
            raise PermissionError('file held open')
        return rename(source, destination)

    with monkeypatch.context() as context:
        context.setattr(Path, 'rename', fail_second_move)
        with pytest.raises(PermissionError):
            trash.delete([relative])

    entries = trash.list()['entries']
    if rollback_fails:
        assert len(entries) == 1 and entries[0]['path'] == relative
        assert (trash.root / entries[0]['trash_path']).is_file()
        result = trash.restore([entries[0]['id']])
        assert (trash.root / result['restored'][0]).is_file()
    else:
        assert image.is_file() and entries == []
    assert json.loads(record.read_text(encoding='utf-8')) == {'example': True}


def test_normal_delete_and_restore_moves_image_and_record_together(example):
    trash, relative, image, record = example
    assert trash.delete([relative]) == {'deleted': 1}
    assert not image.exists() and not record.exists()
    (entry,) = trash.list()['entries']
    assert trash.restore([entry['id']]) == {'restored': [relative]}
    assert image.is_file() and record.is_file()
