"""One bounded public extraction using the existing Hermes Codex login.

No tools or secondary provider. SDK retries are disabled: an uncertain terminal
outcome remains unknown in the caller's durable reservation.
"""
import contextlib
import hashlib
import io
import json
import os
import pathlib
import sys

SYSTEM_SHA256 = '600fce02c9c9384fc460837a78b1afaee4ffb2dd4e1d736767ebc3791146f5ce'


def main():
    started = False
    try:
        raw = sys.stdin.buffer.read(8193)
        if len(raw) > 8192:
            raise ValueError('request bound')
        body = json.loads(raw)
        messages = body['messages']
        if (set(body) != {'messages'} or len(messages) != 2
                or [m['role'] for m in messages] != ['system', 'user']
                or any(set(m) != {'role', 'content'} for m in messages)
                or hashlib.sha256(messages[0]['content'].encode()).hexdigest() != SYSTEM_SHA256):
            raise ValueError('public prompt guard')
        home = pathlib.Path.home() / '.hermes'
        sys.path.insert(0, str(home / 'hermes-agent'))
        os.environ['HERMES_HOME'] = str(home)
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            import hermes_bootstrap  # noqa: F401
            import agent.auxiliary_client as auxiliary
            from agent.auxiliary_client import resolve_provider_client
            captured = {}
            parse_terminal = auxiliary._parse_codex_final_response

            def capture_terminal(final):
                for key in ('id', 'model', 'status', 'usage'):
                    captured[key] = final.get(key) if isinstance(final, dict) else getattr(final, key, None)
                return parse_terminal(final)

            # The existing chat wrapper drops response ID. Capture its native
            # terminal response inside this one short-lived helper only.
            auxiliary._parse_codex_final_response = capture_terminal
            client, model = resolve_provider_client('openai-codex', 'gpt-5.6-sol', api_mode='codex_responses')
            if client is None or model != 'gpt-5.6-sol':
                raise ValueError('dedicated provider unavailable')
            from urllib.parse import urlparse
            origin = urlparse(str(client._real_client.base_url))
            if origin.scheme != 'https' or origin.hostname != 'chatgpt.com':
                raise ValueError('dedicated endpoint mismatch')
            client.chat.completions._client = client._real_client.with_options(max_retries=0)
            started = True
            # Codex currently drops max_tokens because its subscription endpoint
            # rejects a provider-side cap. The Node caller records that scope
            # honestly and admits only responses within the 256-token limit.
            reply = client.chat.completions.create(model=model, messages=messages,
                max_tokens=256, timeout=40, extra_body={'reasoning': {'effort': 'low'}})
        usage = captured['usage']
        if hasattr(usage, 'model_dump'):
            usage = usage.model_dump()
        if captured['status'] != 'completed' or reply.choices[0].finish_reason != 'stop':
            raise ValueError('terminal incomplete')
        return {'state': 'completed', 'response_id': captured['id'], 'response_model': captured['model'],
                'quota_usage': {k: usage[k] for k in ('input_tokens', 'output_tokens', 'total_tokens')},
                'result': reply.choices[0].message.content}
    except Exception as error:
        # An explicit HTTP rejection cannot have produced model output. Network
        # failures and unknown exceptions after submission remain unknown.
        status = getattr(error, 'status_code', None)
        rejected = status in (400, 401, 403, 404, 413, 422, 429)
        return {'state': 'failed' if not started or rejected else 'unknown',
                'inference_started': False if not started or rejected else None}


if __name__ == '__main__':
    print(json.dumps(main(), separators=(',', ':')))
