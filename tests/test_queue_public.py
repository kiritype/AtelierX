def test_queue_identifies_single_and_reference_jobs_without_returning_their_prompts(unlocked):
    runtime = unlocked.app.state.app.image
    runtime.set_paused(True)
    original = {
        'status': 'queued',
        'kind': 'single',
        'title': 'private prompt',
        'snapshot': {'positive': 'private prompt'},
        'workflow': {'nodes': []},
    }
    reference = {
        'reference': {'path': 'private.png'},
        'reference_batch': {'expression_name': 'Smile', 'id': 'batch'},
    }
    runtime.queue.add(
        [
            {**original, 'id': 'single', 'work_id': 'W001'},
            {**original, 'id': 'ref', 'work_id': None, 'snapshot': reference},
            {'id': 'lab', 'status': 'queued', 'kind': 'lab', 'lab_sweep': 'artist', 'lab_variant': 'private'},
            {
                'id': 'post',
                'status': 'queued',
                'kind': 'post',
                'tool_name': 'cat.png',
                'post_source': {'positive': 'private'},
                'post_options': {'negative': 'private'},
            },
        ]
    )
    response = unlocked.get('/api/image/queue')
    single, ref, lab, post = response.json()['jobs']
    assert single['is_reference'] is False and single['work_id'] == 'W001'
    assert ref['is_reference'] is True and ref['expression_name'] == 'Smile'
    assert 'snapshot' not in ref and 'workflow' not in single and 'title' not in single
    assert 'lab_variant' not in lab and post['tool_name'] == 'cat.png'
    assert 'private' not in response.text
    assert runtime.queue.get('ref')['snapshot'] == reference
    assert runtime.queue.get('single')['title'] == 'private prompt'
