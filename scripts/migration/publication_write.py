#!/usr/bin/env python3
"""Run an isolated-clone SQL/import writer under acknowledged durable publication.

All configuration, SQL, diagnostics and subprocess output stay on the mounted
operator-owned encrypted volume. No credential literals enter SQL or argv.
The wrapper never retries a business command; recovery republishes its outcome.
"""
import argparse
import json
import os
from pathlib import Path
import ssl
import subprocess
import threading
import time
import urllib.request
import uuid
from urllib.parse import urlsplit
from stage_database import connection, PSQL

VOLUME = Path('/Volumes/FairbanksMigration')
HOST = 'fairbanks-eagle-update-cache.patjackson52.workers.dev'


def private(path):
    path = Path(path).resolve()
    if not VOLUME.is_mount() or VOLUME not in path.parents or path.is_symlink() or not path.is_file() or path.stat().st_mode & 0o077:
        raise ValueError('Expected an encrypted 0600 regular input')
    return path


def capture(args):
    result = subprocess.run(args, capture_output=True, timeout=90, text=True)
    if result.returncode:
        raise ValueError('Independent branch control check failed')
    return result.stdout.strip()


class PublicationIntent:
    def __init__(self, operator, credentials):
        self.operator = private(operator)
        self.directory = self.operator.parent
        self.cfg = json.loads(self.operator.read_text())
        self.creds = json.loads(private(credentials).read_text())
        cfg = self.cfg
        if cfg['project'] != 'cool-butterfly-16015424' or (cfg['branchName'],cfg['publicHost']) not in (
            ('fairbanks-cache-20261128', HOST), ('fairbanks-live-20261129','www.fairbankseagle.org')):
            raise ValueError('Dedicated update-cache clone required')
        branch = json.loads(capture(['neonctl', 'branches', 'get', cfg['branchName'], '--project-id', cfg['project'], '--output', 'json', '--no-analytics']))
        if isinstance(branch, dict):
            branch = branch.get('branch', branch)
        if isinstance(branch, list):
            branch = branch[0] if len(branch) == 1 else {}
        if branch.get('id') != cfg['branch']:
            raise ValueError('Branch identity changed')
        independently_resolved = capture(['neonctl', 'connection-string', cfg['branchName'], '--project-id', cfg['project'], '--database-name', 'fairbanks_staging', '--role-name', 'fairbanks_staging_owner', '--ssl', 'verify-full'])
        if urlsplit(independently_resolved).hostname != urlsplit(cfg['ownerDsn']).hostname:
            raise ValueError('Database endpoint identity changed')
        self.nonce = str(uuid.uuid4())
        self.stop = threading.Event()
        self.renewal_failed = False
        self.ssl = ssl.create_default_context(cafile='/etc/ssl/cert.pem')

    def request(self, path, action=None):
        headers = {'Authorization': 'Bearer ' + self.creds['fence'], 'User-Agent': 'Fairbanks-Durable-Writer/1.0'}
        if action:
            headers.update({'x-fence-action': action, 'x-fence-nonce': self.nonce})
        else:
            headers['x-publication-ticket'] = self.nonce
        request = urllib.request.Request('https://' + self.cfg['publicHost'] + path, method='POST', data=b'', headers=headers)
        with urllib.request.urlopen(request, timeout=25, context=self.ssl) as response:
            return None if response.status == 204 else json.load(response)

    def _renew(self):
        while not self.stop.wait(40):
            try:
                self.request('/_edge/fence', 'renew')
            except Exception:
                self.renewal_failed = True
                # Do not create a replacement intent or retry the business write.

    def __enter__(self):
        self.request('/_edge/fence', 'begin')
        self.thread = threading.Thread(target=self._renew, daemon=True)
        self.thread.start()
        return self

    def __exit__(self, exc_type, exc, tb):
        self.stop.set()
        self.thread.join(timeout=30)
        try:
            self.request('/_edge/fence', 'end')
        except Exception:
            # Persist only an opaque recovery ticket. The Worker's acknowledged
            # initial job/alarm survives this operator process and a lost ACK.
            path = self.directory / 'publication-recovery.json'
            path.write_text(json.dumps({'ticket': self.nonce, 'requiresStatusCheck': True}))
            path.chmod(0o600)
        return False

    def wait_published(self, timeout=120):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            state = self.request('/_edge/publication-status')
            if state.get('state') == 'published':
                return True
            time.sleep(0.5)
        return False


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--operator', required=True)
    parser.add_argument('--credentials', required=True)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--sql-file')
    group.add_argument('--command-json', help='Encrypted JSON array of an existing import/admin command; no shell evaluation')
    args = parser.parse_args()
    intent = PublicationIntent(args.operator, args.credentials)
    if args.sql_file:
        sql = private(args.sql_file).read_text()
        command, data = PSQL, 'BEGIN;\n' + sql + '\nCOMMIT;\n'
        env = connection(intent.cfg['ownerDsn'], False)
    else:
        command = json.loads(private(args.command_json).read_text())
        if not isinstance(command, list) or not command or any(not isinstance(x, str) for x in command):
            raise ValueError('Expected a command argument array')
        data = None
        env = dict(os.environ, FAIRBANKS_NEON_URL=intent.cfg['ownerDsn'], FAIRBANKS_PUBLICATION_NONCE=intent.nonce)
    with intent:
        with (intent.directory / 'publication-command.log').open('w') as diagnostic:
            result = subprocess.run(command, input=data, env=env, text=True, stdout=diagnostic, stderr=subprocess.STDOUT)
    published = intent.wait_published()
    print(json.dumps({'businessCommandSucceeded': result.returncode == 0, 'publicVersionPublished': published, 'businessCommandRetried': False, 'renewalFailed': intent.renewal_failed}))
    return 0 if result.returncode == 0 and published else 1


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except Exception:
        print('Durable writer failed; review encrypted diagnostics and recovery status. No command was retried.')
        raise SystemExit(1)
