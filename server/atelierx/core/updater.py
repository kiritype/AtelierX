"""Prepare an in-app update (#48) by checking the release SHA256 and optionally backing up user data.

A script swaps the program files after the app closes and starts the new version.

Only the packaged app updates itself. The program files are the top-level entries of the release ZIP's ``AtelierX/``
folder (the executable, ``_internal``, the manual, notices …); the user data folders beside them (config, state, data,
output) are never touched. Replaced entries stay in a unique update backup directory until the new version starts
and loads its window. Background cleanup then removes only the journaled update files; a failed swap can still
be rolled back without colliding with user files.
"""

import asyncio
import base64
import hashlib
import logging
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import zipfile
from contextlib import closing
from datetime import datetime
from pathlib import Path, PurePosixPath

import httpx

from .. import __version__
from .about import LATEST_URL, version_key
from .admission import Admission
from .fsutil import read_json, write_json
from .i18n import AppError, Msg
from .update_cleanup import UpdateCleanup, stage_cleanup

logger = logging.getLogger(__name__)

USER_DATA = ('config', 'state', 'data', 'output')
ASSET = re.compile(r'^AtelierX-(\d+\.\d+\.\d+)-windows-x64\.zip$')
TIMEOUT = httpx.Timeout(connect=10, read=120, write=30, pool=10)
BACKUP_DATABASES = ('data/image/batches/batches.sqlite3', 'data/image/tools/tools.sqlite3')
DATABASE_SIDECARS = {
    f'{database}{suffix}' for database in BACKUP_DATABASES for suffix in ('-wal', '-shm', '-journal')
}

SCRIPT = r"""param([string]$Params, [switch]$NoStart)
# AtelierX in-app update: swap the program files once the app has closed, then start the new version.
# What to swap comes from params.json beside this script, so no path has to survive command-line quoting.
$ErrorActionPreference = 'Stop'
if (-not $Params) { $Params = Join-Path $PSScriptRoot 'params.json' }
$p = [System.IO.File]::ReadAllText($Params) | ConvertFrom-Json
$AppPid = [int]$p.app_pid; $Root = [string]$p.root; $New = [string]$p.new; $Result = [string]$p.result
$keep = @('config', 'state', 'data', 'output')
function Write-Result([string]$State, [string]$Detail) {
  $json = @{ state = $State; detail = $Detail; at = (Get-Date).ToString('o'); backup_id = $backupId } | ConvertTo-Json -Compress
  [System.IO.File]::WriteAllText($Result, $json)
}
function Move-Entry([string]$Source, [string]$Destination) {
  if ([System.IO.Directory]::Exists($Source)) {
    [System.IO.Directory]::Move($Source, $Destination)
  } else {
    [System.IO.File]::Move($Source, $Destination)
  }
}
try { Wait-Process -Id $AppPid -Timeout 120 -ErrorAction SilentlyContinue } catch {}
Start-Sleep -Milliseconds 700
$names = @(Get-ChildItem -LiteralPath $New | ForEach-Object { $_.Name } | Where-Object { $keep -notcontains $_ })
$moved = @(); $placed = @()
try {
  $backupRoot = Join-Path (Split-Path -Path $Result -Parent) 'backups'
  New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
  do {
    $backupId = [Guid]::NewGuid().ToString('N')
    $backupDir = Join-Path $backupRoot $backupId
  } while (Test-Path -LiteralPath $backupDir)
  New-Item -ItemType Directory -Path $backupDir | Out-Null
  foreach ($n in $names) {
    $target = Join-Path $Root $n
    if (Test-Path -LiteralPath $target) {
      Move-Entry $target (Join-Path $backupDir $n)
      $moved += $n
    }
  }
  foreach ($n in $names) {
    Move-Entry (Join-Path $New $n) (Join-Path $Root $n)
    $placed += $n
  }
  Write-Result 'ok' ''
} catch {
  $err = $_.Exception.Message
  foreach ($n in $placed) { Remove-Item -LiteralPath (Join-Path $Root $n) -Recurse -Force -ErrorAction SilentlyContinue }
  foreach ($n in $moved) {
    $target = Join-Path $Root $n
    if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force -ErrorAction SilentlyContinue }
    try { Move-Entry (Join-Path $backupDir $n) $target } catch {}
  }
  if ($backupDir) { try { [System.IO.Directory]::Delete($backupDir) } catch {} }
  Write-Result 'failed' $err
}
if (-not $NoStart) { Start-Process -FilePath (Join-Path $Root 'AtelierX.exe') -WorkingDirectory $Root }
"""


def _sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


class Updater:
    def __init__(self, paths, busy=list, admission=None):
        self.paths = paths
        self.folder = Path(paths.state) / 'update'
        self.admission = admission or Admission()
        self.busy = busy  # names of work in progress that an update would cut off
        self.lock = threading.Lock()
        self.state = {'state': 'idle'}
        self.transport = None  # tests answer HTTP with httpx.MockTransport
        # The release to update to; a test of the packaged app points this at a local copy.
        self.release_url = os.environ.get('ATELIERX_UPDATE_RELEASE_URL') or LATEST_URL
        self.exit_app = None  # set by the desktop launcher: closes the window (or stops the headless server)
        self.task = None
        self.cleanup = UpdateCleanup(paths)

    # --- status -----------------------------------------------------------------------------------------------------
    def packaged(self):
        return (
            bool(getattr(sys, 'frozen', False)) and (Path(self.paths.root) / 'BUILD-MANIFEST.json').is_file()
        )

    def status(self):
        with self.lock:
            out = dict(self.state)
        out['packaged'] = self.packaged()
        out['current'] = __version__
        out['cleanup'] = self.cleanup.status()
        result = read_json(self.folder / 'result.json')
        if result:
            out['last_result'] = result
        return out

    def _set(self, **values):
        with self.lock:
            self.state = values

    def forget_result(self):
        (self.folder / 'result.json').unlink(missing_ok=True)

    # --- download and check -----------------------------------------------------------------------------------------
    def start(self, *, backup=True):
        """Begin preparing the update in the background; the screen follows ``status``."""
        if not self.packaged():
            raise AppError(Msg('server.update.not_packaged', 'Only the packaged app updates itself.'), 400)
        if (self.folder / 'pending.json').exists():
            raise AppError(
                Msg(
                    'server.update.cleanup_pending',
                    'Restart the app to finish preparing old update files for cleanup.',
                ),
                409,
            )
        busy = self.busy()
        if busy:
            raise AppError(
                Msg(
                    'server.update.busy',
                    'Finish or stop first: {what}.',
                    what=', '.join(str(b) for b in busy),
                ),
                409,
            )
        with self.lock:
            if self.state.get('state') in (
                'checking',
                'downloading',
                'verifying',
                'extracting',
                'backing_up',
            ):
                raise AppError(Msg('server.update.running', 'The update is already being prepared.'), 409)
            self.state = {'state': 'checking'}
        self.task = asyncio.get_running_loop().create_task(self._prepare_safely(backup=backup))
        return self.status()

    async def _prepare_safely(self, *, backup):
        try:
            await self.prepare(backup=backup)
        except AppError as error:
            self._set(state='failed', error=error.msg.as_dict())
        except Exception as error:  # noqa: BLE001 - reported on the screen, the app keeps running
            self._set(
                state='failed',
                error=Msg(
                    'server.update.failed', 'The update could not be prepared: {error}', error=str(error)
                ).as_dict(),
            )

    async def prepare(self, *, backup=True):
        async with httpx.AsyncClient(
            timeout=TIMEOUT, follow_redirects=True, transport=self.transport
        ) as client:
            release = await self._release(client)
            tag = release.get('tag_name') or ''
            if (version_key(tag) or (0, 0, 0)) <= (version_key(__version__) or (0, 0, 0)):
                raise AppError(Msg('server.update.none', 'This is the latest version.'), 400)
            assets = {a.get('name'): a for a in release.get('assets') or []}
            zip_asset = next((a for name, a in assets.items() if ASSET.match(str(name or ''))), None)
            sha_asset = assets.get(f'{zip_asset["name"]}.sha256') if zip_asset else None
            if not zip_asset or not sha_asset:
                raise AppError(
                    Msg('server.update.no_asset', 'The release has no Windows package with its SHA256.'), 502
                )
            expected = (
                (await self._get(client, sha_asset['browser_download_url'])).text.split()[0].strip().lower()
            )
            if not re.fullmatch(r'[0-9a-f]{64}', expected):
                raise AppError(
                    Msg('server.update.no_asset', 'The release has no Windows package with its SHA256.'), 502
                )
            if self.folder.exists():
                shutil.rmtree(self.folder / 'new', ignore_errors=True)
            self.folder.mkdir(parents=True, exist_ok=True)
            target = self.folder / zip_asset['name']
            total = int(zip_asset.get('size') or 0)
            self._set(state='downloading', version=tag, received=0, total=total)
            received = 0
            async with client.stream('GET', zip_asset['browser_download_url']) as response:
                if response.status_code >= 400:
                    raise AppError(
                        Msg(
                            'server.update.download',
                            'The download failed (HTTP {status}).',
                            status=response.status_code,
                        ),
                        502,
                    )
                with target.open('wb') as out:
                    async for chunk in response.aiter_bytes(1024 * 256):
                        out.write(chunk)
                        received += len(chunk)
                        self._set(state='downloading', version=tag, received=received, total=total)
        self._set(state='verifying', version=tag)
        actual = await asyncio.to_thread(_sha256, target)
        if actual != expected:
            target.unlink(missing_ok=True)
            raise AppError(
                Msg(
                    'server.update.mismatch',
                    'The download does not match the published SHA256, so it was not used.',
                ),
                502,
            )
        self._set(state='extracting', version=tag)
        await asyncio.to_thread(self._extract, target)
        ready = {'state': 'ready', 'version': tag}
        if backup:
            self._set(state='backing_up', version=tag)
            archive = await asyncio.to_thread(self._backup, tag)
            ready['backup'] = archive.name
        self._set(**ready)

    async def _release(self, client):
        response = await self._get(client, self.release_url, json=True)
        return response.json()

    async def _get(self, client, url, json=False):
        headers = {'User-Agent': f'AtelierX/{__version__}'}
        if json:
            headers['Accept'] = 'application/vnd.github+json'
        try:
            response = await client.get(url, headers=headers)
        except httpx.HTTPError as exc:
            raise AppError(
                Msg('server.about.update_unreachable', 'Could not reach GitHub to check for updates.'), 502
            ) from exc
        if response.status_code >= 400:
            raise AppError(
                Msg(
                    'server.update.download',
                    'The download failed (HTTP {status}).',
                    status=response.status_code,
                ),
                502,
            )
        return response

    def _extract(self, archive_path):
        new = self.folder / 'new'
        shutil.rmtree(new, ignore_errors=True)
        with zipfile.ZipFile(archive_path) as archive:
            for name in archive.namelist():
                if name.endswith('/'):
                    continue
                parts = PurePosixPath(name).parts
                if (
                    '\\' in name
                    or ':' in name
                    or name.startswith('/')
                    or not parts
                    or parts[0] != 'AtelierX'
                    or any(p in ('', '.', '..') for p in parts)
                ):
                    raise AppError(
                        Msg(
                            'server.update.bad_package', 'The downloaded package is not laid out as expected.'
                        ),
                        502,
                    )
                if len(parts) > 1 and parts[1] in USER_DATA:
                    continue  # a package never brings user data
                target = new.joinpath(*parts)
                target.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(name) as source, target.open('wb') as out:
                    shutil.copyfileobj(source, out, 1024 * 1024)
        program = new / 'AtelierX'
        if not (program / 'AtelierX.exe').is_file() or not (program / '_internal').is_dir():
            raise AppError(
                Msg('server.update.bad_package', 'The downloaded package is not laid out as expected.'), 502
            )

    def _backup_files(self):
        root = Path(self.paths.root)
        state = root / 'state'
        skipped = {
            state: {'update', 'packages', 'webview', 'logs'},
            state / 'deploy': {'webp'},
            state / 'image': {'thumbnails'},
        }
        for name in ('config', 'data', 'state'):
            for current, directories, files in os.walk(root / name):
                folder = Path(current)
                if ignored := skipped.get(folder):
                    directories[:] = [d for d in directories if d not in ignored]
                for filename in files:
                    path = folder / filename
                    if filename != 'desktop.lock' and path.is_file():
                        yield path

    def _backup(self, tag):
        root = Path(self.paths.root)
        stamp = datetime.now().astimezone().strftime('%Y%m%d-%H%M%S')
        target = self.folder / f'backup-before-{tag}-{stamp}.zip'
        with tempfile.TemporaryDirectory(dir=self.folder) as temporary:
            scratch = Path(temporary)
            staged = scratch / target.name
            with zipfile.ZipFile(
                staged, 'w', zipfile.ZIP_DEFLATED, compresslevel=1, allowZip64=True
            ) as archive:
                for path in self._backup_files():
                    relative = path.relative_to(root).as_posix()
                    if relative in DATABASE_SIDECARS:
                        continue
                    if relative in BACKUP_DATABASES:
                        snapshot = scratch / path.name
                        # SQLite holds a consistent read snapshot, including committed WAL updates.
                        with (
                            closing(
                                sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True)
                            ) as source,
                            closing(sqlite3.connect(snapshot)) as copy,
                        ):
                            source.backup(copy)
                            copy.execute('PRAGMA journal_mode=DELETE')
                        path = snapshot
                    stored = path.suffix.lower() in {
                        '.png',
                        '.jpg',
                        '.jpeg',
                        '.webp',
                        '.zip',
                        '.gz',
                        '.7z',
                        '.mp4',
                    }
                    archive.write(
                        path, relative, compress_type=zipfile.ZIP_STORED if stored else zipfile.ZIP_DEFLATED
                    )
            staged.replace(target)
        return target

    # --- swap -------------------------------------------------------------------------------------------------------
    def script_path(self):
        return self.folder / 'apply.ps1'

    def write_script(self):
        path = self.script_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        # PowerShell 5.1 reads a script without a byte order mark in the system code page.
        path.write_text(SCRIPT, encoding='utf-8-sig')
        return path

    def apply(self):
        with self.admission.stop(self.busy):
            return self._apply()

    def _apply(self):
        with self.lock:
            if self.state.get('state') != 'ready':
                raise AppError(Msg('server.update.not_ready', 'Prepare the update first.'), 409)
            version = self.state.get('version')
        if not self.packaged():
            raise AppError(Msg('server.update.not_packaged', 'Only the packaged app updates itself.'), 400)
        script = self.write_script()
        (self.folder / 'result.json').unlink(missing_ok=True)
        write_json(self.folder / 'pending.json', {'version': version, 'from': __version__})
        write_json(
            self.folder / 'params.json',
            {
                'app_pid': os.getpid(),
                'root': str(Path(self.paths.root)),
                'new': str(self.folder / 'new' / 'AtelierX'),
                'result': str(self.folder / 'result.json'),
            },
        )
        launch(script)
        self._set(state='restarting', version=version)
        if self.exit_app:
            threading.Timer(0.8, self.exit_app).start()
        return self.status()


def launch(script):
    """Start the swap script through ``Start-Process`` so it outlives this app even where a launcher ends the app's own
    children with it. The command is passed encoded, so the path needs no quoting rules."""
    path = str(script).replace("'", "''")
    command = (
        "Start-Process -FilePath 'powershell' -WindowStyle Hidden -ArgumentList "
        f"('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"' + '{path}' + '\"')"
    )
    encoded = base64.b64encode(command.encode('utf-16-le')).decode('ascii')
    flags = subprocess.CREATE_NO_WINDOW if sys.platform == 'win32' else 0
    return subprocess.Popen(
        ['powershell', '-NoProfile', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
        creationflags=flags,
        close_fds=True,
    )


def finish_update(paths):
    """Record the result and detach temporary entries, without recursively deleting before startup."""
    folder = Path(paths.state) / 'update'
    pending = read_json(folder / 'pending.json')
    if not pending:
        return None
    result = read_json(folder / 'result.json') or pending.get('result') or {}
    if result.get('state') == 'ok':
        try:
            stage_cleanup(folder, pending, result)
        except (OSError, ValueError, TypeError, KeyError):
            logger.warning('Will retry staging update cleanup on next start', exc_info=True)
            return result
    write_json(
        folder / 'result.json', {**result, 'version': pending.get('version'), 'from': pending.get('from')}
    )
    (folder / 'pending.json').unlink(missing_ok=True)
    return result
