#!/usr/bin/env python3
"""One-shot public HTTP checks from a separate real network; exact cleanup.

Run only after the exclusive browser timing window is released. The temporary
Cloud Run Job has no project roles, secrets, DB access, cookies or warm-up path.
Its sole stdout record is the closed aggregate schema in remote.mjs.
"""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import time

PROJECT = 'birdhouse-mapper'
REGION = 'us-east1'
JOB = 'fairbanks-cache-public-probe'
SA_NAME = 'fairbanks-cache-public-probe'
SA = SA_NAME + '@' + PROJECT + '.iam.gserviceaccount.com'
DIRECTORY = Path('/Volumes/FairbanksMigration/update-cache')
GCLOUD = '/opt/homebrew/share/google-cloud-sdk/bin/gcloud'
LEASE = DIRECTORY / 'remote-probe-lease.json'


def command(args, *, allow_failure=False, timeout=60):
    result = subprocess.run([GCLOUD, *args, '--project', PROJECT, '--quiet'],
                            capture_output=True, text=True, timeout=timeout)
    # Diagnostics can contain provider identifiers; retain encrypted only.
    with (DIRECTORY / 'remote-probe-operator.log').open('a') as output:
        output.write(result.stdout + result.stderr)
    if result.returncode and not allow_failure:
        raise RuntimeError('remote_probe_operator_failed')
    return result


def resources_absent():
    # Deleted IAM accounts can return an ambiguous403 from get/describe. A
    # successful scoped inventory is positive evidence of active absence.
    jobs = json.loads(command(['run', 'jobs', 'list', '--region', REGION,
                              '--format=json(metadata.name)']).stdout)
    accounts = json.loads(command(['iam', 'service-accounts', 'list',
                                  '--format=json(email)']).stdout)
    return not any(row.get('metadata', {}).get('name', '').split('/')[-1] == JOB
                   for row in jobs) and not any(row.get('email') == SA for row in accounts)


def cleanup():
    expected = {'project': PROJECT, 'job': JOB, 'serviceAccount': SA}
    if not LEASE.is_file() or json.loads(LEASE.read_text()) != expected:
        raise RuntimeError('exact_probe_ownership_lease_required')
    command(['run', 'jobs', 'delete', JOB, '--region', REGION], allow_failure=True)
    command(['iam', 'service-accounts', 'delete', SA], allow_failure=True)
    # Transport/authorization failures are errors, never evidence of absence.
    removed = resources_absent()
    if removed: LEASE.unlink()
    return removed


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=['run', 'cleanup'])
    args = parser.parse_args()
    if not os.path.ismount(DIRECTORY.parent) or DIRECTORY.is_symlink():
        raise RuntimeError('encrypted_operator_volume_required')
    if args.operation == 'cleanup':
        removed = cleanup()
        print(json.dumps({'remoteProbeResourcesRemoved': removed}))
        if not removed: raise RuntimeError('exact_probe_cleanup_not_proven')
        return
    if LEASE.exists(): raise RuntimeError('reconcile_prior_probe_before_run')
    # Fail closed rather than taking over pre-existing resources with these names.
    if not resources_absent(): raise RuntimeError('unexpected_existing_probe_resource')
    with LEASE.open('x') as output:
        output.write(json.dumps({'project': PROJECT, 'job': JOB, 'serviceAccount': SA}))
    LEASE.chmod(0o600)
    removed = False
    try:
        command(['iam', 'service-accounts', 'create', SA_NAME,
                 '--display-name=Temporary public cache network probe'])
        data = json.loads((DIRECTORY / 'api-config.json').read_text())
        image = data['spec']['template']['spec']['containers'][0]['image']
        if not image.startswith('us-east1-docker.pkg.dev/birdhouse-mapper/') or '@sha256:' not in image:
            raise RuntimeError('pinned_isolated_image_required')
        source = Path(__file__).with_name('remote.mjs').read_text()
        document = {'apiVersion': 'run.googleapis.com/v1', 'kind': 'Job',
            'metadata': {'name': JOB}, 'spec': {'template': {'spec': {'taskCount': 1,
            'template': {'spec': {'maxRetries': 0, 'timeoutSeconds': '60',
                'serviceAccountName': SA, 'containers': [{'image': image,
                    'command': ['node'], 'args': ['--input-type=module', '-e', source],
                    'resources': {'limits': {'cpu': '1', 'memory': '512Mi'}}}]}}}}}}
        manifest = DIRECTORY / 'remote-probe-job.json'
        manifest.write_text(json.dumps(document)); manifest.chmod(0o600)
        command(['run', 'jobs', 'replace', str(manifest), '--region', REGION])
        start = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
        command(['run', 'jobs', 'execute', JOB, '--region', REGION, '--wait'],
                allow_failure=True, timeout=180)
        query = ('resource.type="cloud_run_job" AND resource.labels.job_name="' + JOB +
                 '" AND timestamp>="' + start + '" AND (textPayload:"remote-http-public-cache-v1"'
                 ' OR jsonPayload.proof="remote-http-public-cache-v1")')
        results = []
        for _ in range(12):
            logs = command(['logging', 'read', query, '--limit=10', '--format=json'])
            results = []
            for entry in json.loads(logs.stdout):
                value = entry.get('jsonPayload')
                if not isinstance(value, dict) and entry.get('textPayload', '').startswith('{'):
                    value = json.loads(entry['textPayload'])
                if isinstance(value, dict) and value.get('proof') == 'remote-http-public-cache-v1':
                    results.append(value)
            if results: break
            time.sleep(5)
        if len(results) != 1 or results[0].get('proof') != 'remote-http-public-cache-v1':
            raise RuntimeError('one_exact_closed_probe_record_required')
        result = results[0]
        allowed = {'schema', 'proof', 'networkOrigin', 'colos', 'currentNoStore',
            'manifestImmutable', 'componentImmutable', 'manifestHashMatches',
            'componentHashMatches', 'currentBodyVersionMatches', 'preparedHtml',
            'bodiesAvailable', 'cacheStatusesValid', 'immutableCacheStatuses',
            'publicBodiesOnly', 'passed'}
        if set(result) - allowed or not isinstance(result.get('passed'), bool):
            raise RuntimeError('closed_remote_schema_required')
        (DIRECTORY / 'remote-probe-result.json').write_text(json.dumps(result))
    finally:
        removed = cleanup()
    print(json.dumps({**result, 'temporaryResourcesRemoved': removed}))
    if not removed: raise RuntimeError('exact_probe_cleanup_not_proven')
    if result.get('passed') is not True: sys.exit(1)


if __name__ == '__main__':
    try:
        main()
    except Exception:
        # Never print provider responses, script arguments or exception text.
        print(json.dumps({'remoteProbeFailed': True, 'rawValuesPrinted': False}))
        sys.exit(1)
