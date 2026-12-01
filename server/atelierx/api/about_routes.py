"""Help menu: about, licences, opening in the browser and the update check."""

import time
import webbrowser
from secrets import compare_digest

from starlette.responses import Response
from starlette.routing import Route

from ..core import about
from ..core.i18n import AppError, Msg
from .common import body, ok, st


async def about_get(request):
    return ok({**about.info(st(request).paths), 'desktop': st(request).desktop})


async def open_in_browser(request):
    if not st(request).desktop:
        raise AppError(
            Msg('server.about.not_desktop', 'Only the desktop window can open the app in a browser.'), 400
        )
    webbrowser.open(str(request.base_url))
    return ok({'url': str(request.base_url)})


async def about_notices(request):
    return Response(about.notices(st(request).paths), media_type='text/plain; charset=utf-8')


async def update_check(request):
    return ok(await st(request).update_notices.check(manual=True))


async def update_check_status(request):
    state = st(request)
    return ok(state.update_notices.status(state.settings.load().get('update_check_on_start', False)))


async def update_notice_begin(request):
    current = about.info(st(request).paths)['version']
    return ok(st(request).update_notices.begin(int(time.time() * 1000), current))


async def update_notice_record(request):
    value = await body(request)
    if (
        not isinstance(value, dict)
        or not isinstance(value.get('current'), str)
        or not isinstance(value.get('latest'), str)
        or not isinstance(value.get('newer'), bool)
    ):
        raise AppError(Msg('server.request.invalid_json', 'Invalid update notice result.'), 400)
    return ok(st(request).update_notices.record({k: value[k] for k in ('current', 'latest', 'newer')}))


async def update_notice_consume(request):
    return ok({'notice': st(request).update_notices.consume()})


async def update_notice_claim_result(request):
    value = await body(request)
    key = value.get('key') if isinstance(value, dict) else None
    if not isinstance(key, str) or len(key) > 300:
        raise AppError(Msg('server.request.invalid_json', 'Invalid update notice result.'), 400)
    return ok({'claimed': st(request).update_notices.claim_result(key)})


async def update_status(request):
    return ok(st(request).updater.status())


async def update_start(request):
    value = await body(request)
    backup = value.get('backup', True) if isinstance(value, dict) else None
    if not isinstance(backup, bool):
        raise AppError(
            Msg(
                'server.update.invalid_backup',
                'Choose whether to back up settings and works before updating.',
            ),
            400,
        )
    return ok(st(request).updater.start(backup=backup))


async def update_apply(request):
    state = st(request)
    if state.update_restart_token is not None:
        value = await body(request)
        token = value.get('desktop_token') if isinstance(value, dict) else None
        if not isinstance(token, str) or not token.isascii() or not compare_digest(token, state.update_restart_token):
            raise AppError(
                Msg('server.update.desktop_required', 'Finish installing the update in the AtelierX desktop window.'),
                403,
            )
    return ok(state.updater.apply())


async def update_forget(request):
    st(request).updater.forget_result()
    return ok()


def routes():
    return [
        Route('/api/about', about_get),
        Route('/api/about/notices', about_notices),
        Route('/api/update-check', update_check),
        Route('/api/update/check-status', update_check_status),
        Route('/api/update/notice/begin', update_notice_begin, methods=['POST']),
        Route('/api/update/notice/result', update_notice_record, methods=['POST']),
        Route('/api/update/notice/consume', update_notice_consume, methods=['POST']),
        Route('/api/update/notice/claim-result', update_notice_claim_result, methods=['POST']),
        Route('/api/update/status', update_status),
        Route('/api/update/start', update_start, methods=['POST']),
        Route('/api/update/apply', update_apply, methods=['POST']),
        Route('/api/update/forget', update_forget, methods=['POST']),
        Route('/api/open-in-browser', open_in_browser, methods=['POST']),
    ]
