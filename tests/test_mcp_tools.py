import json
import os

import pytest

from atelierx.core import chat, checks, mcp_tools
from atelierx.core.frontmatter import join
from atelierx.core.fsutil import atomic_write_text
from atelierx.core.i18n import AppError
from atelierx.core.presets import Presets
from atelierx.core.relations import Glossary, Relations
from atelierx.core.works import WorkStore


@pytest.fixture
def work(paths):
    return WorkStore(paths).create('MCP sample')


def add(work, path, body, *, kind='lorebook', **meta):
    file = work.resolve(path)
    atomic_write_text(file, join({'kind': kind, **meta}, body, file.suffix))


def test_find_matches_names_ids_and_lines_and_pages_the_items(work):
    add(work, 'A.md', 'a first line\nHere is the ALPHA term.\n', id='L001')
    add(work, 'Alpha.md', 'Here is another name match.\n', id='L002')
    add(work, 'Elsewhere.md', 'Plain text.', id='Alpha_ID')
    add(work, 'Main.md', 'Alpha in the main prompt.', kind='main', id='M001')

    first = mcp_tools.item_find(work, kind='lorebook', query='alpha', limit=1)
    assert first['next_offset'] == 1
    assert first['items'] == [
        {
            'path': 'A.md',
            'name': 'A',
            'id': 'L001',
            'kind': 'lorebook',
            'size_bytes': len('a first line\nHere is the ALPHA term.\n'),
            'name_matches': False,
            'id_matches': False,
            'matches': [{'line': 2, 'text': 'Here is the ALPHA term.', 'truncated': False}],
            'more_matches': False,
        },
    ]
    rest = mcp_tools.item_find(work, kind='lorebook', query='Alpha', offset=first['next_offset'])
    assert rest['next_offset'] is None
    assert [item['id'] for item in rest['items']] == ['L002', 'Alpha_ID']
    assert rest['items'][0]['name_matches']
    assert rest['items'][1]['id_matches']


def test_find_and_read_share_only_saved_active_items(work):
    add(work, 'Allowed.md', 'shared text\nsecond line\nthird line\n', id='L001', custom='PRIVATE_META')
    add(work, 'Disabled.md', 'PRIVATE_MARKER', enabled=False, id='L002')
    add(work, 'Note.md', 'PRIVATE_MARKER', kind='note')
    add(work, '.tmp-draft.md', 'PRIVATE_MARKER')
    atomic_write_text(work.folder / 'misc.txt', 'PRIVATE_MARKER')
    atomic_write_text(work.folder / 'Nested' / '.atelierx' / 'hidden.md', 'PRIVATE_MARKER')
    atomic_write_text(work.folder / 'Malformed.md', '---\nkind: [\n---\nPRIVATE_MARKER')

    assert [item['path'] for item in mcp_tools.item_find(work)['items']] == ['Allowed.md']
    assert mcp_tools.item_find(work, query='private_marker')['items'] == []
    for path in (
        'Disabled.md',
        'Note.md',
        '.tmp-draft.md',
        'misc.txt',
        'Malformed.md',
        'Nested/.atelierx/hidden.md',
        '.ATELIERX/work.json',
        'Allowed.md:secret',
        '../Allowed.md',
        '/Allowed.md',
    ):
        with pytest.raises(AppError) as error:
            mcp_tools.item_read(work, path)
        assert error.value.status == 404

    read = mcp_tools.item_read(work, 'Allowed.md', start_line=2, line_count=1)
    assert read['body'] == 'second line\n'
    assert read['total_lines'] == 3
    assert read['next_start_line'] == 3
    assert read['next_start_column'] == 1
    assert 'PRIVATE_META' not in json.dumps(read)


def test_link_outside_the_work_is_excluded_from_find_and_read(paths, work):
    another = WorkStore(paths).create('Different work')
    add(another, 'External.md', 'PRIVATE_MARKER', id='L001')
    link = work.folder / 'Other folder'
    if os.name == 'nt':
        from _winapi import CreateJunction

        CreateJunction(str(another.folder), str(link))
    else:
        link.symlink_to(another.folder, target_is_directory=True)

    assert (link / 'External.md').is_file()
    assert mcp_tools.item_find(work)['items'] == []
    with pytest.raises(AppError) as error:
        mcp_tools.item_read(work, 'Other folder/External.md')
    assert error.value.status == 404


def test_read_can_continue_on_the_same_long_line(work):
    body = '가' * mcp_tools.BODY_CHARS + '가나다\n다음 줄\n'
    add(work, 'Long.md', body, id='L001')
    first = mcp_tools.item_read(work, 'Long.md')
    assert first['next_start_line'] == 1
    assert len(first['body']) == mcp_tools.BODY_CHARS
    second = mcp_tools.item_read(
        work, 'Long.md', start_line=first['next_start_line'], start_column=first['next_start_column']
    )
    assert first['body'] + second['body'] == body
    assert second['next_start_line'] is None


def test_checks_reuse_platform_rules_without_returning_private_source(paths, work):
    work.update_doc({'overrides': {'limits': {'main': {'max': 8}}}})
    add(work, 'Main.md', 'Main body with <Missing /> and <Disabled />', kind='main', id='M001')
    add(work, 'Other.md', 'Active duplicate', id='M001')
    add(work, 'Disabled.jsx', 'export const PRIVATE_DISABLED = 1', kind='jsx', id='J001', enabled=False)
    add(work, 'Private note.md', 'PRIVATE_NOTE', kind='note')
    Glossary(work).save({'terms': [{'use': 'PRIVATE_GLOSSARY', 'avoid': ['Main body']}]})
    Relations(work).save({'relations': [{'from': 'PRIVATE_RELATION', 'to': '{{user}}'}]})
    effective = Presets(paths).effective(work.doc())

    ui = checks.run(work, effective)
    response = mcp_tools.work_check(work, effective)
    actual = {(i['path'], i['message']['key'], i['message']['text']) for i in response['issues']}
    shared = {
        (i['path'], i['message']['key'], i['message']['text'])
        for i in ui
        if i['path'] in ('Main.md', 'Other.md') and i['message']['key'] != 'check.glossary_avoid'
    }
    assert actual == shared
    assert {'check.too_big', 'check.dup_id', 'check.jsx_call_missing', 'check.jsx_call_disabled'} <= {
        key for _, key, _ in actual
    }
    assert 'PRIVATE' not in json.dumps(response)


def test_lorebook_preview_reuses_chat_decisions_and_returns_no_combined_prompt(paths, work):
    work.update_doc({'overrides': {'lorebook': {'budget': {'max': 3}, 'max_active': 1}}})
    add(work, 'Main.md', 'PRIVATE_SYSTEM', kind='main', id='M001')
    add(work, 'Always.md', 'A', always=True, id='L001')
    add(work, 'Big.md', '12345678', keywords=['match'], priority=2, id='L002')
    add(work, 'Fits.md', 'B', keywords=['match'], id='L003')
    add(work, 'Hidden.md', 'PRIVATE_DISABLED', keywords=['match'], enabled=False, id='L004')
    effective = Presets(paths).effective(work.doc())
    history = [{'role': 'assistant', 'text': 'MATCH'}]

    ui = chat.assemble(work, effective, history, 'next')
    result = mcp_tools.lorebook_preview(work, effective, 'next', history=history)
    assert (
        [(i['id'], i['keyword']) for i in result['picked']]
        == [(i['id'], i['keyword']) for i in ui['picked']]
        == [('L001', None)]
    )
    assert (
        [(i['id'], i['keyword'], i['why']) for i in result['skipped']]
        == [(i['id'], i['keyword'], i['why']) for i in ui['skipped']]
        == [('L002', 'match', 'budget'), ('L003', 'match', 'max_active')]
    )
    assert 'PRIVATE' not in json.dumps(result)
    first = mcp_tools.lorebook_preview(work, effective, 'next', history=history, limit=1)
    assert first['next_offset'] == 1
    assert first['skipped'] == []
    next_page = mcp_tools.lorebook_preview(
        work, effective, 'next', history=history, offset=first['next_offset']
    )
    assert next_page['skipped'] == result['skipped']
    assert next_page['next_offset'] is None


def test_invalid_inputs_are_rejected_at_the_domain_boundary(paths, work):
    effective = Presets(paths).effective(work.doc())
    with pytest.raises(AppError):
        mcp_tools.item_find(work, limit=mcp_tools.MAX_LIMIT + 1)
    with pytest.raises(AppError):
        mcp_tools.item_find(work, offset=-1)
    with pytest.raises(AppError):
        mcp_tools.item_read(work, 'file.md', start_line=0)
    with pytest.raises(AppError):
        mcp_tools.lorebook_preview(work, effective, 'x', history=[{'role': 'system', 'text': 'x'}])
