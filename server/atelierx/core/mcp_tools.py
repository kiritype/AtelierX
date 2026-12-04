"""Read-only views of saved, active work items for MCP tool responses."""

from collections.abc import Iterable, Iterator
from itertools import chain, islice
from pathlib import PurePosixPath
from typing import Any, Literal, TypedDict

from . import chat, checks
from .i18n import AppError, Msg
from .works import APP_DIR, ITEM_SUFFIXES, Work

SHARED_KINDS = ('main', 'start', 'lorebook', 'character', 'jsx')
DEFAULT_LIMIT = 25
MAX_LIMIT = 50
MAX_MATCHES = 5
MATCH_CHARS = 200
BODY_CHARS = 12_000
MAX_TEXT_CHARS = 24_000
MAX_OFFSET = 1_000_000
SUMMARY_CHECKS = ('check.main_count', 'check.total_too_big')
type SavedItem = dict[str, Any]


class HistoryTurn(TypedDict):
    role: Literal['user', 'assistant']
    text: str


def _invalid() -> AppError:
    return AppError(Msg('server.mcp.invalid_input', 'The tool arguments are invalid.'))


def _not_available() -> AppError:
    return AppError(
        Msg('server.mcp.item_not_available', 'This item is not available to this connection.'), 404
    )


def _read_saved_item(work: Work, rel: str) -> SavedItem | None:
    if not rel or '\x00' in rel:
        return None
    relative = PurePosixPath(rel)
    if (
        relative.is_absolute()
        or relative.as_posix() != rel
        or relative.suffix not in ITEM_SUFFIXES
        or any(part.casefold() == APP_DIR or part.startswith('.tmp-') for part in relative.parts)
    ):
        return None
    try:
        path = work.resolve(rel)
        if path.resolve() != work.folder.resolve().joinpath(*relative.parts):
            return None
        return work.read_item(path)
    except (AppError, OSError, UnicodeError):
        return None


def _saved_items(work: Work) -> Iterator[SavedItem]:
    for path in work.item_paths():
        item = _read_saved_item(work, work.rel(path))
        if item is not None:
            yield item


def _shared(item: SavedItem) -> bool:
    return not item['meta_error'] and item['kind'] in SHARED_KINDS and bool(item['meta'].get('enabled', True))


def _item_summary(item: SavedItem) -> dict[str, object]:
    item_id = item['meta'].get('id')
    return {
        'path': item['path'],
        'name': item['name'],
        'id': item_id if isinstance(item_id, str) else None,
        'kind': item['kind'],
        'size_bytes': item['size'],
    }


def _integer_between(value: object, low: int, high: int) -> bool:
    return type(value) is int and low <= value <= high


def _page[T](values: Iterable[T], offset: int, limit: int) -> tuple[list[T], int | None]:
    if not _integer_between(offset, 0, MAX_OFFSET) or not _integer_between(limit, 1, MAX_LIMIT):
        raise _invalid()
    found = list(islice(values, offset, offset + limit + 1))
    return found[:limit], offset + limit if len(found) > limit else None


def _line_matches(body: str, needle: str) -> Iterator[dict[str, object]]:
    for number, line in enumerate(body.splitlines(), 1):
        index = line.lower().find(needle)
        if index == -1:
            continue
        start = max(0, index - MATCH_CHARS // 3)
        snippet = line[start : start + MATCH_CHARS]
        yield {'line': number, 'text': snippet, 'truncated': len(snippet) < len(line)}


def item_find(
    work: Work,
    *,
    kind: str | None = None,
    query: str | None = None,
    offset: int = 0,
    limit: int = DEFAULT_LIMIT,
) -> dict[str, object]:
    if (kind is not None and kind not in SHARED_KINDS) or (
        query is not None and (not isinstance(query, str) or len(query) > MATCH_CHARS)
    ):
        raise _invalid()
    needle = query.strip().lower() if query else ''

    def matching() -> Iterator[dict[str, object]]:
        for item in _saved_items(work):
            if not _shared(item) or (kind is not None and item['kind'] != kind):
                continue
            summary = _item_summary(item)
            if not needle:
                yield summary
                continue
            name_matches = needle in item['name'].lower()
            id_matches = needle in str(summary['id'] or '').lower()
            matches = list(islice(_line_matches(item['body'], needle), MAX_MATCHES + 1))
            if matches or name_matches or id_matches:
                yield {
                    **summary,
                    'name_matches': name_matches,
                    'id_matches': id_matches,
                    'matches': matches[:MAX_MATCHES],
                    'more_matches': len(matches) > MAX_MATCHES,
                }

    items, next_offset = _page(matching(), offset, limit)
    return {'items': items, 'next_offset': next_offset}


def item_read(
    work: Work,
    path: str,
    *,
    start_line: int = 1,
    line_count: int | None = None,
    start_column: int = 1,
) -> dict[str, object]:
    if (
        not isinstance(path, str)
        or not _integer_between(start_line, 1, MAX_OFFSET)
        or not _integer_between(start_column, 1, MAX_OFFSET)
        or (line_count is not None and not _integer_between(line_count, 1, MAX_OFFSET))
    ):
        raise _invalid()
    item = _read_saved_item(work, path)
    if item is None or not _shared(item):
        raise _not_available()

    lines = item['body'].splitlines(keepends=True)
    first = start_line - 1
    column = start_column - 1
    if first > len(lines) or (column and (first == len(lines) or column >= len(lines[first]))):
        raise _invalid()
    end = min(len(lines), first + line_count) if line_count is not None else len(lines)
    parts = []
    remaining = BODY_CHARS
    current = first
    while current < end and remaining:
        part = lines[current][column:]
        chunk = part[:remaining]
        parts.append(chunk)
        remaining -= len(chunk)
        if len(chunk) < len(part):
            column += len(chunk)
            break
        current += 1
        column = 0

    return {
        **_item_summary(item),
        'body': ''.join(parts),
        'total_lines': len(lines),
        'start_line': start_line,
        'start_column': start_column,
        'next_start_line': current + 1 if current < len(lines) else None,
        'next_start_column': column + 1 if current < len(lines) else None,
    }


def work_check(
    work: Work,
    effective: dict[str, Any],
    *,
    offset: int = 0,
    limit: int = DEFAULT_LIMIT,
) -> dict[str, object]:
    def visible_issues() -> Iterator[dict[str, object]]:
        items = [item for item in _saved_items(work) if not item['meta_error']]
        shared = {item['path'] for item in items if _shared(item)}
        for issue in checks.run(work, effective, items=items, include_reference_data=False):
            path = issue['path']
            message = issue['message']
            if path in shared or (path is None and message['key'] in SUMMARY_CHECKS):
                text = str(Msg(message['key'], message['text'], **message['values']))
                yield {
                    'level': issue['level'],
                    'path': path,
                    'message': {'key': message['key'], 'text': text[: MATCH_CHARS * 2]},
                }

    issues, next_offset = _page(visible_issues(), offset, limit)
    return {'issues': issues, 'next_offset': next_offset}


def lorebook_preview(
    work: Work,
    effective: dict[str, Any],
    message: str,
    *,
    history: list[HistoryTurn] | None = None,
    offset: int = 0,
    limit: int = DEFAULT_LIMIT,
) -> dict[str, object]:
    turns = [] if history is None else history
    if not isinstance(message, str) or not isinstance(turns, list) or len(turns) > 100:
        raise _invalid()
    size = len(message)
    for turn in turns:
        if (
            not isinstance(turn, dict)
            or turn.get('role') not in ('user', 'assistant')
            or not isinstance(turn.get('text'), str)
        ):
            raise _invalid()
        size += len(turn['text'])
    if size > MAX_TEXT_CHARS:
        raise _invalid()

    def decisions() -> Iterator[dict[str, Any]]:
        enabled = [i for i in _saved_items(work) if _shared(i)]
        picked, skipped, _ = chat.select_lorebook(enabled, effective, turns, message)
        for entry in chain((chat.lorebook_brief(entry) for entry in picked), skipped):
            yield {
                'id': entry['id'],
                'path': entry['path'],
                'name': entry['name'],
                'reason': entry['reason'],
                'keyword': entry['keyword'],
                **({'why': entry['why']} if 'why' in entry else {}),
            }

    page, next_offset = _page(decisions(), offset, limit)
    return {
        'picked': [entry for entry in page if 'why' not in entry],
        'skipped': [entry for entry in page if 'why' in entry],
        'next_offset': next_offset,
    }
