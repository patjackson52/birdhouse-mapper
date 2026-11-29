#!/usr/bin/env python3
"""Prepare/clean exact disposable freshness principals and one public marker.

Reuses the independently guarded review harness; all raw state stays encrypted.
Do not run during another review's original-record preservation window.
"""
import argparse
import json
import math
import os
from pathlib import Path
import sys

os.environ['PATH']='/opt/homebrew/opt/libpq/bin:/Users/patrick/.nvm/versions/node/v24.13.0/bin:'+os.environ['PATH']
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/review-update-cache'))
from review_auth import API, AuthReview, atomic, uid  # noqa:E402
from review_edge import HOST, require  # noqa:E402

DIRECTORY = Path('/Volumes/FairbanksMigration/update-cache')


def world(latitude, longitude, zoom):
    sine = math.sin(math.radians(latitude))
    size = 256 * 2 ** zoom
    return (longitude + 180) / 360 * size, (.5 - math.log((1 + sine) / (1 - sine)) / (4 * math.pi)) * size


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=['prepare', 'cleanup'])
    args = parser.parse_args()
    review = AuthReview(DIRECTORY)
    config_path = DIRECTORY / 'freshness-config.json'
    if args.operation == 'cleanup':
        require(review.state is not None, 'freshness_manifest_required')
        if config_path.exists():
            config = json.loads(config_path.read_text())
            require(config['fixture']['runId'] == review.state['run'] and config['fixture']['itemId'] == review.state['marker'], 'freshness_cleanup_identity')
        if not review.state['viewer'].get('removed'):review.remove_user('viewer')
        result = review.finish()
        config_path.unlink(missing_ok=True)
        print(json.dumps({'freshnessFixtureCleanup': result, 'rawValuesPrinted': False}))
        return
    require(review.state is None and not config_path.exists(), 'other_fixture_window_must_be_released')
    review.prepare()
    state = review.state
    snapshot = json.loads(review.sql('SELECT edge.public_snapshot();'))
    prop = snapshot['property']
    center = world(prop['lat'], prop['lng'], prop['zoom'])
    candidates = []
    for row in snapshot['markers']:
        point = world(row['latitude'], row['longitude'], prop['zoom'])
        if abs(point[0] - center[0]) < 350 and abs(point[1] - center[1]) < 150:
            candidates.append((math.dist(point, center), row, point))
    candidates.sort(key=lambda entry: entry[0])
    require(len(candidates) >= 2, 'two_public_positions_inside_initial_viewport_required')
    first = candidates[0]
    second = next((entry for entry in candidates[1:] if math.dist(entry[2], first[2]) > 15), None)
    require(second is not None, 'distinct_rendered_positions_required')
    positions = [{'latitude': entry[1]['latitude'], 'longitude': entry[1]['longitude']} for entry in [first, second]]
    item = {'id': state['marker'], 'org_id': state['org_id'], 'property_id': state['property_id'],
            'item_type_id': first[1]['item_type_id'], 'created_by': state['admin']['id'],
            'name': 'Cache freshness ' + state['run'], 'description': 'update-cache-review-' + state['run'],
            'status': 'active', **positions[0]}
    status, raw, _ = review.call('POST', '/rest/v1/items?select=*', token=state['admin']['session']['access_token'],
                                 body=item, headers={'Prefer': 'return=representation'})
    require(status == 201, 'freshness_fixture_insert')
    canonical = json.loads(raw)
    require(len(canonical) == 1 and canonical[0]['id'] == item['id'], 'freshness_fixture_canonical_identity')
    snapshot = json.loads(review.sql('SELECT edge.public_snapshot();'))
    require(len(snapshot['markers']) == 8 and any(row['id'] == item['id'] for row in snapshot['markers']), 'freshness_public_scope')
    config = {'target': 'update-cache', 'protocol': 'durable-public-v1', 'origin': 'https://' + HOST, 'apiOrigin': API,
              'credentials': {'anonKey': review.credentials['anon'], 'accessToken': state['admin']['session']['access_token'],
                              'publicationSecret': review.credentials['fence']},
              'fixture': {'runId': state['run'], 'orgId': state['org_id'], 'propertyId': state['property_id'],
                          'itemId': item['id'], 'itemTypeId': item['item_type_id'], 'initialRecord': canonical[0],
                          'expectedMarkers': snapshot['markers'], 'positions': positions},
              'profile': 'desktop', 'location': 'local'}
    atomic(config_path, config)
    print(json.dumps({'freshnessFixturePrepared': True, 'syntheticAccounts': 2, 'fixtureMarkerCount': 1,
                      'expectedPublicMarkerCount': 8, 'distinctViewportPositions': 2, 'rawValuesPrinted': False}))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        import traceback
        diagnostic=DIRECTORY/'freshness-fixture-error.log'
        if DIRECTORY.is_dir():
            diagnostic.write_text(traceback.format_exc());diagnostic.chmod(0o600)
        # Only a fixed symbolic review category may leave this operator process.
        print(json.dumps({'freshnessFixtureOperationFailed': True, 'category': type(error).__name__}))
        raise SystemExit(1)
