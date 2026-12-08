"""Image prompt library (data-model: 라이브러리): expressions, compositions, common prompts, shared outfit parts
and style presets. Items live globally (data/image/) and per work (.atelierx/image/); a work item
with the same id overrides the global one.
"""

import hashlib
import json
import re
import threading
from collections import Counter
from functools import wraps

from ..core import revisions
from ..core.i18n import Msg
from .util import atomic_json, now, read_json

# One reentrant transaction boundary also covers moves between global/work files and imports.
# These JSON documents are small; serializing them avoids lock-order inversions across scopes.
_lock = threading.RLock()
_UNCHECKED = object()


def locked(fn):
    @wraps(fn)
    def run(*args, **kwargs):
        with _lock:
            return fn(*args, **kwargs)

    return run


@locked
def item_revision(paths, work, kind, ident):
    from .uuid_migration import resolve

    ident = resolve(paths, kind, ident, work.id if work else None)
    values = {'global': None, 'work': None}
    for scope in SCOPES:
        if scope == 'work' and work is None:
            continue
        values[scope] = ((read_json(_file(paths, work, kind, scope), {}) or {}).get('items') or {}).get(ident)
    return _revision(values)


def _revision(values):
    if not any(value is not None for value in values.values()):
        return None
    return revisions.of(values)


KINDS = ('expressions', 'compositions', 'common', 'outfits')
SCOPES = ('global', 'work')
ITEM_ID = re.compile(r'^[A-Za-z0-9_-]{1,64}$')
MAX_TAGS = 300
MAX_GROUP = 40
MAX_TARGETS = 20
# What an item can be written for (#80): model families of the local image server and the image services. Users may
# add more in compose.json; an item without targets fits all of them.
DEFAULT_TARGETS = [
    {'id': 'sdxl', 'name': 'SDXL·IL'},
    {'id': 'anima', 'name': 'Anima'},
    {'id': 'moss', 'name': 'MOSS-Image Beta'},
    {'id': 'novelai', 'name': 'NovelAI'},
    {'id': 'pixai', 'name': 'PixAI'},
]
# Before #80 an item named one model family (or 'shared' for both).
LEGACY_FAMILIES = ('anima', 'sdxl', 'moss')
# Deployment codes (decision 0023): any text that can be one part of a path. Same codes are allowed (the screens say so).
MAX_CODE = 64
BAD_CODE = re.compile(r'[\\/:*?"<>|\x00-\x1f]')


def clean_code(value):
    """A deployment code as given, trimmed; '' when not set. Refuses what cannot be one part of a path."""
    if value is None:
        return ''
    if not isinstance(value, str):
        raise ValueError(Msg('server.image.code_text', 'The deployment code must be text.'))
    code = value.strip()
    if len(code) > MAX_CODE or BAD_CODE.search(code) or code in ('.', '..'):
        raise ValueError(
            Msg(
                'server.image.code_invalid',
                'The deployment code "{code}" cannot be part of a path. Leave out / \\ : * ? " < > |.',
                code=code[:MAX_CODE],
            )
        )
    return code


@locked
def fill_default_codes(paths):
    """Give the global expressions that came with the app the codes the defaults have now, once.

    Only items that never had a `code` field get one, so a code the user cleared ('') stays cleared.
    """
    defaults = (read_json(paths.defaults / 'image' / 'expressions.json', {}) or {}).get('items') or {}
    path = paths.data / 'image' / 'expressions.json'
    doc = read_json(path, None)
    if not isinstance(doc, dict) or not isinstance(doc.get('items'), dict):
        return
    changed = False
    for ident, item in doc['items'].items():
        code = (defaults.get(ident) or {}).get('code')
        if isinstance(item, dict) and code and 'code' not in item:
            item['code'] = code
            changed = True
    if changed:
        atomic_json(path, doc)


def library_version(kind):
    return 3 if kind in ('expressions', 'compositions') else 2


def _check_kind(kind):
    if kind not in KINDS:
        raise ValueError(Msg('server.image.library.unknown_kind', 'Unknown library kind: {kind}', kind=kind))


def _file(paths, work, kind, scope):
    if scope == 'global':
        return paths.data / 'image' / f'{kind}.json'
    if scope == 'work' and work is not None:
        return work.app / 'image' / f'{kind}.json'
    raise ValueError(Msg('server.image.library.unknown_scope', 'Choose global or work.'))


def targets_of(item, known=None):
    """The targets an item is written for; empty means all. Reads the model_family of files from before #80."""
    if item.get('moss_layout') is not None:
        return ['moss']
    if isinstance(item.get('targets'), list):
        wanted = [t for t in item['targets'] if isinstance(t, str)]
    else:
        family = item.get('model_family')
        wanted = [family] if family in LEGACY_FAMILIES else []
    return [t for t in dict.fromkeys(wanted) if known is None or t in known]


def fits(item, target):
    """Whether an item may go into a prompt for `target` (a model family or an image service)."""
    wanted = item.get('targets') if 'targets' in item else targets_of(item)
    return not target or not wanted or target in wanted


@locked
def items(paths, work, kind):
    """Merged items of one kind: {id: {..., 'group', 'targets', 'scope': 'global'|'work', 'overrides': bool}}."""
    _check_kind(kind)
    known = {t['id'] for t in compose_rules(paths)['targets']}
    merged = {}
    documents = {
        scope: (read_json(_file(paths, work, kind, scope), {}) or {}).get('items') or {}
        for scope in SCOPES
        if scope != 'work' or work is not None
    }
    for scope in SCOPES:
        if scope == 'work' and work is None:
            continue
        for ident, item in documents[scope].items():
            entry = {k: v for k, v in item.items() if k != 'model_family'}
            merged[ident] = {
                **entry,
                'group': str(item.get('group') or ''),
                'targets': targets_of(item, known),
                'id': ident,
                'scope': scope,
                'overrides': ident in merged,
                'revision': _revision({key: documents.get(key, {}).get(ident) for key in SCOPES}),
            }
    return merged


def compose_rules(paths):
    rules = read_json(paths.data / 'image' / 'compose.json', {}) or {}
    targets = _clean_targets(rules.get('targets')) or DEFAULT_TARGETS
    return {
        # 'style' was the style fragments' place before #169; artist tags of the style preset take it.
        'order': [
            'artist' if key == 'style' else key
            for key in rules.get('order')
            or ['common', 'artist', 'composition', 'trigger', 'appearance', 'expression', 'outfit']
        ],
        'slots': rules.get('slots') or [{'id': 'full', 'name': 'full'}],
        'ratings': rules.get('ratings') or [{'id': 'general', 'name': 'general'}],
        'targets': targets,
    }


def _clean_targets(value):
    out, seen = [], set()
    for entry in value if isinstance(value, list) else []:
        if not isinstance(entry, dict):
            continue
        ident = str(entry.get('id') or '').strip()
        name = str(entry.get('name') or '').strip()[:MAX_GROUP] or ident
        if ITEM_ID.match(ident) and ident not in seen:
            seen.add(ident)
            out.append({'id': ident, 'name': name})
    return out[:MAX_TARGETS]


@locked
def save_targets(paths, targets):
    """Replace the target list in the global compose.json. Items keep their choices; a target no longer listed is
    ignored, so an item written only for it fits every target again."""
    cleaned = _clean_targets(targets)
    if not cleaned:
        raise ValueError(Msg('server.image.library.targets', 'Keep at least one target.'))
    path = paths.data / 'image' / 'compose.json'
    doc = read_json(path, {}) or {'schema_version': 1}
    doc['targets'] = cleaned
    atomic_json(path, doc)
    return compose_rules(paths)


def _tags(value, name):
    if value is None:
        return []
    if isinstance(value, str):
        value = [part.strip() for part in value.split(',')]
    if not isinstance(value, list) or len(value) > MAX_TAGS or not all(isinstance(v, str) for v in value):
        raise ValueError(Msg('server.image.library.tags', '{name}: give a list of tags.', name=name))
    return list(dict.fromkeys(v.strip() for v in value if v.strip()))


def clean_item(kind, item, rules):
    """Keep only the fields this kind uses, with tags normalized (trimmed, de-duplicated, order kept)."""
    if not isinstance(item, dict):
        raise ValueError(Msg('server.image.library.item_object', 'The item must be an object.'))
    name = str(item.get('name') or '').strip()[:200]
    out = {
        'name': name,
        'prompt': _tags(item.get('prompt'), 'prompt'),
        'negative': _tags(item.get('negative'), 'negative'),
    }
    group = str(item.get('group') or '').strip()[:MAX_GROUP]
    if group:
        out['group'] = group
    targets = targets_of(item, {t['id'] for t in rules['targets']})
    if targets:
        out['targets'] = targets
    if kind == 'expressions':
        # Always written, '' when empty, so the default codes are filled only into items that never had one.
        out['code'] = clean_code(item.get('code'))
        ratings = {r['id'] for r in rules['ratings']}
        out['rating'] = item.get('rating') if item.get('rating') in ratings else rules['ratings'][0]['id']
        if item.get('composition'):
            out['composition'] = str(item['composition'])
        folder = item.get('folder')
        if isinstance(folder, str) and ITEM_ID.fullmatch(folder):
            out['folder'] = folder
    elif kind == 'compositions':
        if item.get('moss_layout') is not None:
            from .moss_layout import clean

            out['moss_layout'] = clean(item['moss_layout'])
            for box in out['moss_layout']['items']:
                box.pop('resolved', None)
            out['targets'] = ['moss']
    elif kind == 'common':
        out['target'] = 'negative' if item.get('target') == 'negative' else 'positive'
        out['default'] = bool(item.get('default', True))
        out.pop('negative', None)
    elif kind == 'outfits':
        slots = {s['id'] for s in rules['slots']}
        if item.get('slot') not in slots:
            raise ValueError(Msg('server.image.library.slot', 'Choose a slot for the outfit part.'))
        out['slot'] = item['slot']
    if kind in ('expressions', 'compositions'):
        slots = {s['id'] for s in rules['slots']}
        suggested = item.get('suggest_slots')
        suggested_slots = (
            [s for s in suggested if isinstance(s, str) and s in slots] if isinstance(suggested, list) else []
        )
        if kind == 'compositions' or isinstance(suggested, list):
            out['suggest_slots'] = suggested_slots
        # No outfit at all in this composition (#162); its visible slots are then not used.
        if 'hide_outfit' in item and (kind == 'expressions' or item['hide_outfit']):
            out['hide_outfit'] = bool(item['hide_outfit'])
    return out


@locked
def save_item(paths, work, kind, scope, ident, item, from_scope=None, base_revision=_UNCHECKED):
    """Write an item to `scope`. With `from_scope` (where the item was loaded from) set to the other scope, the item
    moves: it is written to `scope` and taken out of `from_scope`, so it is not left behind in both (#147)."""
    _check_kind(kind)
    if not ITEM_ID.match(ident or ''):
        raise ValueError(Msg('server.image.library.item_id', "Use letters, digits, '_' and '-' for the id."))
    from .uuid_migration import canonical_for_save

    ident = canonical_for_save(paths, kind, ident, scope, work.id if work else None)
    if from_scope is not None and from_scope not in SCOPES:
        raise ValueError(Msg('server.image.library.unknown_scope', 'Choose global or work.'))
    path = _file(paths, work, kind, scope)
    old_path = _file(paths, work, kind, from_scope) if from_scope and from_scope != scope else None
    if base_revision is not _UNCHECKED:
        revisions.check(base_revision, item_revision(paths, work, kind, ident))
    previous = read_json(path, None)
    doc = read_json(path, {}) or {'schema_version': 2, 'items': {}}
    old = read_json(old_path, {}) or {} if old_path else {}
    cleaned = clean_item(kind, item, compose_rules(paths))
    if kind == 'expressions' and cleaned.get('composition'):
        cleaned['composition'] = canonical_for_save(
            paths, 'compositions', cleaned['composition'], scope, work.id if work else None
        )
    if kind == 'expressions' and cleaned.get('folder') not in (doc.get('folders') or {}):
        cleaned.pop('folder', None)
    doc.setdefault('items', {})[ident] = cleaned
    doc['schema_version'] = library_version(kind)
    atomic_json(path, doc)
    if old_path and ident in (old.get('items') or {}):
        del old['items'][ident]
        try:
            atomic_json(old_path, old)
        except OSError:
            # The source is still intact. Undo the destination so a failed move changes neither scope.
            if previous is None:
                path.unlink(missing_ok=True)
            else:
                atomic_json(path, previous)
            raise
    return items(paths, work, kind)


@locked
def delete_item(paths, work, kind, scope, ident, base_revision=_UNCHECKED):
    _check_kind(kind)
    from .uuid_migration import resolve

    ident = resolve(paths, kind, ident, work.id if work else None)
    path = _file(paths, work, kind, scope)
    if base_revision is not _UNCHECKED:
        revisions.check(base_revision, item_revision(paths, work, kind, ident))
    doc = read_json(path, {}) or {}
    if ident in (doc.get('items') or {}):
        del doc['items'][ident]
        atomic_json(path, doc)
    return items(paths, work, kind)


@locked
def scene_folders(paths, work):
    folders = []
    for scope in SCOPES if work else ('global',):
        doc = read_json(_file(paths, work, 'expressions', scope), {}) or {}
        counts = Counter(item.get('folder') for item in (doc.get('items') or {}).values())
        folders.extend(
            {
                'id': ident,
                'name': name,
                'scope': scope,
                'revision': revisions.of(name),
                'entry_count': counts[ident],
            }
            for ident, name in (doc.get('folders') or {}).items()
        )
    return folders


@locked
def save_scene_folder(paths, work, scope, ident, name, revision):
    from uuid import uuid4

    name = name.strip() if isinstance(name, str) else ''
    if not name or len(name) > 200:
        raise ValueError(
            Msg('server.image.scene.folder_name', 'Enter a folder name of up to 200 characters.')
        )
    path = _file(paths, work, 'expressions', scope)
    doc = read_json(path, {}) or {'items': {}}
    folders = doc.setdefault('folders', {})
    if ident:
        if not isinstance(ident, str) or ident not in folders:
            raise ValueError(Msg('server.image.scene.folder_missing', 'This scene folder no longer exists.'))
        revisions.check(revision, revisions.of(folders[ident]))
    else:
        ident = str(uuid4())
    folders[ident] = name
    doc['schema_version'] = library_version('expressions')
    atomic_json(path, doc)
    return {'id': ident, 'folders': scene_folders(paths, work)}


@locked
def delete_scene_folder(paths, work, scope, ident, revision):
    path = _file(paths, work, 'expressions', scope)
    doc = read_json(path, {}) or {}
    folders = doc.get('folders') or {}
    if ident not in folders:
        raise ValueError(Msg('server.image.scene.folder_missing', 'This scene folder no longer exists.'))
    revisions.check(revision, revisions.of(folders[ident]))
    if any(item.get('folder') == ident for item in (doc.get('items') or {}).values()):
        raise ValueError(
            Msg(
                'server.image.scene.folder_not_empty',
                'Move the scenes out of this folder before deleting it.',
            )
        )
    del folders[ident]
    atomic_json(path, doc)
    return scene_folders(paths, work)


@locked
def move_scenes(paths, work, scope, folder, base_revisions):
    path = _file(paths, work, 'expressions', scope)
    doc = read_json(path, {}) or {}
    if folder and (not isinstance(folder, str) or folder not in (doc.get('folders') or {})):
        raise ValueError(Msg('server.image.scene.folder_missing', 'This scene folder no longer exists.'))
    if not isinstance(base_revisions, dict) or not base_revisions:
        raise ValueError(Msg('server.image.scene.choose', 'Choose the scenes to move.'))
    active = items(paths, work, 'expressions')
    for ident, revision in base_revisions.items():
        item = active.get(ident)
        revisions.check(revision, item['revision'] if item else None)
        if not item or item['scope'] != scope:
            raise ValueError(
                Msg('server.image.scene.move_scope', 'Choose scenes from the same library scope.')
            )
    for ident in base_revisions:
        item = doc['items'][ident]
        if folder:
            item['folder'] = folder
        else:
            item.pop('folder', None)
    doc['schema_version'] = library_version('expressions')
    atomic_json(path, doc)
    return items(paths, work, 'expressions')


# --- style presets (global, #169, decision 0026): service, model family, generation settings, artist tags ---------
SERVICES = ('comfyui', 'novelai', 'pixai')
FAMILIES = ('anima', 'sdxl', 'moss')
MAX_PRESET_TAGS = 20
MAX_ARTIST = 30000
# One preview per preset (#169): the same subject and seed for all, rated safe so the comparison is fair.
PREVIEW_PROMPT = '1girl, solo, safe'
PREVIEW_NEGATIVE = 'nsfw, explicit, questionable, nude, nipples, topless, underwear, lingerie, bra, panties, swimsuit, cleavage'
PREVIEW_SIDE = 1024


def _presets_dir(paths):
    return paths.data / 'image' / 'presets'


def _text(value, limit):
    if isinstance(value, list):
        value = ', '.join(str(v) for v in value if v)
    return str(value or '')[:limit]


def preset_doc(preset, ident):
    """Normalize current presets and those saved before the service, tags and artist fields."""
    service = preset.get('service') if preset.get('service') in SERVICES else 'comfyui'
    family = service
    if service == 'comfyui':
        family = preset.get('family') if preset.get('family') in FAMILIES else 'anima'
    tags = []
    for tag in preset.get('tags') or []:
        tag = str(tag).strip()[:MAX_GROUP]
        if tag and tag not in tags:
            tags.append(tag)
    artist = preset.get('artist') if isinstance(preset.get('artist'), dict) else {}
    settings = preset.get('settings') if isinstance(preset.get('settings'), dict) else {}
    if service == 'comfyui':
        # Older Explorer presets stored these derived fields. They are resolved from the current catalog.
        settings = {
            key: value for key, value in settings.items() if key not in ('model_loader', 'model_filename')
        }
    from .resource_refs import references

    return {
        'schema_version': 4,
        'resources': references(preset),
        'name': str(preset.get('name') or ident)[:200],
        'service': service,
        'family': family,
        'tags': tags[:MAX_PRESET_TAGS],
        'settings': settings,
        'artist': {
            'positive': _text(artist.get('positive'), MAX_ARTIST),
            'negative': _text(artist.get('negative'), MAX_ARTIST),
        },
        'common': [str(x) for x in preset.get('common') or []],
        **_preview_field(preset.get('preview')),
    }


def _preview_field(value):
    if not isinstance(value, dict) or not isinstance(value.get('hash'), str):
        return {}
    return {
        'preview': {
            'seed': value.get('seed') if isinstance(value.get('seed'), int) else 0,
            'hash': value['hash'][:64],
            'created_at': str(value.get('created_at') or '')[:40],
        }
    }


def preview_hash(doc, seed):
    """What the preview depends on: a change to any of it makes the preview stale."""
    settings = {k: v for k, v in (doc.get('settings') or {}).items() if k != 'seed'}
    keys = {k: doc.get(k) for k in ('service', 'family', 'artist', 'common')}
    text = json.dumps({**keys, 'settings': settings, 'seed': seed}, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(text.encode('utf-8')).hexdigest()[:16]


def preview_file(paths, ident):
    return _presets_dir(paths) / f'{ident}.webp'


def presets(paths):
    from .settings import get as settings_get

    seed = settings_get(paths, 'presets')['preview_seed']
    folder = _presets_dir(paths)
    out = []
    if folder.is_dir():
        for path in sorted(folder.glob('*.json')):
            doc = {**preset_doc(read_json(path, {}) or {}, path.stem), 'id': path.stem}
            preview = doc.get('preview')
            if preview and preview_file(paths, path.stem).is_file():
                doc['preview_url'] = f'/api/image/presets/{path.stem}/preview.webp?h={preview["hash"]}'
                doc['preview_stale'] = preview['hash'] != preview_hash(doc, seed)
            else:
                doc.pop('preview', None)
            out.append(doc)
    return out


def preview_prompts(paths, preset):
    """The preview's prompts: the preset's common prompts and artist tags around the fixed subject."""
    from .compose import _join

    commons = items(paths, None, 'common')
    ids = preset.get('common') or [i for i, c in commons.items() if c.get('default', True)]
    chosen = [commons[i] for i in ids if i in commons and fits(commons[i], preset['family'])]
    positive = _join(*(c.get('prompt') for c in chosen if c.get('target') != 'negative'))
    negative = _join(*(c.get('prompt') for c in chosen if c.get('target') == 'negative'))
    artist = preset.get('artist') or {}
    return (
        ', '.join([*positive, *([artist['positive']] if artist.get('positive') else []), PREVIEW_PROMPT]),
        ', '.join([*negative, *([artist['negative']] if artist.get('negative') else []), PREVIEW_NEGATIVE]),
    )


def store_preview(paths, ident, image_path, seed, digest):
    """Keep a finished preview next to its preset as WebP and note what it was made from."""
    from PIL import Image

    path = _presets_dir(paths) / f'{ident}.json'
    doc = read_json(path, None)
    if not isinstance(doc, dict):
        return
    with Image.open(image_path) as image:
        image = image.convert('RGB')
        image.thumbnail((PREVIEW_SIDE, PREVIEW_SIDE))
        temp = preview_file(paths, ident).with_suffix('.webp.tmp')
        image.save(temp, format='WEBP', quality=88, method=4)
    temp.replace(preview_file(paths, ident))
    doc['preview'] = {'seed': seed, 'hash': digest, 'created_at': now()}
    atomic_json(path, doc)


@locked
def save_preset(paths, ident, preset):
    if not ITEM_ID.match(ident or ''):
        raise ValueError(Msg('server.image.library.item_id', "Use letters, digits, '_' and '-' for the id."))
    if not isinstance(preset, dict):
        raise ValueError(Msg('server.image.library.item_object', 'The item must be an object.'))
    from .uuid_migration import canonical_for_save, preset_common

    ident = canonical_for_save(paths, 'presets', ident)
    cleaned = preset_doc(preset, ident)
    cleaned['common'] = [preset_common(paths, one) for one in cleaned['common']]
    atomic_json(_presets_dir(paths) / f'{ident}.json', cleaned)
    return presets(paths)


def _style_artist(items, ids):
    """The artist tags of style fragments (before #169), joined in order."""
    chosen = [items[i] for i in ids if isinstance(items.get(i), dict)]
    return {
        'positive': ', '.join(_text(item.get('prompt'), MAX_ARTIST) for item in chosen if item.get('prompt')),
        'negative': ', '.join(
            _text(item.get('negative'), MAX_ARTIST) for item in chosen if item.get('negative')
        ),
    }


def _preset_from_style(ident, item, known):
    targets = targets_of(item, known)
    if not targets or 'anima' in targets:
        service, family = 'comfyui', 'anima'
    elif 'sdxl' in targets:
        service, family = 'comfyui', 'sdxl'
    else:
        service = family = targets[0] if targets[0] in SERVICES else 'comfyui'
    return preset_doc(
        {
            'name': item.get('name') or ident,
            'service': service,
            'family': family,
            'tags': [item['group']] if item.get('group') else [],
            'artist': _style_artist({ident: item}, [ident]),
        },
        ident,
    )


def migrate_styles(paths):
    """Fold the style fragments into the style presets, once (#169).

    A preset's style picks become its artist tags. Each style no preset used becomes a preset of its own (settings
    empty: the generate screen's). Work styles become global presets named after the work. The old files are kept as
    ``styles.migrated.json``.
    """
    folder = _presets_dir(paths)
    known = {t['id'] for t in compose_rules(paths)['targets']}
    sources = []
    global_file = paths.data / 'image' / 'styles.json'
    if global_file.is_file():
        sources.append(('', global_file))
    if paths.works.is_dir():
        for work_file in sorted(paths.works.glob('*/.atelierx/image/styles.json')):
            work_id = (read_json(work_file.parents[1] / 'work.json', {}) or {}).get('id') or 'work'
            sources.append((f'{work_id}_', work_file))
    stored = (
        {path.stem: read_json(path, {}) or {} for path in folder.glob('*.json')} if folder.is_dir() else {}
    )
    if not sources and not any('styles' in doc for doc in stored.values()):
        return
    global_items = (read_json(global_file, {}) or {}).get('items') or {} if global_file.is_file() else {}
    used = set()
    for ident, doc in stored.items():
        if 'styles' in doc:
            ids = [str(x) for x in doc.get('styles') or []]
            used.update(ids)
            artist = _style_artist(global_items, ids)
            atomic_json(folder / f'{ident}.json', preset_doc({**doc, 'artist': artist}, ident))
    taken = set(stored)
    for prefix, source in sources:
        for style_id, item in ((read_json(source, {}) or {}).get('items') or {}).items():
            if not isinstance(item, dict) or (not prefix and style_id in used):
                continue
            ident = f'{prefix}{style_id}'
            while ident in taken or not ITEM_ID.match(ident):
                ident = re.sub(r'[^A-Za-z0-9_-]', '_', ident)[:56] + '_style'
            taken.add(ident)
            atomic_json(folder / f'{ident}.json', _preset_from_style(ident, item, known))
        source.replace(source.with_name('styles.migrated.json'))


def delete_preset(paths, ident):
    from .uuid_migration import resolve

    ident = resolve(paths, 'presets', ident)
    if ITEM_ID.match(ident or ''):
        (_presets_dir(paths) / f'{ident}.json').unlink(missing_ok=True)
        preview_file(paths, ident).unlink(missing_ok=True)
    return presets(paths)
