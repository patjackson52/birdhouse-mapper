#!/usr/bin/env python3
"""Render isolated min-zero services from encrypted staging configuration exports.

No provider mutation is performed. Operator data and rendered manifests must
remain on the mounted encrypted migration volume; only aggregate status prints.
"""
import argparse
import json
import os
from pathlib import Path
import re

VOLUME = Path('/Volumes/FairbanksMigration')
HOST = 'fairbanks-eagle-update-cache.patjackson52.workers.dev'
REPOSITORY = 'us-east1-docker.pkg.dev/birdhouse-mapper/fairbanks-staging/'
SHARED = {'smtp-from', 'smtp-host', 'smtp-user', 'smtp-password',
          'google-client-id', 'google-client-secret', 'postgres-root-ca'}


def read(directory, name):
    path = directory / name
    if path.is_symlink() or path.stat().st_mode & 0o077:
        raise ValueError('Expected a private regular input')
    return json.loads(path.read_text())


def value(name, data):
    return {'name': name, 'value': data}


def secret(name, reference, version='1'):
    return {'name': name, 'valueFrom': {'secretKeyRef': {'name': reference, 'key': version}}}


def render(directory, output):
    if not VOLUME.is_mount() or any(VOLUME not in path.parents for path in (directory, output)):
        raise ValueError('Use the mounted encrypted migration volume')
    cloudflare = read(directory, 'cloudflare.json')
    images = read(directory, 'images.json')
    inventory = read(directory, 'inventory.json')
    if cloudflare['host'] != HOST or not re.fullmatch(r'[a-f0-9-]{36}', inventory['property']['id']):
        raise ValueError('Unexpected experiment binding')
    site = 'https://' + HOST
    api = 'https://fairbanks-compat-cache-89400879355.us-east1.run.app'
    web = 'https://fairbanks-cache-89400879355.us-east1.run.app'
    output.mkdir(mode=0o700, parents=True, exist_ok=True)
    for label, name, account, package in [
        ('api', 'fairbanks-compat-cache', 'fairbanks-cache-api', 'compat-cache'),
        ('web', 'fairbanks-cache', 'fairbanks-cache-web', 'app-cache'),
    ]:
        if not re.fullmatch(re.escape(REPOSITORY + package) + r'@sha256:[a-f0-9]{64}', images[label]):
            raise ValueError('Expected a pinned experimental image')
        source = read(directory, 'source-' + label + '-config.json')
        template = source['spec']['template']
        template['metadata'] = {'annotations': {
            key: data for key, data in template['metadata'].get('annotations', {}).items()
            if key in ('run.googleapis.com/container-dependencies',
                       'run.googleapis.com/execution-environment', 'run.googleapis.com/cpu-throttling')
        }}
        if template['metadata']['annotations'].get('run.googleapis.com/cpu-throttling') not in (None, 'true'):
            raise ValueError('Expected request-based billing')
        template['metadata']['annotations'].update({
            'autoscaling.knative.dev/minScale': '0', 'autoscaling.knative.dev/maxScale': '2',
            'run.googleapis.com/startup-cpu-boost': 'true',
        })
        template['spec']['serviceAccountName'] = account + '@birdhouse-mapper.iam.gserviceaccount.com'
        template['spec']['timeoutSeconds'] = 120
        for container in template['spec']['containers']:
            if label == 'web' or container['name'] == 'gateway':
                container['image'] = images[label]
            for env in container.get('env', []):
                if 'valueFrom' in env:
                    ref = env['valueFrom']['secretKeyRef']
                    if not ref['name'].startswith('fairbanks-staging-'):
                        raise ValueError('Use original staging exports as the template')
                    suffix = ref['name'].removeprefix('fairbanks-staging-')
                    if suffix not in SHARED:
                        ref['name'], ref['key'] = 'fairbanks-cache-' + suffix, '1'
                if 'value' in env:
                    env['value'] = env['value'].replace('https://fairbanks-eagle-staging.pages.dev', site)
                    env['value'] = env['value'].replace('fairbanks-eagle-staging.pages.dev', HOST)
                    env['value'] = env['value'].replace('https://fairbanks-compat-staging-89400879355.us-east1.run.app', api)
                    env['value'] = env['value'].replace('birdhouse-mapper-fairbanks-staging-files',
                                                      'birdhouse-mapper-fairbanks-cache-files')
            if label == 'api' and container['name'] == 'gateway':
                container['env'] += [value('PUBLIC_EDGE_FENCE_URL', site + '/_edge/fence'),
                    secret('PUBLIC_EDGE_FENCE_SECRET', 'fairbanks-cache-edge-fence-secret'),
                    value('PUBLIC_MEDIA_PUBLISH_ORIGIN', web),
                    secret('PAGES_ORIGIN_SECRET', 'fairbanks-cache-pages-origin-secret')]
            if label == 'web':
                container['env'] += [value('FAIRBANKS_PUBLIC_EDGE_ENABLED', 'true'),
                    value('PUBLIC_READINESS_PROPERTY_ID', inventory['property']['id']),
                    secret('PUBLIC_EDGE_FENCE_SECRET', 'fairbanks-cache-edge-fence-secret'),
                    secret('PUBLIC_EDGE_ENCODER_DATABASE_URL', 'fairbanks-cache-edge-dsn', '1')]
        manifest = {'apiVersion': 'serving.knative.dev/v1', 'kind': 'Service',
            'metadata': {'name': name, 'annotations': {
                'run.googleapis.com/ingress': 'all', 'run.googleapis.com/maxScale': '2'}},
            'spec': {'template': template, 'traffic': [{'latestRevision': True, 'percent': 100}]}}
        path = output / (label + '-service.json')
        if path.is_symlink():
            raise ValueError('Refusing a linked output')
        path.write_text(json.dumps(manifest))
        path.chmod(0o600)


if __name__ == '__main__':
    os.umask(0o077)
    try:
        parser = argparse.ArgumentParser(description=__doc__)
        parser.add_argument('--operator-dir', required=True, type=Path)
        parser.add_argument('--output-dir', required=True, type=Path)
        args = parser.parse_args()
        render(args.operator_dir.resolve(), args.output_dir.resolve())
        print('Rendered two experiment-only min-zero manifests; no provider changes made.')
    except Exception:
        print('Service rendering failed; check private inputs. No configuration values printed.')
        raise SystemExit(1)
