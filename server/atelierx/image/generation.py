"""Image generation (20-generation): composing and queueing images, and the worker that runs queued jobs.

The queue itself is ``JobQueue`` (job_queue.py) and where a job is made is its generation service (services.py).
The worker runs one job at a time in a daemon thread: it takes the GPU's turn for a local service, waits until the
service is free, sends the job, checks on it, and saves the image as PNG (with the service's request) plus a JSON
sidecar. A failure pauses the queue so a broken setting does not burn through every job.
"""

import copy
import io
import json
import logging
import secrets
import time
import uuid
from urllib.parse import quote, unquote

from PIL import Image, PngImagePlugin

from ..core import revisions
from ..core.i18n import AppError, Msg, message_of
from . import anima_reference, library, moss_layout, moss_reference, reference, reference_emotions
from .comments import strip_text
from .compose import Composer, _join
from .prompt_sources import combine_sources, normalize_sources
from .services import ResultPending
from .util import atomic_json, code, long_path, now, replace_file
from .workflow import DEFAULTS as COMFY_DEFAULTS
from .workflow import build_ui_workflow, pipeline_stages, validate_settings

log = logging.getLogger(__name__)

DEFAULT_SERVICE = 'comfyui'


def _random_single_seed(service_id):
    return secrets.randbelow(2**31) if service_id == 'pixai' else secrets.randbits(32)


class GenerationMixin:
    """Generation over ``ImageRuntime`` (expects paths, works, queue, services, lock, gpu, stop)."""

    # --- the queue's state, as callers and tests still read it --------------------------------------------------------
    @property
    def jobs(self):
        return self.queue.jobs

    @jobs.setter
    def jobs(self, value):
        self.queue.jobs = value

    @property
    def paused(self):
        return self.queue.paused

    @paused.setter
    def paused(self, value):
        self.queue.paused = value

    def load_queue(self):
        self.queue.load()

    def persist(self):
        self.queue.persist()

    def public_jobs(self):
        return self.queue.public(self.gpu.status())

    # --- composing and queueing ------------------------------------------------------------------------------------
    def _service(self, body):
        ident = body.get('service') or DEFAULT_SERVICE
        service = self.services.get(ident)
        if service is None:
            raise ValueError(
                Msg(
                    'server.worker.unknown_service',
                    'This job needs an image service that is not set up: {service}',
                    service=ident,
                )
            )
        return service

    def _settings(self, body):
        service = self._service(body)
        if service.id != DEFAULT_SERVICE:
            # An internet service has its own settings; prompts are composed for it (library targets, #80).
            # A style preset made for this service (#169) gives its settings and artist tags.
            preset = self._preset(body, service.id)
            settings = {
                **((preset or {}).get('settings') or {}),
                **(body.get('settings') or {}),
                'family': service.id,
            }
            options = {
                'family': service.id,
                'common_ids': body.get('common_ids', (preset or {}).get('common') or None),
                **self._artist(body, preset),
                'composition_id': body.get('composition_id'),
                'shot': body.get('shot'),
                'outfit_slots': body.get('outfit_slots'),
                'overrides': body.get('overrides') or {},
                'trigger': False,  # a trigger word only means something to a local LoRA
            }
            return settings, options, preset
        preset = self._preset(body, 'comfyui')
        settings = {**((preset or {}).get('settings') or {}), **(body.get('settings') or {})}
        settings['family'] = settings.get('family') or (preset or {}).get('family') or 'anima'
        options = {
            'family': settings['family'],
            'common_ids': body.get('common_ids', (preset or {}).get('common') or None),
            **self._artist(body, preset),
            'composition_id': body.get('composition_id'),
            'shot': body.get('shot'),
            'outfit_slots': body.get('outfit_slots'),
            'overrides': body.get('overrides') or {},
            'trigger': body.get('trigger'),
        }
        return settings, options, preset

    def _preset(self, body, service, *, frozen=False):
        if not body.get('preset_id'):
            return None
        from .uuid_migration import resolve

        requested = resolve(self.paths, 'presets', body['preset_id'])
        preset = next((p for p in library.presets(self.paths) if p['id'] == requested), None)
        if frozen and (preset is None or preset['service'] != service):
            return None
        if preset is None:
            raise ValueError(Msg('server.image.queue.no_preset', 'Style preset not found.'))
        if preset['service'] != service:
            raise ValueError(
                Msg(
                    'server.image.queue.preset_service',
                    'Style preset {name} is for {service}.',
                    name=preset['name'],
                    service=preset['service'],
                )
            )
        return preset

    @staticmethod
    def _artist(body, preset):
        """The artist tags: the request's (the screen may edit them for one run), else the preset's."""
        artist = body.get('artist') if isinstance(body.get('artist'), dict) else (preset or {}).get('artist')
        return {'artist': artist or {}}

    def preview(self, work, body):
        """Composed prompts for the targets without queueing (the generate screen's preview)."""
        settings, options, _ = self._settings(body)
        targets = body.get('targets') or []
        if not isinstance(targets, list) or not targets:
            raise ValueError(
                Msg('server.image.queue.no_targets', 'Choose characters, outfits and expressions.')
            )
        composer = Composer(self.paths, work)
        if len(targets) > 1:
            options = {**options, 'overrides': {}}
        return [
            self._moss_snapshot(composer.compose(target, options), body, settings) for target in targets[:200]
        ]

    @staticmethod
    def _moss_snapshot(snapshot, body, settings):
        value = body.get('moss_layout')
        if value is None:
            return snapshot
        if settings.get('family') != 'moss' or body.get('service', DEFAULT_SERVICE) != DEFAULT_SERVICE:
            raise ValueError(Msg('server.moss.family', 'MOSS layouts require the MOSS model family.'))
        parts = snapshot['parts']
        doc, prompt = moss_layout.prepare(
            value,
            settings,
            snapshot,
            moss_layout.join(*(parts.get(k, '') for k in ('common', 'artist', 'composition'))),
        )
        return {**snapshot, 'moss_layout': doc, **({'positive': prompt} if prompt is not None else {})}

    def enqueue(self, work, body):
        targets = body.get('targets')
        # No cap per request (#209): the screen shows the total and asks before a large one; the queue's own limit
        # (MAX_QUEUED) is what keeps it workable.
        if not isinstance(targets, list) or not targets:
            raise ValueError(
                Msg('server.image.queue.no_targets', 'Choose characters, outfits and expressions.')
            )
        count = body.get('count', 1)
        if isinstance(count, bool) or not isinstance(count, int) or not 1 <= count <= 50:
            raise ValueError(
                Msg(
                    'server.queue.the_count_must_be_a_whole', 'The count must be a whole number from 1 to 50.'
                )
            )
        # A request the queue cannot take is refused before any prompt or snapshot is made (#217).
        self.queue.check_room(len(targets) * count)
        service = self._service(body)
        raw_settings, options, preset = self._settings(body)
        if service.id == DEFAULT_SERVICE:
            catalog = self.comfy.catalog()
            if not catalog['connected']:
                raise ValueError(catalog['error'])
            self.preset_models.validate(preset, raw_settings, catalog)
            settings = validate_settings(raw_settings, catalog)
        else:
            catalog = None
            limit = self.service_config.limit()
            if limit and len(targets) * count > limit:
                raise ValueError(
                    Msg(
                        'server.image.services.over_limit',
                        '{n} images is over the limit of {limit} per run for internet image services. '
                        'Queue fewer, or raise the limit in Settings → Image.',
                        n=len(targets) * count,
                        limit=limit,
                    )
                )
            settings = service.validate_settings(raw_settings)
            with self.queue.lock:
                signature = self._check_repeat(service, body, settings)
                self._recent_requests[signature] = time.monotonic()
        composer = Composer(self.paths, work)
        if len(targets) > 1:
            # Per-target edits would land on the wrong images when several are queued at once.
            options = {**options, 'overrides': {}}
        batch_id = uuid.uuid4().hex
        prepared = []
        for target in targets:
            snap = self._moss_snapshot(composer.compose(target, options), body, settings)
            # Local LoRAs only exist for the local image server.
            loras = (
                self.auto_loras(work, snap['character_id'], snap['outfit_id'], settings['family'])
                if catalog is not None
                else []
            )
            for _ in range(count):
                seed = secrets.randbits(32) if settings.get('seed', -1) == -1 else settings['seed']
                actual = {**settings, 'seed': seed}
                if loras:
                    actual['loras'] = [
                        *loras,
                        *[x for x in actual.get('loras', []) if x['name'] not in {y['name'] for y in loras}],
                    ]
                    missing = [x['name'] for x in loras if x['name'] not in catalog.get('loras', [])]
                    if missing:
                        raise ValueError(
                            Msg(
                                'server.queue.automatic_lora_files_are_missing_in',
                                'Automatic LoRA files are missing in ComfyUI: {missing}',
                                missing=', '.join(missing),
                            )
                        )
                snapshot = copy.deepcopy(
                    {
                        **snap,
                        'work_id': work.id,
                        'service': service.id,
                        'settings': actual,
                        'batch_id': batch_id,
                    }
                )
                if preset:
                    snapshot['generation_preset'] = {
                        'id': preset['id'],
                        'name': preset.get('name', preset['id']),
                    }
                prepared.append(
                    {
                        'id': uuid.uuid4().hex,
                        'status': 'queued',
                        'created_at': now(),
                        'service': service.id,
                        'work_id': work.id,
                        'character_id': snap['character_id'],
                        'outfit_id': snap['outfit_id'],
                        'outfit_name': snap['outfit_name'],
                        'expression_id': snap['expression_id'],
                        'expression_name': snap['expression_name'],
                        'rating': snap['rating'],
                        'seed': seed,
                        'batch_id': batch_id,
                        'snapshot': snapshot,
                    }
                )
        # The generate screen may turn review off for one request; it is never on while disabled.
        wanted = self.review_wanted() and body.get('review', True) is not False

        def mark(jobs):
            for job in jobs:
                job['review_requested'] = wanted
                if wanted and body.get('llm'):
                    job['review_llm'] = {
                        key: body['llm'][key] for key in ('provider', 'model') if key in body['llm']
                    }
            self.register_jobs(jobs)

        self.queue.add(prepared, before_save=mark)
        return {'ok': True, 'batch_id': batch_id, 'count': len(prepared)}

    def reference_status(self, family):
        if family == 'moss':
            return moss_reference.status(self.comfy, self.comfy.catalog())
        if family == 'anima':
            return anima_reference.status(self.comfy)
        if family is None:
            return self.comfy.reference_status()
        raise ValueError(Msg('server.reference.engine', 'Choose a supported reference generation engine.'))

    def enqueue_reference(self, work, body):
        if not isinstance(body, dict) or body.get('service', DEFAULT_SERVICE) != DEFAULT_SERVICE:
            raise ValueError(
                Msg('server.reference.anima_only', 'Reference generation requires ComfyUI and Anima.')
            )
        entry = reference.prepare(reference.asset_root(self.paths, work), body.get('reference'))
        return self.enqueue_single(work, body, reference_entry=entry)

    def enqueue_reference_emotions(self, body):
        preview = reference_emotions.preview(self.paths, body)
        revisions.check(body.get('preview_revision'), preview['revision'], reference_emotions.STALE)
        rows = preview['rows']
        self.queue.check_room(len(rows))
        settings = body.get('settings')
        if not isinstance(settings, dict) or settings.get('family') != body['family']:
            raise ValueError(
                Msg('server.reference.emotions_family', 'Choose the same model family as the preview.')
            )
        entry = reference.prepare(reference.asset_root(self.paths), body.get('reference'))
        if anima_reference.is_entry(entry) and len(entry['subjects']) != 1:
            raise ValueError(
                Msg('server.reference.emotions_subject', 'Choose one reference image for the emotion batch.')
            )
        # Readiness and generation settings are identical for the whole batch.
        first = rows[0]
        template = self._single_job(
            None,
            {
                'service': DEFAULT_SERVICE,
                'positive': first['positive'],
                'negative': first['negative'],
                'settings': settings,
            },
            reference_entry=entry,
            prompts_are_composed=True,
        )
        batch_id = uuid.uuid4().hex
        use_random_seed = int(settings.get('seed', -1)) == -1
        jobs = []
        for index, row in enumerate(rows):
            job = copy.deepcopy(template)
            seed = secrets.randbits(32) if use_random_seed and index else template['seed']
            job.update(id=uuid.uuid4().hex, seed=seed, title=row['expression_name'][:80])
            snapshot = job['snapshot']
            snapshot['settings']['seed'] = seed
            prompts = {key: row[key] for key in ('positive', 'negative')}
            snapshot.update(prompts)
            snapshot['request'].update(prompts)
            if anima_reference.is_entry(entry):
                snapshot['reference']['scene'] = row['positive']
            snapshot['reference_batch'] = {
                'id': batch_id,
                'index': index,
                'count': len(rows),
                **{
                    key: row[key]
                    for key in ('expression_id', 'expression_name', 'composition_id', 'composition_name')
                },
            }
            jobs.append(job)
        self.queue.add(jobs, rollback_on_save_error=True)
        return {'batch_id': batch_id, 'job_id': jobs[0]['id'], 'count': len(jobs)}

    def regenerate_reference(self, work, body):
        if not isinstance(body, dict):
            raise ValueError(Msg('server.reference.invalid_result', 'Choose a reference generation result.'))
        relative = body.get('path')
        work_id = work.id if work else None
        _, record = reference.result_record(work_id, self.gallery, relative)
        assets = reference.asset_root(self.paths, work)
        entry = record['reference']
        moss_ref = reference.is_moss(entry)
        if moss_ref:
            reference.data(assets, entry.get('id'))
            reference.check_moss_record(entry)
            readiness = self.reference_status('moss')
            moss_reference.require_ready(readiness)
        elif anima_reference.is_entry(entry):
            reference.check_anima_record(assets, entry)
            anima_reference.require_ready(self.comfy, entry)
        else:
            reference.prepare(assets, entry)
            reference.require_ready(self.comfy)
        source = self.rounds.source_job(relative)
        if moss_ref:
            moss_reference.validate_settings(source['snapshot']['settings'], readiness)
        job = self.rounds.fresh_job(source)
        if body.get('same_seed') is True:
            job['seed'] = source['snapshot']['settings']['seed']
            job['snapshot']['settings']['seed'] = job['seed']
        job['snapshot']['run_created_at'] = job['created_at']
        self.queue.add([job], rollback_on_save_error=True)
        return {'job_id': job['id']}

    def enqueue_single(self, work, body, *, reference_entry=None):
        """Queue one or more free-prompt images, optionally scoped to an existing work."""
        count = body.get('count', 1) if isinstance(body, dict) else 1
        if isinstance(count, bool) or not isinstance(count, int) or not 1 <= count <= 50:
            raise ValueError(
                Msg(
                    'server.queue.the_count_must_be_a_whole',
                    'The count must be a whole number from 1 to 50.',
                )
            )
        if reference_entry is not None and count != 1:
            raise ValueError(
                Msg(
                    'server.queue.the_count_must_be_a_whole',
                    'The count must be a whole number from 1 to 50.',
                )
            )
        self.queue.check_room(count)
        first = self._single_job(work, body, reference_entry=reference_entry, count=count)
        jobs = [first]
        if count > 1:
            for _ in range(count - 1):
                clone = copy.deepcopy(first)
                clone['id'] = uuid.uuid4().hex
                clone['created_at'] = now()
                clone['snapshot']['run_created_at'] = clone['created_at']
                jobs.append(clone)
            if first['seed'] == -1:
                for job in jobs:
                    seed = _random_single_seed(first['service'])
                    job['seed'] = seed
                    job['snapshot']['settings']['seed'] = seed

        if first.get('service', DEFAULT_SERVICE) == DEFAULT_SERVICE:
            self.queue.add(jobs, rollback_on_save_error=True)
        else:
            snapshot = first['snapshot']
            repeat_request = {
                **body,
                'count': count,
                'positive': snapshot['positive'],
                'negative': snapshot['negative'],
            }
            # An identical request can proceed if admission or persistence fails.
            with self.queue.lock:
                signature = self._check_repeat(
                    self.services[first['service']], repeat_request, snapshot['settings']
                )
                self.queue.add(jobs, rollback_on_save_error=True)
                self._recent_requests[signature] = time.monotonic()
        if count == 1:
            return {'job_id': jobs[0]['id']}
        return {'job_id': jobs[0]['id'], 'job_ids': [job['id'] for job in jobs], 'count': len(jobs)}

    def _single_job(self, work, body, *, reference_entry, prompts_are_composed=False, count=1):
        if not isinstance(body, dict):
            raise ValueError(Msg('server.single.request', 'Choose an image service and enter a prompt.'))
        positive, negative = body.get('positive'), body.get('negative', '')
        if (
            not isinstance(positive, str)
            or not isinstance(negative, str)
            or len(positive) > 30000
            or len(negative) > 30000
        ):
            raise ValueError(
                Msg('server.single.prompt_length', 'Prompts must be text of at most 30,000 characters.')
            )
        layout = body.get('moss_layout')
        layout_active = isinstance(layout, dict) and layout.get('mode') == 'layout'
        if not layout_active and not prompts_are_composed:
            positive, negative = strip_text(positive).strip(), strip_text(negative).strip()
        sources = (
            normalize_sources(
                body['prompt_sources'],
                strip_text(positive).strip() if layout_active else positive,
                strip_text(negative).strip() if layout_active else negative,
            )
            if 'prompt_sources' in body
            else None
        )
        if not positive and sources is None and not layout_active:
            raise ValueError(Msg('server.single.positive', 'Enter a positive prompt.'))
        if not isinstance(body.get('settings', {}), dict):
            raise ValueError(Msg('server.single.settings', 'Choose valid generation settings.'))
        service = self._service(body)
        # A frozen source request already carries the chosen settings and prompt material.
        # Resolving preset_id here would silently replace a restored/deleted style.
        frozen = sources is not None or layout is not None
        raw_settings, options, preset = self._settings({**body, 'preset_id': ''} if frozen else body)
        moss_ref = reference_entry is not None and reference.is_moss(reference_entry)
        anima_ref = anima_reference.is_entry(reference_entry)
        if moss_ref:
            if raw_settings.get('family') != 'moss' or layout is not None:
                raise ValueError(
                    Msg(
                        'server.reference.moss_only',
                        'MossRef requires ComfyUI and MOSS-Image-SFT without Layout.',
                    )
                )
            for key, value in moss_reference.DEFAULTS.items():
                raw_settings.setdefault(key, value)
        elif reference_entry is not None:
            if raw_settings.get('family') != 'anima' or layout is not None:
                raise ValueError(
                    Msg('server.reference.anima_only', 'Reference generation requires ComfyUI and Anima.')
                )
            if anima_ref:
                anima_reference.require_ready(self.comfy, reference_entry)
            else:
                reference.require_ready(self.comfy)
        if service.id == DEFAULT_SERVICE:
            allowed = set(COMFY_DEFAULTS) | {
                'family',
                'clip_skip',
                'shift',
                'upscale',
                'detailer',
                'moss_slg',
            }
        elif service.id == 'novelai':
            from .internet.novelai import DEFAULTS as NOVELAI_DEFAULTS

            allowed = set(NOVELAI_DEFAULTS) | {'family'}
        else:
            from .internet.pixai import DEFAULTS as PIXAI_DEFAULTS

            allowed = set(PIXAI_DEFAULTS) | {'family'}
        unsupported = set(raw_settings) - allowed
        if unsupported:
            raise ValueError(
                Msg(
                    'server.single.unsupported_settings',
                    'These settings are not supported by {service}: {settings}.',
                    service=service.id,
                    settings=', '.join(sorted(unsupported)),
                )
            )
        if service.id == DEFAULT_SERVICE:
            catalog = self.catalog() if reference_entry is not None else self.comfy.catalog()
            if not catalog['connected']:
                raise ValueError(catalog['error'])
            model_preset = self._preset(body, service.id, frozen=True) if frozen else preset
            self.preset_models.validate(model_preset, raw_settings, catalog)
            if moss_ref:
                readiness = moss_reference.status(self.comfy, catalog)
                moss_reference.require_ready(readiness)
                for key, group in moss_reference.SETTING_GROUPS.items():
                    raw_settings.setdefault(key, readiness[group][0])
            settings = validate_settings(raw_settings, catalog)
            if moss_ref:
                moss_reference.validate_settings(settings, readiness)
            elif reference_entry is not None:
                known_family = (catalog.get('families', {}).get('models') or {}).get(settings['model'])
                if settings['model_loader'] != 'UNETLoader' or known_family not in (None, 'anima'):
                    raise ValueError(
                        Msg('server.reference.anima_only', 'Reference generation requires ComfyUI and Anima.')
                    )
        else:
            settings = service.validate_settings(raw_settings)
        commons = library.items(self.paths, work, 'common')
        common_ids = (preset or {}).get('common') or []
        selected = []
        for ident in common_ids:
            item = commons.get(ident)
            if item is None:
                raise ValueError(
                    Msg('server.single.missing_common', 'Preset common prompt {id} was not found.', id=ident)
                )
            if not library.fits(item, options['family']):
                raise ValueError(
                    Msg(
                        'server.single.other_target',
                        'Preset common prompt {id} is for another target.',
                        id=ident,
                    )
                )
            selected.append(item)
        artist = (preset or {}).get('artist') or {}
        common_positive = _join(
            *(item.get('prompt') for item in selected if item.get('target') != 'negative')
        )
        common_negative = _join(
            *(item.get('prompt') for item in selected if item.get('target') == 'negative')
        )
        final_positive = ', '.join(
            x for x in (*common_positive, positive, strip_text(artist.get('positive') or '').strip()) if x
        )
        final_negative = ', '.join(
            x for x in (*common_negative, negative, strip_text(artist.get('negative') or '').strip()) if x
        )
        if sources is not None:
            final_positive = combine_sources(sources, 'positive')
            final_negative = combine_sources(sources, 'negative')
        if layout is not None:
            if service.id != DEFAULT_SERVICE or settings.get('family') != 'moss':
                raise ValueError(Msg('server.moss.family', 'MOSS layouts require the MOSS model family.'))
            scene_material = moss_layout.join(
                *(s['positive'] for s in sources or [] if s['kind'] in ('common', 'style', 'composition'))
            )
            layout, compiled = moss_layout.prepare(layout, settings, scene_material=scene_material)
            if compiled is not None:
                final_positive = compiled
                final_negative = moss_layout.join(
                    negative,
                    *(s['negative'] for s in sources or [] if s['kind'] != 'direct'),
                    *(i.get('resolved', {}).get('negative', '') for i in layout['items']),
                )
        if not final_positive.strip():
            raise ValueError(Msg('server.single.positive', 'Enter a positive prompt.'))
        if anima_ref:
            reference_entry = {**reference_entry, 'scene': positive}
            if final_positive != positive:
                reference_entry['scene_prompt'] = final_positive
            final_positive = anima_reference.scene_with_subjects(final_positive, reference_entry['subjects'])
        if len(final_positive) > 30000 or len(final_negative) > 30000:
            raise ValueError(
                Msg('server.single.prompt_length', 'Prompts must be text of at most 30,000 characters.')
            )
        seed = settings.get('seed', -1)
        # Keep the effective seed on multi-image templates until each job is prepared.
        if count == 1 and seed == -1:
            seed = _random_single_seed(service.id)
        actual = {**settings, 'seed': seed}
        if service.id != DEFAULT_SERVICE:
            limit = self.service_config.limit()
            if limit and count > limit:
                raise ValueError(
                    Msg(
                        'server.image.services.over_limit',
                        '{n} images is over the limit of {limit} per run for internet image services. '
                        'Queue fewer, or raise the limit in Settings → Image.',
                        n=count,
                        limit=limit,
                    )
                )
        job_id = uuid.uuid4().hex
        created = now()
        request = {
            'positive': positive,
            'negative': negative,
            'service': service.id,
            'settings': copy.deepcopy(body.get('settings') or {}),
            'preset_id': body.get('preset_id') or '',
        }
        snapshot = {
            'kind': 'single',
            'work_id': work.id if work else None,
            'service': service.id,
            'positive': final_positive,
            'negative': final_negative,
            'settings': actual,
            'request': request,
            'run_created_at': created,
        }
        if layout is not None:
            request['moss_layout'] = copy.deepcopy(layout)
            snapshot['moss_layout'] = copy.deepcopy(layout)
        if sources is not None:
            request['prompt_sources'] = copy.deepcopy(sources)
            snapshot['prompt_sources'] = copy.deepcopy(sources)
        if common_ids:
            snapshot['common_ids'] = list(common_ids)
        if reference_entry is not None:
            snapshot['reference'] = reference_entry
        if preset:
            snapshot['generation_preset'] = {'id': preset['id'], 'name': preset.get('name', preset['id'])}
        return {
            'id': job_id,
            'kind': 'single',
            'status': 'queued',
            'created_at': created,
            'work_id': work.id if work else None,
            'service': service.id,
            'seed': seed,
            'title': positive[:80],
            'review_requested': False,
            'snapshot': snapshot,
        }

    def single_runs(self, work, reference_only=False):
        """Recent single results survive clearing the queue because the PNG sidecars are authoritative."""
        saved = {}
        work_id = work.id if work else None
        prefix = f'_single/{work_id}/' if work_id else '_standalone/'
        for item in self.gallery.for_prefixes((prefix.rstrip('/'),)).snapshot_items():
            if not item['path'].startswith(prefix):
                continue
            try:
                record = self.gallery.metadata(item['path'])
            except ValueError:
                continue
            if record.get('kind') != 'single' or 'work_id' not in record or record['work_id'] != work_id:
                continue
            if ('reference' in record) != reference_only:
                continue
            actual = self._single_actual(record)
            saved[record['job_id']] = {
                'id': record['job_id'],
                'status': 'done',
                'created_at': record.get('run_created_at') or record.get('created_at'),
                'service': record.get('service'),
                'seed': record.get('seed'),
                'request': record.get('request'),
                'actual': actual,
                'image_url': item['image_url'],
                'path': item['path'],
                **({'reference': reference.public(work_id, record['reference'])} if reference_only else {}),
                **(
                    {'reference_batch': record['reference_batch']}
                    if reference_only and 'reference_batch' in record
                    else {}
                ),
            }
        for job in self.queue.select(lambda j: j.get('kind') == 'single' and j.get('work_id') == work_id):
            snapshot = job.get('snapshot') or {}
            if ('reference' in snapshot) != reference_only:
                continue
            entry = saved.get(job['id'], {})
            path = entry.get('path')
            if path is None and reference_only and work_id is None and job['status'] == 'done':
                # The scoped gallery index may still have the snapshot taken before this job finished.
                url = job.get('image_url') or ''
                relative = unquote(url.removeprefix('/api/image/files/'))
                try:
                    _, record = reference.result_record(work_id, self.gallery, relative)
                except ValueError:
                    pass
                else:
                    if record.get('job_id') == job['id']:
                        path = relative
            saved[job['id']] = {
                **entry,
                'id': job['id'],
                'status': job['status'],
                'created_at': job['created_at'],
                'service': job['service'],
                'seed': job['seed'],
                'request': snapshot.get('request'),
                'actual': self._single_actual(snapshot),
                'image_url': job.get('image_url') or entry.get('image_url'),
                'path': path,
                'error': message_of(job['error']) if job.get('error') else None,
                **({'reference': reference.public(work_id, snapshot['reference'])} if reference_only else {}),
                **(
                    {'reference_batch': snapshot['reference_batch']}
                    if reference_only and 'reference_batch' in snapshot
                    else {}
                ),
            }
        runs = sorted(saved.values(), key=lambda run: run['created_at'] or '', reverse=True)
        return {'runs': runs if work_id is None and reference_only else runs[:100]}

    @staticmethod
    def _single_actual(snapshot):
        settings = snapshot.get('settings') or {}
        preset = snapshot.get('generation_preset')
        return {
            **({'moss_layout': copy.deepcopy(snapshot['moss_layout'])} if 'moss_layout' in snapshot else {}),
            'positive': snapshot.get('positive') or '',
            'negative': snapshot.get('negative') or '',
            **({'generation_preset': preset} if isinstance(preset, dict) and preset.get('name') else {}),
            'settings': {
                key: value for key, value in settings.items() if key not in ('model_loader', 'model_filename')
            },
            **(
                {'prompt_sources': copy.deepcopy(snapshot['prompt_sources'])}
                if 'prompt_sources' in snapshot
                else {}
            ),
        }

    REPEAT_WINDOW = 600

    def _check_repeat(self, service, body, settings):
        signature = json.dumps(
            {
                'service': service.id,
                'settings': {k: v for k, v in settings.items() if k != 'seed'},
                **{
                    k: body.get(k)
                    for k in (
                        'targets',
                        'positive',
                        'negative',
                        'count',
                        'preset_id',
                        'artist',
                        'common_ids',
                        'composition_id',
                        'shot',
                        'overrides',
                    )
                },
            },
            sort_keys=True,
            ensure_ascii=False,
        )
        recent = getattr(self, '_recent_requests', None)
        if recent is None:
            recent = self._recent_requests = {}
        moment = time.monotonic()
        for old in [s for s, at in recent.items() if moment - at > self.REPEAT_WINDOW]:
            del recent[old]
        if signature in recent and not body.get('repeat_ok'):
            raise AppError(
                Msg(
                    'server.image.services.repeat',
                    'The same request went to {service} a moment ago. Send it again?',
                    service=getattr(service, 'name', service.id),
                ),
                409,
            )
        return signature

    # --- queue actions -----------------------------------------------------------------------------------------------
    def cancel(self, job_id):
        self.queue.cancel(job_id)
        return {'ok': True}

    def retry(self, job_id):
        if self.queue.get(job_id).get('kind') == 'style_explorer':
            raise ValueError(
                Msg('server.explorer.retry_panel', 'Retry this candidate from its exploration session.')
            )
        if self.queue.get(job_id).get('bulk_id'):
            raise ValueError(
                Msg('server.bulk.retry_batch', 'Retry failed items from the bulk request panel.')
            )
        job = self.queue.retry(job_id, attach=self.attach_retry)
        return {'ok': True, 'job_id': job['id']}

    def remove_finished(self, job_id=None, expected=None):
        with self.lock:
            explorer = getattr(self, 'explorer', None)
            if explorer:
                explorer.reconcile()
            was_bulk = any(j['id'] == job_id and j.get('bulk_id') for j in self.queue.jobs)
            bulk = getattr(self, 'bulk', None)
            if bulk:
                bulk.reconcile()
            if was_bulk and not any(j['id'] == job_id for j in self.queue.jobs):
                removed = 0
            else:
                removed = self.queue.remove_finished(job_id, expected)
        self.after_remove()
        return {'ok': True, 'removed': removed}

    def set_paused(self, paused):
        return {'ok': True, 'paused': self.queue.set_paused(paused)}

    def cancel_queued(self):
        """Cancel every waiting job; the running image still finishes."""
        self.queue.cancel_queued()
        return {'ok': True}

    # --- saving results ----------------------------------------------------------------------------------------------
    def output_url(self, path):
        return '/api/image/files/' + quote(path.relative_to(self.paths.output).as_posix(), safe='/')

    def save_result(self, job, image_bytes, graph, prompt_id):
        """PNG with ComfyUI's ``prompt``/``workflow`` chunks (ComfyUI can reopen it) plus a JSON sidecar."""
        image = Image.open(io.BytesIO(image_bytes))
        image.load()
        if all(high == 0 for low, high in image.convert('RGB').getextrema()):
            raise RuntimeError(
                Msg(
                    'server.worker.an_all_black_image_came_back',
                    'An all-black image came back. It was not saved and the queue is paused.',
                )
            )
        if job.get('kind') == 'style_explorer':
            folder = self.paths.output / '_explorer' / code(job['explorer_session'])
            stem = job['id']
        elif job.get('kind') == 'single':
            scope = (
                self.paths.output / '_single' / code(job['work_id'])
                if job.get('work_id')
                else self.paths.output / '_standalone'
            )
            folder = scope / time.strftime('%Y-%m-%d')
            stem = job['id']
        elif job.get('kind') == 'lab':
            stamp = time.localtime()
            folder = self.paths.output / '_lab' / time.strftime('%Y-%m-%d', stamp)
            stem = '{}_{}_{:02d}'.format(
                time.strftime('%H%M%S', stamp), job['lab_group'][:6], job['lab_index']
            )
        else:
            folder = (
                self.paths.output
                / code(job['work_id'])
                / code(job['character_id'])
                / 'images'
                / code(job['outfit_id'])
                / code(job['expression_id'])
            )
            stem = None
        folder.mkdir(parents=True, exist_ok=True)
        index = 1
        while True:
            candidate = f'{index:03d}' if stem is None else (stem if index == 1 else f'{stem}_{index:03d}')
            path = folder / (candidate + '.png')
            if not path.exists() and not path.with_suffix('.json').exists():
                break
            index += 1
        metadata = copy.deepcopy(job['snapshot'])
        metadata.update(
            schema_version=(
                10
                if 'reference_batch' in metadata
                else 9
                if 'reference' in metadata and job.get('work_id') is None
                else 8
                if anima_reference.is_entry(metadata.get('reference'))
                else 7
                if reference.is_moss(metadata.get('reference') or {})
                else 6
                if 'reference' in metadata
                else 5
                if 'moss_layout' in metadata
                else 4
                if not job.get('work_id')
                else 3
                if 'prompt_sources' in metadata
                else 2
            )
            if job.get('kind') == 'single'
            else (2 if 'moss_layout' in metadata else 1),
            created_at=now(),
            job_id=job['id'],
            prompt_id=prompt_id,
            seed=job['seed'],
            workflow=graph,
            image_size=list(image.size),
            postprocessing={'applied': False, 'source_image': None},
        )
        info = PngImagePlugin.PngInfo()
        if (job.get('service') or DEFAULT_SERVICE) == DEFAULT_SERVICE:
            info.add_text('prompt', json.dumps(graph, ensure_ascii=False))
            try:
                editor = build_ui_workflow(
                    metadata['settings'],
                    metadata['positive'],
                    metadata['negative'],
                    job['seed'],
                    **({'graph': graph} if 'reference' in metadata else {}),
                )
                info.add_text('workflow', json.dumps(editor, ensure_ascii=False))
            except (KeyError, ValueError) as error:
                if 'reference' in metadata:
                    raise RuntimeError(
                        Msg('server.reference.workflow', 'Could not save the editable reference workflow.')
                    ) from error
                log.warning('No editor workflow for job %s; the API prompt is still saved.', job['id'])
        else:
            # An internet service's own PNG text (its generation settings) stays with the image.
            for name, value in (getattr(image, 'text', None) or {}).items():
                if name != 'atelierx' and isinstance(value, str):
                    info.add_text(name, value)
        info.add_text(
            'atelierx', json.dumps({k: v for k, v in metadata.items() if k != 'workflow'}, ensure_ascii=False)
        )
        # Keep the gallery-relative path unchanged while writing the longer temporary names.
        target = long_path(path)
        temp = target.with_suffix('.png.tmp')
        image.save(temp, format='PNG', pnginfo=info, compress_level=6)
        atomic_json(target.with_suffix('.json'), metadata)
        replace_file(temp, target)
        preview = job.get('preset_preview')
        if preview:
            # A style preset's preview (#169): the lab image stays; a WebP copy goes next to the preset.
            try:
                library.store_preview(self.paths, preview['id'], path, preview['seed'], preview['hash'])
            except (OSError, ValueError):
                log.exception('Could not keep the preview of style preset %s', preview.get('id'))
        return self.output_url(path)

    # --- worker ------------------------------------------------------------------------------------------------------
    def on_gpu(self, job):
        if job.get('kind') in ('bulk_gallery', 'bulk_censor', 'bulk_alpha'):
            return False
        service = self.services.get(job.get('service') or DEFAULT_SERVICE)
        return service is None or service.local_gpu

    def worker(self):
        while not self.stop.wait(0.5):
            try:
                self.bulk.pump()
            except Exception:
                log.exception('Bulk dispatch halted')
                with self.lock:
                    self.queue.paused = True
                    try:
                        self.queue.persist()
                    except OSError:
                        log.exception('Could not persist paused queue; execution remains paused')
            with self.lock:
                upcoming = self.next_generation_job()
                local = upcoming is not None and self.on_gpu(upcoming)
                free = not self.paused and (not local or self.gpu.generation_allowed())
            # Another program on the GPU holds new local jobs back; the reason is shown in the UI.
            if upcoming is not None and local and free and self.gpu.admit('generation'):
                continue
            with self.lock:
                job = self.next_generation_job() if not self.paused else None
                if job is not None and self.on_gpu(job) and not self.gpu.generation_allowed():
                    job = None
                if job is not None:
                    self.queue.update(
                        job,
                        status='running',
                        started_at=now(),
                        progress=Msg('server.worker.connecting_to_comfyui', 'Connecting to ComfyUI'),
                    )
            if job is None:
                try:
                    self.process_ready()
                except Exception:
                    log.exception('Image review halted')
                continue
            self.run_job(job)

    def service_for(self, job):
        ident = job.get('service') or DEFAULT_SERVICE
        service = self.services.get(ident)
        if service is None:
            raise RuntimeError(
                Msg(
                    'server.worker.unknown_service',
                    'This job needs an image service that is not set up: {service}',
                    service=ident,
                )
            )
        return service

    def run_job(self, job):
        """Run one job that the worker (or a test) marked running, on its service, to its end."""
        try:
            if job.get('bulk_id'):
                if not self.bulk.check_job(job):
                    return
                if job.get('kind') in ('bulk_gallery', 'bulk_censor', 'bulk_alpha'):
                    self.ensure_generation_safe()
                    self.bulk.run_cpu(job)
                    return
            service = self.service_for(job)

            def cancelling():
                return self.queue.status_of(job) == 'cancelling'

            # A job whose request already went out (restart, failed download) asks about it again: no new request.
            resume = job.get('resume') if service.resumable else None
            # Wait while the service works for others.
            deadline = time.monotonic() + service.wait_limit
            while not resume:
                if self.stop.is_set():
                    return
                if cancelling() or not service.busy():
                    break
                if time.monotonic() > deadline:
                    raise RuntimeError(service.busy_too_long())
                self.stop.wait(2)
            if cancelling() and not resume:
                self.queue.update(job, status='cancelled')
                return
            self.ensure_generation_safe()
            kind = job.get('kind')
            sent = {'id': resume, 'record': service.request_body(job)} if resume else service.submit(job)
            working = (
                self._generating(job)
                if kind in (None, 'lab', 'single', 'style_explorer')
                else Msg('server.worker.processing', 'Processing')
            )
            self.queue.update(job, prompt_id=sent['id'], progress=working)

            # Check on it; a cancel asks the service once and then waits for its answer.
            deadline = time.monotonic() + service.result_limit
            stopping = cancel_sent = False
            while not self.stop.wait(1):
                stopping = cancelling()
                if stopping and not cancel_sent:
                    if service.cancel(job, sent):
                        break
                    cancel_sent = True
                result = service.poll(job, sent)
                if result is not None:
                    if 'error' in result:
                        if stopping:
                            break
                        raise RuntimeError(result['error'])
                    if stopping and not service.keep_on_cancel:
                        break
                    # A paid image that arrives after a cancel is kept: the request could not be called back.
                    self._finish(job, result, sent)
                    stopping = False
                    break
                if time.monotonic() > deadline:
                    raise RuntimeError(service.too_long())
            if stopping:
                self.queue.update(
                    job, status='cancelled', finished_at=now(), progress=Msg('server.worker.cancel', 'Cancel')
                )
        except Exception as error:
            log.exception('Image job failed: %s', job['id'])
            with self.lock:
                if isinstance(error, ResultPending):
                    # Kept so that Retry fetches this result instead of asking (and paying) again.
                    job['resume'] = error.task_id
                job.update(
                    status='failed',
                    error=message_of(error),
                    finished_at=now(),
                    progress=Msg('server.worker.failed', 'Failed'),
                )
                if not job.get('bulk_id') or not isinstance(error, (OSError, ValueError)):
                    self.paused = True
                self.persist()

    @staticmethod
    def _generating(job):
        """'Generating', naming the steps after it when the job has them (#168)."""
        stages = pipeline_stages((job.get('snapshot') or {}).get('settings'))
        if stages == ['generate']:
            return Msg('server.worker.generating', 'Generating')
        if stages == ['generate', 'upscale']:
            return Msg('server.worker.generating_upscale', 'Generating → upscale')
        if stages == ['generate', 'detailer']:
            return Msg('server.worker.generating_detailer', 'Generating → detailer')
        return Msg('server.worker.generating_upscale_detailer', 'Generating → upscale → detailer')

    def _finish(self, job, result, sent):
        done = Msg('server.worker.done', 'Done')
        kind = job.get('kind')
        if kind == 'tag':
            tags = self.finish_tags(job, result['entry'])
            self.queue.update(job, status='done', tag_count=len(tags), finished_at=now(), progress=done)
            return
        if kind == 'post':
            image_url, _ = self.save_post(job, result['image'], sent['record'])
        else:
            image_url = self.save_result(job, result['image'], sent['record'], sent['id'])
        self.queue.update(
            job,
            status='done',
            image_url=image_url,
            metadata_url=image_url.rsplit('.', 1)[0] + '.json',
            finished_at=now(),
            progress=done,
        )
        self.after_generation(job)

    # --- hooks the later stages fill in (review, tools, LoRA) -----------------------------------------------------------
    def review_wanted(self):
        return False

    def register_jobs(self, jobs):
        return None

    def attach_retry(self, old, new):
        return None

    def next_generation_job(self):
        return next(iter(self.queue.select(lambda j: j['status'] == 'queued')), None)

    def process_ready(self):
        return None

    def ensure_generation_safe(self):
        return None

    def after_generation(self, job):
        return None

    def after_remove(self):
        return None

    def auto_loras(self, work, character_id, outfit_id, family):
        return []

    def tag_graph(self, job):
        raise RuntimeError(Msg('server.image.not_ready', 'This kind of job is not available yet.'))

    def post_graph(self, job):
        raise RuntimeError(Msg('server.image.not_ready', 'This kind of job is not available yet.'))

    def finish_tags(self, job, entry):
        raise RuntimeError(Msg('server.image.not_ready', 'This kind of job is not available yet.'))

    def save_post(self, job, data, graph):
        raise RuntimeError(Msg('server.image.not_ready', 'This kind of job is not available yet.'))
