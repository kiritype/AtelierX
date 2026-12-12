"""Small helpers for the image module: where its settings and state live, and safe file writes on Windows."""

import json
import os
import re
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path

from ..core.i18n import Msg, wire

# Windows refuses to replace or open a file while another thread has it open; such
# clashes last milliseconds, so the operation is retried briefly before giving up.
SHARING_RETRIES = 50
SHARING_WAIT = 0.02


def _extended_windows_path(absolute: str) -> str:
    if absolute.startswith(('\\\\?\\', '\\\\.\\')):
        return absolute
    if absolute.startswith('\\\\'):
        return '\\\\?\\UNC\\' + absolute[2:]
    return '\\\\?\\' + absolute


def long_path(path: Path) -> Path:
    """Use the extended Windows namespace even when only a descendant will exceed MAX_PATH."""
    if os.name == 'nt':
        return Path(_extended_windows_path(os.path.abspath(path)))
    return path


def replace_file(source, target):
    """``os.replace`` that waits out a reader holding ``target`` open."""
    for attempt in range(SHARING_RETRIES):
        try:
            return os.replace(source, target)
        except PermissionError:
            if attempt == SHARING_RETRIES - 1:
                raise
            time.sleep(SHARING_WAIT)
    return None


def read_text(path):
    """``Path.read_text`` that waits out a writer replacing the file."""
    for attempt in range(SHARING_RETRIES):
        try:
            return Path(path).read_text(encoding='utf-8')
        except PermissionError:
            if attempt == SHARING_RETRIES - 1:
                raise
            time.sleep(SHARING_WAIT)
    return ''


def settings_file(paths, name):
    """Image settings of this machine (connection, GPU rules, review, training paths): config/image/."""
    return Path(paths.config) / 'image' / name


def state_file(paths, name):
    """Runtime state the server rewrites on its own (queue, review results, GPU reservation): state/image/."""
    return Path(paths.state) / 'image' / name


def read_json(path, default=None):
    path = Path(path)
    if not path.is_file():
        return default
    try:
        return json.loads(read_text(path))
    except ValueError:
        return default


def now():
    return datetime.now(UTC).isoformat()


def atomic_json(path, value, indent=2):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + '.' + uuid.uuid4().hex + '.tmp')
    separators = None if indent is not None else (',', ':')
    try:
        text = json.dumps(wire(value), ensure_ascii=False, indent=indent, separators=separators)
        temp.write_text(text, encoding='utf-8')
        replace_file(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def code(value):
    if value is None:
        raise ValueError(Msg('server.image.invalid_code', 'Invalid code.'))
    value = str(value)
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,64}', value):
        raise ValueError(Msg('server.image.invalid_code', 'Invalid code.'))
    return value


def text(value):
    if isinstance(value, list):
        return ', '.join(str(v).strip() for v in value if str(v).strip())
    return str(value or '').strip()


def join(*values):
    return ', '.join(v for v in (text(x) for x in values) if v)
