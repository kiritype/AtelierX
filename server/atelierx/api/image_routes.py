"""HTTP routes of the image module. The runtime is thread based, so each call runs in the thread pool."""

import json
from pathlib import Path

from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool
from starlette.responses import FileResponse, JSONResponse, Response
from starlette.routing import Route

from ..core.i18n import AppError, Msg, message_of, wire
from ..image import (
    library,
    library_share,
    reference,
    reference_draft,
    reference_emotions,
    shots,
    single_draft,
)
from ..image import settings as image_settings
from ..image.deploy import targets as deploy_targets
from ..image.tools.inspect import MAX_IMAGE_BYTES, inspect_image
from ..image.uuid_migration import FileCheckpoint, migrate_runtime, migrate_runtime_guarded


def _runtime(request):
    return request.app.state.app.image


async def inspect_external_image(request):
    """Inspect an uploaded image in memory; no gallery or tool workspace writes."""
    raw = bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw) > MAX_IMAGE_BYTES:
            raise AppError(Msg('server.image.inspect_too_large', 'The image must be 32 MB or less.'), 413)
    try:
        return await call(inspect_image, bytes(raw))
    except AppError as error:
        if error.status == 400:
            raise AppError(
                Msg(
                    'server.image.inspect_invalid',
                    'The image could not be read. Choose a PNG, WebP, or JPEG file.',
                ),
                400,
            ) from error
        raise


async def _body(request, max_bytes=None):
    if max_bytes is None:
        raw = await request.body()
    else:
        raw = bytearray()
        async for chunk in request.stream():
            if len(raw) + len(chunk) > max_bytes:
                raise AppError(Msg('server.image.inspect_too_large', 'The image must be 32 MB or less.'), 413)
            raw.extend(chunk)
    try:
        return json.loads(raw) if raw else {}
    except ValueError as exc:  # not JSON, or not UTF-8: the request's fault, not a server error
        raise AppError(
            Msg('server.request.invalid_json', 'The request body is not valid JSON.'), 400
        ) from exc


def _as_msg(error):
    found = message_of(error)
    return found if isinstance(found, Msg) else Msg('server.image.error', '{text}', text=found)


async def call(fn, *args, status=200):
    """Run a runtime call; its ValueError is the user's mistake (400), RuntimeError a server-side failure (502)."""
    try:
        result = await run_in_threadpool(fn, *args)
    except AppError:
        raise
    except ValueError as error:
        raise AppError(_as_msg(error), 400) from error
    except RuntimeError as error:
        raise AppError(_as_msg(error), 502) from error
    return JSONResponse(wire(result) if result is not None else {'ok': True}, status_code=status)


# --- connection, models, GPU ---------------------------------------------------------------------------------------
async def connection_get(request):
    return await call(_runtime(request).connection)


async def connection_put(request):
    runtime = _runtime(request)
    return await call(runtime.control.save, await _body(request))


async def connection_control(request):
    runtime = _runtime(request)
    return await call(runtime.control.control, (await _body(request)).get('action'))


async def locate(request):
    return await call(_runtime(request).locate)


async def catalog(request):
    return await call(_runtime(request).catalog)


async def model_family(request):
    data = await _body(request)
    runtime = _runtime(request)
    return await call(runtime.models.set_family, data.get('kind'), data.get('name'), data.get('family'))


async def gpu_status(request):
    return await call(_runtime(request).gpu.status)


async def gpu_reserve(request):
    runtime = _runtime(request)
    return await call(runtime.gpu.reserve, await _body(request))


async def gpu_release(request):
    runtime = _runtime(request)
    return await call(runtime.gpu.release_reservation, await _body(request))


async def image_services_get(request):
    return await call(_runtime(request).image_services)


async def image_services_put(request):
    runtime = _runtime(request)
    return await call(runtime.save_image_services, await _body(request))


async def image_service_info(request):
    return await call(_runtime(request).image_service_info, request.path_params['service'])


async def image_service_account(request):
    return await call(_runtime(request).image_service_account, request.path_params['service'])


# --- deployment targets (decision 0023) ---------------------------------------------------------------------------
async def deploy_targets_get(request):
    return await call(_runtime(request).deploy_targets.public)


async def deploy_targets_put(request):
    return await call(_runtime(request).deploy_targets.save, await _body(request))


async def deploy_target_check(request):
    return await call(_runtime(request).deploy_targets.check, request.path_params['target'])


async def deploy_plan(request):
    return await call(_runtime(request).deploy.plan, await _body(request))


async def deploy_upload(request):
    return await call(_runtime(request).deploy.start, await _body(request))


async def deploy_run(request):
    return await call(_runtime(request).deploy.public, request.path_params['run'])


async def deploy_history(request):
    return await call(_runtime(request).deploy.history, request.path_params['wid'])


async def deploy_cancel(request):
    return await call(_runtime(request).deploy.cancel, request.path_params['run'])


async def work_deploy_get(request):
    runtime = _runtime(request)
    return await call(deploy_targets.work_settings, runtime.works.get(request.path_params['wid']))


async def work_deploy_put(request):
    runtime = _runtime(request)
    return await call(
        deploy_targets.save_work_settings, runtime.works.get(request.path_params['wid']), await _body(request)
    )


async def settings_get(request):
    runtime = _runtime(request)
    return await call(image_settings.get, runtime.paths, request.path_params['section'])


async def settings_put(request):
    runtime = _runtime(request)
    return await call(
        image_settings.save, runtime.paths, request.path_params['section'], await _body(request)
    )


# --- library, presets ----------------------------------------------------------------------------------------------
def _work_or_none(runtime, request):
    wid = request.query_params.get('work')
    return runtime.works.get(wid) if wid else None


async def scene_folders_get(request):
    runtime = _runtime(request)
    return await call(library.scene_folders, runtime.paths, _work_or_none(runtime, request))


async def scene_folders_put(request):
    runtime = _runtime(request)
    data = await _body(request)
    work = runtime.works.get(data['work']) if data.get('work') else None
    return await call(
        library.save_scene_folder,
        runtime.paths,
        work,
        data.get('scope'),
        data.get('id'),
        data.get('name'),
        data.get('revision'),
    )


async def scene_folders_delete(request):
    runtime = _runtime(request)
    return await call(
        library.delete_scene_folder,
        runtime.paths,
        _work_or_none(runtime, request),
        request.query_params.get('scope'),
        request.path_params['ident'],
        request.query_params.get('revision'),
    )


async def scene_folders_move(request):
    runtime = _runtime(request)
    data = await _body(request)
    work = runtime.works.get(data['work']) if data.get('work') else None
    return await call(
        library.move_scenes,
        runtime.paths,
        work,
        data.get('scope'),
        data.get('folder'),
        data.get('revisions'),
    )


async def library_get(request):
    runtime = _runtime(request)
    work = _work_or_none(runtime, request)
    kind = request.path_params['kind']
    if kind == 'rules':
        return await call(
            lambda: {**library.compose_rules(runtime.paths), 'shot_choices': shots.SHOT_CHOICES}
        )
    return await call(library.items, runtime.paths, work, kind)


async def library_put(request):
    runtime = _runtime(request)
    data = await _body(request)
    work = runtime.works.get(data['work']) if data.get('work') else None
    p = request.path_params
    if p['kind'] == 'rules' and p['ident'] == 'targets':
        return await call(library.save_targets, runtime.paths, data.get('targets'))
    return await call(
        library.save_item,
        runtime.paths,
        work,
        p['kind'],
        data.get('scope', 'global'),
        p['ident'],
        data.get('item'),
        data.get('from_scope'),
        data.get('revision'),
    )


async def library_delete(request):
    runtime = _runtime(request)
    work = _work_or_none(runtime, request)
    p = request.path_params
    scope = request.query_params.get('scope', 'global')
    return await call(
        library.delete_item,
        runtime.paths,
        work,
        p['kind'],
        scope,
        p['ident'],
        request.query_params.get('revision'),
    )


async def library_export(request):
    runtime = _runtime(request)
    work = _work_or_none(runtime, request)
    ids = [i for i in request.query_params.get('ids', '').split(',') if i]
    try:
        doc, name = await run_in_threadpool(
            library_share.export, runtime.paths, work, request.path_params['kind'], ids
        )
    except ValueError as error:
        raise AppError(_as_msg(error), 400) from error
    return Response(
        json.dumps(doc, ensure_ascii=False, indent=2),
        media_type='application/json',
        headers={'Content-Disposition': f'attachment; filename="{name}"'},
    )


async def _library_import(request, fn, *extra):
    runtime = _runtime(request)
    data = await _body(request)
    work = runtime.works.get(data['work']) if data.get('work') else None
    args = (runtime.paths, work, request.path_params['kind'], data.get('file'), data.get('scope', 'global'))
    return await call(fn, *args, *[data.get(name) for name in extra])


async def library_import_preview(request):
    return await _library_import(request, library_share.preview)


async def library_import(request):
    return await _library_import(request, library_share.apply, 'choices', 'revisions')


async def presets_get(request):
    return await call(library.presets, _runtime(request).paths)


async def preset_put(request):
    runtime = _runtime(request)
    return await call(library.save_preset, runtime.paths, request.path_params['ident'], await _body(request))


async def preset_preview(request):
    runtime = _runtime(request)
    return await call(runtime.enqueue_preset_preview, request.path_params['ident'], await _body(request))


async def preset_preview_file(request):
    runtime = _runtime(request)
    ident = request.path_params['ident']
    if not library.ITEM_ID.match(ident) or not library.preview_file(runtime.paths, ident).is_file():
        raise AppError(Msg('server.image.file_missing', 'The file does not exist.'), 404)
    return FileResponse(library.preview_file(runtime.paths, ident), headers={'Cache-Control': 'no-cache'})


async def models_list(request):
    return await call(_runtime(request).model_items)


async def models_lookup(request):
    runtime = _runtime(request)
    data = await _body(request)
    return await call(runtime.model_library.lookup, str(data.get('kind', '')), str(data.get('name', '')))


async def models_preview(request):
    runtime = _runtime(request)
    kind, name = request.query_params.get('kind', ''), request.query_params.get('name', '')
    from ..image.model_info import KINDS

    path = await run_in_threadpool(runtime.model_library.preview_file, kind, name) if kind in KINDS else None
    if path is None:
        raise AppError(Msg('server.image.file_missing', 'The file does not exist.'), 404)
    return FileResponse(path, headers={'Cache-Control': 'max-age=3600'})


def _downloads(request):
    return _runtime(request).model_downloads


async def models_search(request):
    q = request.query_params
    return await call(
        _downloads(request).search,
        q.get('query', ''),
        q.get('kind', ''),
        q.get('base', ''),
        q.get('sort', ''),
        q.get('nsfw') == 'true',
        q.get('cursor', ''),
    )


async def models_read(request):
    data = await _body(request)
    return await call(_downloads(request).read, str(data.get('address', '')))


async def models_downloads(request):
    return await call(_downloads(request).public)


async def models_download_add(request):
    return await call(_downloads(request).add, await _body(request))


async def models_download_act(request):
    p = request.path_params
    return await call(_downloads(request).act, p['jid'], p['action'])


async def models_downloaded(request):
    return await call(_downloads(request).candidates, request.query_params.get('folder', ''))


async def models_inspect(request):
    data = await _body(request)
    return await call(_downloads(request).inspect, str(data.get('path', '')))


async def models_place(request):
    return await call(_downloads(request).place, await _body(request))


async def presets_export(request):
    runtime = _runtime(request)
    ids = [i for i in request.query_params.get('ids', '').split(',') if i]
    try:
        raw, name = await run_in_threadpool(runtime.export_presets, ids)
    except ValueError as error:
        raise AppError(_as_msg(error), 400) from error
    return Response(
        raw, media_type='application/zip', headers={'Content-Disposition': f'attachment; filename="{name}"'}
    )


async def presets_import_preview(request):
    runtime = _runtime(request)
    raw = await request.body()
    return await call(runtime.preview_preset_import, raw)


async def presets_import(request):
    runtime = _runtime(request)
    body = await _body(request)
    return await call(runtime.preset_imports.apply, str(body.get('token', '')), body.get('choices') or {})


async def preset_delete(request):
    runtime = _runtime(request)
    return await call(library.delete_preset, runtime.paths, request.path_params['ident'])


# --- generation queue ----------------------------------------------------------------------------------------------
async def compose_preview(request):
    runtime = _runtime(request)
    work = runtime.works.get(request.path_params['wid'])
    return await call(runtime.preview, work, await _body(request))


async def enqueue(request):
    runtime = _runtime(request)
    work = runtime.works.get(request.path_params['wid'])
    data = await _body(request)
    if runtime.review_wanted() and data.get('review', True) is not False:
        runtime.llm.require_consent(work, 'image_review', data.get('llm'))
    return await call(runtime.enqueue, work, data)


def _optional_work(runtime, request):
    wid = request.path_params.get('wid')
    return runtime.works.get(wid) if wid is not None else None


async def single_enqueue(request):
    runtime = _runtime(request)
    work = _optional_work(runtime, request)
    return await call(runtime.enqueue_single, work, await _body(request))


async def single_runs(request):
    runtime = _runtime(request)
    work = _optional_work(runtime, request)
    return await call(runtime.single_runs, work)


async def reference_status(request):
    return await call(_runtime(request).reference_status, request.query_params.get('family'))


async def reference_assets(request):
    runtime = _runtime(request)
    if request.method != 'POST':
        return await call(reference.list_assets, runtime.paths)
    work = _optional_work(runtime, request)
    return await call(
        reference.store, runtime.paths, work, runtime.gallery, await _body(request, reference.MAX_BODY_BYTES)
    )


async def reference_asset(request):
    runtime = _runtime(request)
    work = _optional_work(runtime, request)
    try:
        assets = reference.asset_root(runtime.paths, work)
        _, target = await run_in_threadpool(reference.data, assets, request.path_params['ident'])
    except ValueError as error:
        raise AppError(_as_msg(error), 404) from error
    return FileResponse(target, headers={'Cache-Control': 'private, max-age=86400'})


async def reference_runs(request):
    runtime = _runtime(request)
    return await call(runtime.single_runs, _optional_work(runtime, request), True)


async def reference_enqueue(request):
    runtime = _runtime(request)
    return await call(runtime.enqueue_reference, _optional_work(runtime, request), await _body(request))


async def reference_emotions_preview(request):
    return await call(reference_emotions.preview, _runtime(request).paths, await _body(request))


async def reference_emotions_enqueue(request):
    return await call(_runtime(request).enqueue_reference_emotions, await _body(request))


async def reference_regenerate(request):
    runtime = _runtime(request)
    return await call(runtime.regenerate_reference, _optional_work(runtime, request), await _body(request))


async def reference_export(request):
    runtime = _runtime(request)
    work = _optional_work(runtime, request)
    try:
        assets = reference.asset_root(runtime.paths, work)
        target, name = await run_in_threadpool(
            reference.export_zip,
            assets,
            work.id if work else None,
            runtime.gallery,
            request.query_params.get('path', ''),
            request.query_params.get('include_reference') == 'true',
        )
    except ValueError as error:
        raise AppError(_as_msg(error), 400) from error
    return FileResponse(
        target,
        media_type='application/zip',
        filename=name,
        background=BackgroundTask(target.unlink, missing_ok=True),
    )


async def standalone_reference_draft(request):
    paths = _runtime(request).paths
    if request.method == 'PUT':
        return await call(reference_draft.save, paths, await _body(request))
    return await call(reference_draft.read, paths)


async def standalone_draft(request):
    paths = _runtime(request).paths
    if request.method == 'PUT':
        return await call(single_draft.save, paths, await _body(request))
    return await call(single_draft.read, paths)


async def queue_get(request):
    runtime = _runtime(request)
    if request.query_params.get('paused_only') == 'true':
        return JSONResponse({'paused': runtime.paused})
    return await call(runtime.public_jobs)


async def queue_action(request):
    runtime = _runtime(request)
    action = request.path_params['action']
    if action == 'pause':
        return await call(runtime.set_paused, True)
    if action == 'resume':
        return await call(runtime.set_paused, False)
    if action == 'cancel-queued':
        return await call(runtime.cancel_queued)
    if action == 'clear-finished':
        return await call(runtime.remove_finished)
    raise AppError(Msg('server.image.unknown_action', 'Unknown action.'), 404)


async def job_action(request):
    runtime = _runtime(request)
    p = request.path_params
    actions = {'cancel': runtime.cancel, 'retry': runtime.retry, 'remove': runtime.remove_finished}
    if p['action'] not in actions:
        raise AppError(Msg('server.image.unknown_action', 'Unknown action.'), 404)
    return await call(actions[p['action']], p['jid'])


async def explorer_capabilities(request):
    return await call(_runtime(request).explorer.capabilities)


async def explorer_sessions(request):
    explorer = _runtime(request).explorer
    if request.method == 'POST':
        return await call(explorer.create, await _body(request))
    return await call(explorer.list)


async def explorer_session(request):
    return await call(_runtime(request).explorer.get, request.path_params['ident'])


async def explorer_action(request):
    explorer = _runtime(request).explorer
    action = request.path_params['action']
    actions = {
        name: getattr(explorer, name)
        for name in ('generate', 'pair', 'vote', 'undo', 'cancel', 'retry', 'preset')
    }
    if action not in actions:
        raise AppError(Msg('server.explorer.unknown_action', 'Unknown exploration action.'), 404)
    return await call(actions[action], request.path_params['ident'], await _body(request))


async def lab_import(request):
    runtime = _runtime(request)
    return await call(runtime.import_lab, await _body(request))


async def lab_enqueue(request):
    runtime = _runtime(request)
    return await call(runtime.enqueue_lab, await _body(request))


async def lab_runs(request):
    return await call(_runtime(request).lab_runs)


async def output_file(request):
    """Files under the output root (generated images and their records). Paths never leave that folder."""
    root = Path(_runtime(request).paths.output).resolve()
    target = (root / request.path_params['path']).resolve()
    if not target.is_relative_to(root) or not target.is_file():
        raise AppError(Msg('server.image.file_missing', 'The file does not exist.'), 404)
    return FileResponse(target)


async def tags_complete(request):
    runtime = _runtime(request)
    return await call(runtime.tags.complete, request.query_params.get('q', ''), 15)


async def tags_check(request):
    runtime = _runtime(request)
    return await call(runtime.tags.check, (await _body(request)).get('tags') or [])


# --- gallery and review ---------------------------------------------------------------------------------------------
async def gallery_list(request):
    runtime = _runtime(request)
    params = dict(request.query_params)
    if not params.get('scene_folder'):
        return await call(runtime.reviews.list, params)

    def listed():
        works = {work.id: work for work in runtime.works.all()}
        cache = {}

        def scene_folder_of(item):
            work_id = item.get('work_id') or ''
            if work_id not in cache:
                cache[work_id] = library.items(runtime.paths, works.get(work_id), 'expressions')
            return str((cache[work_id].get(item.get('expression_id')) or {}).get('folder') or '')

        return runtime.reviews.list(params, scene_folder_of=scene_folder_of)

    return await call(listed)


async def gallery_tree(request):
    runtime = _runtime(request)

    def named_tree():
        tree = runtime.gallery.tree(request.query_params.get('library_work'))
        works = {work.doc().get('id'): work for work in runtime.works.all()}
        for branch in tree['works']:
            work = works.get(branch['id'])
            if work is None:
                continue
            branch['name'] = work.name
            characters = {design['id']: design['name'] for design in _designs(work)}
            for character in branch['characters']:
                character['name'] = characters.get(character['id'], '')
        return tree

    return await call(named_tree)


async def gallery_detail(request):
    runtime = _runtime(request)
    return await call(runtime.reviews.detail, request.query_params.get('path', ''))


async def gallery_thumbnail(request):
    runtime = _runtime(request)
    try:
        data = await run_in_threadpool(runtime.gallery.thumbnail, request.query_params.get('path', ''))
    except (ValueError, OSError) as error:
        raise AppError(Msg('server.image.file_missing', 'The file does not exist.'), 404) from error
    return Response(data, media_type='image/webp', headers={'Cache-Control': 'private, max-age=86400'})


async def gallery_review(request):
    runtime = _runtime(request)
    return await call(runtime.reviews.review, await _body(request))


async def gallery_regenerate(request):
    runtime = _runtime(request)
    data = await _body(request)
    return await call(runtime.rounds.regenerate, data.get('items'), data.get('review'))


async def gallery_export_plan(request):
    runtime = _runtime(request)
    return await call(runtime.reviews.plan_export, (await _body(request)).get('filters'))


async def gallery_export(request):
    runtime = _runtime(request)
    data = await _body(request)
    try:
        target, name = await run_in_threadpool(runtime.reviews.export_zip, data)
    except ValueError as error:
        raise AppError(_as_msg(error), 400) from error
    return FileResponse(
        target,
        media_type='application/zip',
        filename=name,
        background=BackgroundTask(lambda: Path(target).unlink(missing_ok=True)),
    )


async def gallery_delete(request):
    runtime = _runtime(request)
    return await call(runtime.trash.delete, (await _body(request)).get('paths'))


async def trash_list(request):
    return await call(_runtime(request).trash.list)


async def trash_action(request):
    runtime = _runtime(request)
    action = request.path_params['action']
    ids = (await _body(request)).get('ids')
    if action == 'restore':
        s = request.app.state.app
        with s.admission.exclusive(s.busy_work):
            entries = [e for e in runtime.trash._entries() if e['id'] in (ids or [])]
            folders = {runtime.gallery.safe_path(e['path']).parent for e in entries}
            before = {folder: set(folder.iterdir()) if folder.is_dir() else set() for folder in folders}
            checkpoint = FileCheckpoint(
                s.paths, [runtime.trash.index_path, *(runtime.trash.folder / e['id'] for e in entries)]
            )
            try:
                result = await call(runtime.trash.restore, ids)
                await run_in_threadpool(migrate_runtime_guarded, s)
            except BaseException:
                s.admission.seal()
                for folder, existing in before.items():
                    for path in (set(folder.iterdir()) if folder.is_dir() else set()) - existing:
                        if path.is_file():
                            path.unlink()
                checkpoint.rollback()
                await run_in_threadpool(migrate_runtime, s.image)
                s.admission.unseal()
                raise
            finally:
                if not s.admission.quarantined:
                    checkpoint.close()
        return result
    if action == 'purge':
        return await call(runtime.trash.purge, ids)
    raise AppError(Msg('server.image.unknown_action', 'Unknown action.'), 404)


async def installs_get(request):
    return await call(_runtime(request).installs.status)


async def installs_action(request):
    runtime = _runtime(request)
    action = request.path_params['action']
    if action == 'cancel':
        return await call(runtime.installs.cancel)
    if action == 'restart-comfy':
        return await call(runtime.installs.restart_comfy)
    return await call(runtime.installs.start, action, await _body(request))


async def review_settings_get(request):
    return await call(_runtime(request).rounds.public_settings)


async def review_settings_put(request):
    runtime = _runtime(request)
    return await call(runtime.rounds.save_settings, await _body(request))


async def review_rounds(request):
    return await call(_runtime(request).rounds.public)


async def review_rounds_action(request):
    runtime = _runtime(request)
    action = request.path_params['action']
    if action == 'dismiss':
        return await call(runtime.rounds.dismiss)
    if action == 'retry':
        return await call(runtime.rounds.retry, (await _body(request)).get('ids'))
    raise AppError(Msg('server.image.unknown_action', 'Unknown action.'), 404)


def _designs(work):
    """Character items with their image design summary (outfits, trigger), in tree order."""
    from ..image.util import read_json

    out = []
    for item in work.index():
        cid = item['meta'].get('id')
        if item['kind'] != 'character' or not cid or not item['meta'].get('enabled', True):
            continue
        design = read_json(work.app / 'image' / 'characters' / cid / 'design.json') or {}
        out.append(
            {
                'id': cid,
                'name': item['name'],
                'path': item['path'],
                'has_design': bool(design),
                'trigger': design.get('trigger'),
                'default_outfit': design.get('default_outfit'),
                'outfits': [
                    # The deployment code lines up the same outfit across characters on the generate screen (#208).
                    {'id': k, 'name': v.get('name', k), 'code': str(v.get('code') or '')}
                    for k, v in (design.get('outfits') or {}).items()
                ],
            }
        )
    return out


async def image_board(request):
    from ..image import board

    runtime = _runtime(request)
    return await call(board.board, runtime, runtime.works.get(request.path_params['wid']))


async def image_board_exclude(request):
    from ..image import board

    runtime = _runtime(request)
    work = runtime.works.get(request.path_params['wid'])
    data = await _body(request)

    def run():
        board.set_excluded(
            work, data.get('character_id'), data.get('combos'), bool(data.get('excluded', True))
        )
        return board.board(runtime, work)

    return await call(run)


async def designs(request):
    runtime = _runtime(request)
    return await call(_designs, runtime.works.get(request.path_params['wid']))


async def content_status(request):
    return await call(_runtime(request).default_content.status)


async def content_catalog(request):
    return await call(_runtime(request).default_content.catalog)


async def content_preview(request):
    return await call(_runtime(request).default_content.preview, (await _body(request)).get('id'))


async def content_apply(request):
    data = await _body(request)
    return await call(_runtime(request).default_content.apply, data.get('token'), data.get('choices'))


async def content_preview_image(request):
    try:
        raw = await run_in_threadpool(
            _runtime(request).default_content.preview_image,
            request.path_params['token'],
            request.path_params['ident'],
        )
    except ValueError:
        raw = None
    return (
        Response(raw, media_type='image/webp', headers={'Cache-Control': 'private, no-store'})
        if raw
        else Response(status_code=404)
    )


async def preset_resources(request):
    manager = _runtime(request).preset_models
    data = await _body(request)
    action = request.path_params['action']
    if action == 'check':
        return await call(manager.check, data.get('ids'))
    if action == 'status':
        return await call(manager.status, data.get('token'))
    if action == 'download':
        return await call(manager.download, data.get('token'), data.get('selected'))
    if action == 'link':
        return await call(manager.link, data.get('token'), data.get('id'), data.get('kind'), data.get('name'))
    raise AppError(Msg('server.image.unknown_action', 'Unknown action.'), 404)


def routes():
    p = '/api/image'
    return [
        Route(f'{p}/content/status', content_status),
        Route(f'{p}/content/catalog', content_catalog),
        Route(f'{p}/content/preview', content_preview, methods=['POST']),
        Route(f'{p}/content/import', content_apply, methods=['POST']),
        Route(f'{p}/content/preview/{{token}}/{{ident}}.webp', content_preview_image),
        Route(f'{p}/inspect', inspect_external_image, methods=['POST']),
        Route(f'{p}/connection', connection_get),
        Route(f'{p}/connection', connection_put, methods=['PUT']),
        Route(f'{p}/connection/control', connection_control, methods=['POST']),
        Route(f'{p}/locate', locate),
        Route(f'{p}/catalog', catalog),
        Route(f'{p}/models/family', model_family, methods=['PUT']),
        Route(f'{p}/models/list', models_list),
        Route(f'{p}/models/lookup', models_lookup, methods=['POST']),
        Route(f'{p}/models/preview', models_preview),
        Route(f'{p}/models/read', models_read, methods=['POST']),
        Route(f'{p}/models/search', models_search),
        Route(f'{p}/models/downloads', models_downloads),
        Route(f'{p}/models/downloads', models_download_add, methods=['POST']),
        Route(f'{p}/models/downloads/{{jid}}/{{action}}', models_download_act, methods=['POST']),
        Route(f'{p}/models/downloaded', models_downloaded),
        Route(f'{p}/models/downloaded/inspect', models_inspect, methods=['POST']),
        Route(f'{p}/models/downloaded/place', models_place, methods=['POST']),
        Route(f'{p}/gpu', gpu_status),
        Route(f'{p}/gpu/reserve', gpu_reserve, methods=['POST']),
        Route(f'{p}/gpu/release', gpu_release, methods=['POST']),
        Route(f'{p}/deploy/targets', deploy_targets_get),
        Route(f'{p}/deploy/targets', deploy_targets_put, methods=['PUT']),
        Route(f'{p}/deploy/targets/{{target}}/check', deploy_target_check, methods=['POST']),
        Route(f'{p}/deploy/plan', deploy_plan, methods=['POST']),
        Route(f'{p}/deploy/upload', deploy_upload, methods=['POST']),
        Route(f'{p}/deploy/runs/{{run}}', deploy_run),
        Route('/api/works/{wid}/image/deploy/history', deploy_history),
        Route(f'{p}/deploy/runs/{{run}}/cancel', deploy_cancel, methods=['POST']),
        Route(f'{p}/services', image_services_get),
        Route(f'{p}/services', image_services_put, methods=['PUT']),
        Route(f'{p}/services/{{service}}/info', image_service_info),
        Route(f'{p}/services/{{service}}/account', image_service_account),
        Route(f'{p}/settings/{{section}}', settings_get),
        Route(f'{p}/settings/{{section}}', settings_put, methods=['PUT']),
        Route(f'{p}/tags/complete', tags_complete),
        Route(f'{p}/tags/check', tags_check, methods=['POST']),
        Route(f'{p}/library-share/{{kind}}/export', library_export),
        Route(f'{p}/library-share/{{kind}}/preview', library_import_preview, methods=['POST']),
        Route(f'{p}/library-share/{{kind}}/import', library_import, methods=['POST']),
        Route(f'{p}/scene-folders', scene_folders_get),
        Route(f'{p}/scene-folders', scene_folders_put, methods=['PUT']),
        Route(f'{p}/scene-folders/move', scene_folders_move, methods=['PUT']),
        Route(f'{p}/scene-folders/{{ident}}', scene_folders_delete, methods=['DELETE']),
        Route(f'{p}/library/{{kind}}', library_get),
        Route(f'{p}/library/{{kind}}/{{ident}}', library_put, methods=['PUT']),
        Route(f'{p}/library/{{kind}}/{{ident}}', library_delete, methods=['DELETE']),
        Route(f'{p}/presets', presets_get),
        # Sharing (#169) before the per-preset routes, so "export" and "import" are not read as ids.
        Route(f'{p}/presets/resources/{{action}}', preset_resources, methods=['POST']),
        Route(f'{p}/presets/export', presets_export),
        Route(f'{p}/presets/import/preview', presets_import_preview, methods=['POST']),
        Route(f'{p}/presets/import', presets_import, methods=['POST']),
        Route(f'{p}/presets/{{ident}}', preset_put, methods=['PUT']),
        Route(f'{p}/presets/{{ident}}', preset_delete, methods=['DELETE']),
        Route(f'{p}/presets/{{ident}}/preview', preset_preview, methods=['POST']),
        Route(f'{p}/presets/{{ident}}/preview.webp', preset_preview_file),
        Route(f'{p}/queue', queue_get),
        Route(f'{p}/queue/{{action}}', queue_action, methods=['POST']),
        Route(f'{p}/jobs/{{jid}}/{{action}}', job_action, methods=['POST']),
        Route(f'{p}/explorer/capabilities', explorer_capabilities),
        Route(f'{p}/explorer/sessions', explorer_sessions, methods=['GET', 'POST']),
        Route(f'{p}/explorer/sessions/{{ident}}', explorer_session),
        Route(f'{p}/explorer/sessions/{{ident}}/{{action}}', explorer_action, methods=['POST']),
        Route(f'{p}/lab', lab_enqueue, methods=['POST']),
        Route(f'{p}/lab/runs', lab_runs),
        Route(f'{p}/lab/import', lab_import, methods=['POST']),
        Route(f'{p}/files/{{path:path}}', output_file),
        Route(f'{p}/gallery', gallery_list),
        Route(f'{p}/gallery/tree', gallery_tree),
        Route(f'{p}/gallery/detail', gallery_detail),
        Route(f'{p}/gallery/thumbnail', gallery_thumbnail),
        Route(f'{p}/gallery/review', gallery_review, methods=['POST']),
        Route(f'{p}/gallery/regenerate', gallery_regenerate, methods=['POST']),
        Route(f'{p}/gallery/export/plan', gallery_export_plan, methods=['POST']),
        Route(f'{p}/gallery/export', gallery_export, methods=['POST']),
        Route(f'{p}/gallery/delete', gallery_delete, methods=['POST']),
        Route(f'{p}/trash', trash_list),
        Route(f'{p}/installs', installs_get),
        Route(f'{p}/installs/{{action}}', installs_action, methods=['POST']),
        Route(f'{p}/trash/{{action}}', trash_action, methods=['POST']),
        Route(f'{p}/review/settings', review_settings_get),
        Route(f'{p}/review/settings', review_settings_put, methods=['PUT']),
        Route(f'{p}/review/rounds', review_rounds),
        Route(f'{p}/review/rounds/{{action}}', review_rounds_action, methods=['POST']),
        Route('/api/works/{wid}/image/designs', designs),
        Route('/api/works/{wid}/image/board', image_board),
        Route('/api/works/{wid}/image/deploy', work_deploy_get),
        Route('/api/works/{wid}/image/deploy', work_deploy_put, methods=['PUT']),
        Route('/api/works/{wid}/image/board/exclude', image_board_exclude, methods=['PUT']),
        Route('/api/works/{wid}/image/compose', compose_preview, methods=['POST']),
        Route('/api/image/single', single_enqueue, methods=['POST']),
        Route('/api/image/single/draft', standalone_draft, methods=['GET', 'PUT']),
        Route('/api/image/single/runs', single_runs, methods=['GET']),
        Route('/api/works/{wid}/image/single', single_enqueue, methods=['POST']),
        Route('/api/works/{wid}/image/single/runs', single_runs),
        Route(f'{p}/reference/status', reference_status),
        Route(f'{p}/reference/draft', standalone_reference_draft, methods=['GET', 'PUT']),
        Route(f'{p}/reference/assets', reference_assets, methods=['GET', 'POST']),
        Route(f'{p}/reference/assets/{{ident}}', reference_asset),
        Route(f'{p}/reference/runs', reference_runs),
        Route(f'{p}/reference/queue', reference_enqueue, methods=['POST']),
        Route(f'{p}/reference/emotions/preview', reference_emotions_preview, methods=['POST']),
        Route(f'{p}/reference/emotions/queue', reference_emotions_enqueue, methods=['POST']),
        Route(f'{p}/reference/regenerate', reference_regenerate, methods=['POST']),
        Route(f'{p}/reference/export', reference_export),
        Route('/api/works/{wid}/image/reference/assets', reference_assets, methods=['POST']),
        Route('/api/works/{wid}/image/reference/assets/{ident}', reference_asset),
        Route('/api/works/{wid}/image/reference/runs', reference_runs),
        Route('/api/works/{wid}/image/reference/queue', reference_enqueue, methods=['POST']),
        Route('/api/works/{wid}/image/reference/regenerate', reference_regenerate, methods=['POST']),
        Route('/api/works/{wid}/image/reference/export', reference_export),
        Route('/api/works/{wid}/image/jobs', enqueue, methods=['POST']),
    ]
