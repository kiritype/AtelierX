from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest.mock import patch

import pytest

from atelierx.core import vault as vault_module
from atelierx.core.vault import Vault
from conftest import FAST_KDF


def test_password_change_commits_one_complete_vault(paths):
    vault = Vault(paths.vault_file, FAST_KDF)
    vault.setup('old-demo')
    vault.put('provider', 'api', 'test-value')
    with patch.object(vault_module, 'write_json', wraps=vault_module.write_json) as write:
        vault.change_password('old-demo', 'new-demo')
    assert write.call_count == 1
    reopened = Vault(paths.vault_file, FAST_KDF)
    reopened.unlock('new-demo')
    assert reopened.reveal('provider') == 'test-value'


@pytest.mark.parametrize('operation', ['put', 'delete', 'reset', 'password'])
def test_failed_save_preserves_disk_and_active_entries(paths, operation):
    vault = Vault(paths.vault_file, FAST_KDF)
    vault.setup('old-demo')
    vault.put('provider', 'api', 'test-value')
    original = paths.vault_file.read_bytes()
    with (
        patch.object(vault_module, 'write_json', side_effect=OSError('test write failed')),
        pytest.raises(OSError),
    ):
        if operation == 'put':
            vault.put('provider', 'api', 'edited-value')
        elif operation == 'delete':
            vault.delete('provider')
        elif operation == 'reset':
            vault.reset('new-demo')
        else:
            vault.change_password('old-demo', 'new-demo')
    assert paths.vault_file.read_bytes() == original
    assert vault.reveal('provider') == 'test-value'
    vault.lock()
    vault.unlock('old-demo')
    assert vault.reveal('provider') == 'test-value'
    vault.put('provider', 'api', 'retry-value')
    vault.lock()
    vault.unlock('old-demo')
    assert vault.reveal('provider') == 'retry-value'


def test_setup_failure_can_be_retried(paths):
    vault = Vault(paths.vault_file, FAST_KDF)
    with (
        patch.object(vault_module, 'write_json', side_effect=OSError('test write failed')),
        pytest.raises(OSError),
    ):
        vault.setup('old-demo')
    assert not vault.unlocked
    assert not vault.initialized
    vault.setup('old-demo')
    assert vault.unlocked


def test_unlock_before_first_setup_prompts_for_setup(client):
    response = client.post('/api/auth/unlock', json={'password': 'old-demo'})
    assert response.status_code == 409
    assert response.json()['error']['key'] == 'server.vault.not_set_up'
    assert client.get('/api/auth/status').json()['wait'] == 0


def test_parallel_entry_edits_survive_password_change(paths):
    vault = Vault(paths.vault_file, FAST_KDF)
    vault.setup('old-demo')
    start = Barrier(3)

    def put(name):
        start.wait(timeout=5)
        vault.put(name, 'other', name)

    def change_password():
        start.wait(timeout=5)
        vault.change_password('old-demo', 'new-demo')

    with ThreadPoolExecutor(max_workers=3) as pool:
        edits = [pool.submit(put, name) for name in ('first', 'second')]
        rotation = pool.submit(change_password)
        for future in [*edits, rotation]:
            future.result(timeout=10)
    reopened = Vault(paths.vault_file, FAST_KDF)
    reopened.unlock('new-demo')
    assert [reopened.reveal(name) for name in ('first', 'second')] == ['first', 'second']
