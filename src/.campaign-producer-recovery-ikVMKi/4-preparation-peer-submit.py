"""Submit one internal preparation through Hermes' existing native Runs API.

No new agent/runtime, profile, scheduler, provider login or fallback command.
The durable native Idempotency-Key and existing peer status reconcile the run.
"""
import contextlib
import io
import json
import os
import pathlib
import re
import sys


def submit(body, peer):
    if (set(body) != {'peer_target', 'idempotency_key', 'task', 'provider', 'model'}
            or body['peer_target'] != 'alex-byteport'
            or not re.fullmatch(r'human-job\|[a-f0-9]{64}', body['idempotency_key'])
            or body['provider'] != 'openai-codex' or body['model'] != 'gpt-5.6-sol'
            or not isinstance(body['task'], str) or not body['task'] or len(body['task'].encode()) > 32768):
        raise ValueError('Invalid bounded preparation submission')
    name, profile, config, credential = peer._resolve_peer_target(body['peer_target'])
    base = peer._base_url(config, profile)
    # Only an authenticated native gateway with durable replay protection may
    # receive a task. The secret stays inside the installed peer client.
    if peer._peer_run_durability(base, credential) is not True:
        raise ValueError('Durable native run idempotency is required')
    request = peer._turn_body(body['task'], message_key='input')
    request.update(provider=body['provider'], model=body['model'],
                   model_options={'reasoning': {'enabled': True, 'effort': 'low'}})
    result = peer._request(base + '/v1/runs', credential, method='POST', body=request,
                           headers={'Idempotency-Key': body['idempotency_key']})
    if not re.fullmatch(r'run_[A-Za-z0-9_-]{8,120}', str(result.get('run_id', ''))):
        raise ValueError('Native run handle missing; do not replay')
    return {'peer': name, 'profile': profile, 'session_id': None, 'run_id': result['run_id'],
            'status': result.get('status') or 'started', 'idempotency_key': body['idempotency_key'],
            'replayed': result.get('replayed') is True, 'requested_runtime': {'provider': body['provider'], 'model': body['model']}}


def main():
    raw = sys.stdin.buffer.read(65537)
    if len(raw) > 65536:
        raise ValueError('Request too large')
    body = json.loads(raw)
    home = pathlib.Path.home() / '.hermes'
    sys.path.insert(0, str(home / 'hermes-agent'))
    os.environ['HERMES_HOME'] = str(home)
    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        import hermes_bootstrap  # noqa: F401
        from dotenv import load_dotenv
        # Match the installed Hermes CLI's profile-local credential bootstrap.
        # load_dotenv preserves existing process values and never prints secrets.
        load_dotenv(home / '.env')
        from hermes_cli.subcommands import peer
        result = submit(body, peer)
    print(json.dumps(result, separators=(',', ':')))


if __name__ == '__main__':
    try:
        main()
    except Exception:
        # Do not leak API credentials, source content or provider diagnostics.
        print('{"error":"preparation_run_acknowledgement_unavailable"}')
        raise SystemExit(1)
