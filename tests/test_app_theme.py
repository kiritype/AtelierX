import pytest

from atelierx.core.fsutil import read_json, write_json
from atelierx.core.settings import Settings


@pytest.mark.parametrize('version', [None, 1])
def test_legacy_settings_follow_system(paths, client, version):
    settings = {'language': 'en', 'autosave': {'enabled': False}}
    if version is not None:
        settings['schema_version'] = version
    write_json(paths.settings_file, settings)

    status = client.get('/api/auth/status').json()
    assert status['theme'] == 'system'
    assert status['design_style'] == 'echo-coral'
    assert status['language'] == 'en'
    assert read_json(paths.settings_file, {}) == settings

    assert client.post('/api/auth/setup', json={'password': 'pass1234', 'language': 'en'}).status_code == 200
    saved = read_json(paths.settings_file, {})
    assert saved == {**settings, 'theme': 'system', 'design_style': 'echo-coral', 'schema_version': 3}


@pytest.mark.parametrize('extra', [{'schema_version': 2}, {'schema_version': 3, 'design_style': 'unknown'}])
def test_missing_or_unknown_style_defaults_to_coral_and_preserves_dark_mode(paths, client, extra):
    settings = {'theme': 'dark', 'language': 'en', 'custom': {'other': 5}, **extra}
    write_json(paths.settings_file, settings)
    status = client.get('/api/auth/status').json()
    assert status['theme'] == 'dark'
    assert status['design_style'] == 'echo-coral'
    assert read_json(paths.settings_file, {}) == settings
    assert client.post('/api/auth/setup', json={'password': 'pass1234', 'language': 'en'}).status_code == 200
    assert read_json(paths.settings_file, {}) == {
        **settings,
        'schema_version': 3,
        'design_style': 'echo-coral',
    }


@pytest.mark.parametrize('theme', ['light', 'dark', 'system'])
def test_saved_theme_is_available_before_unlock(paths, unlocked, theme):
    saved = unlocked.patch('/api/settings', json={'theme': theme})
    assert saved.status_code == 200
    assert saved.json()['theme'] == theme
    assert read_json(paths.settings_file, {})['theme'] == theme

    assert unlocked.post('/api/auth/lock').status_code == 200
    status = unlocked.get('/api/auth/status').json()
    assert status['unlocked'] is False
    assert status['theme'] == theme


def test_invalid_theme_keeps_saved_preference(unlocked):
    assert unlocked.patch('/api/settings', json={'theme': 'dark'}).status_code == 200

    invalid = unlocked.patch('/api/settings', json={'theme': ['light']})

    assert invalid.status_code == 400
    assert invalid.json()['error']['key'] == 'server.settings.invalid_theme'
    assert unlocked.get('/api/settings').json()['theme'] == 'dark'


def test_design_style_persists_independently_of_theme(paths, unlocked):
    assert unlocked.get('/api/settings').json()['design_style'] == 'echo-coral'
    saved = unlocked.patch('/api/settings', json={'design_style': 'blue-studio'}).json()
    assert saved['design_style'] == 'blue-studio'
    assert saved['theme'] == 'system'
    assert unlocked.patch('/api/settings', json={'theme': 'dark'}).status_code == 200
    assert Settings(paths.settings_file).load()['design_style'] == 'blue-studio'
    assert unlocked.post('/api/auth/lock').status_code == 200
    status = unlocked.get('/api/auth/status').json()
    assert not status['unlocked']
    assert status['design_style'] == 'blue-studio'
    assert status['theme'] == 'dark'


@pytest.mark.parametrize('invalid', ['unknown', ['blue-studio'], None])
def test_invalid_design_style_does_not_change_settings(paths, unlocked, invalid):
    saved = unlocked.patch('/api/settings', json={'design_style': 'blue-studio'})
    assert saved.status_code == 200
    before = read_json(paths.settings_file, {})
    rejected = unlocked.patch('/api/settings', json={'theme': 'dark', 'design_style': invalid})
    assert rejected.status_code == 400
    assert rejected.json()['error']['key'] == 'server.settings.invalid_design_style'
    assert read_json(paths.settings_file, {}) == before
