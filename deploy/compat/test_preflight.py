import base64
import hmac
import json
import time
import unittest

from preflight import ROLES, validate


def encode(value):
    return base64.urlsafe_b64encode(value).decode().rstrip('=')


def fixture():
    secret = 'synthetic-key-' * 4
    def jwt(role):
        header = encode(b'{"alg":"HS256","typ":"JWT"}')
        claims = encode(json.dumps({'role':role,'exp':time.time()+3600,'ref':'fairbanks-staging'}).encode())
        signed = header + '.' + claims
        return signed + '.' + encode(hmac.digest(secret.encode(), signed.encode(), 'sha256'))
    return {'JWT_SECRET':secret,'ANON_KEY':jwt('anon'),'SERVICE_KEY':jwt('service_role'),
        **{k:'postgresql://'+r+':fixture@ep-fixture.neon.tech/fairbanks_staging?sslmode=verify-full' for k,r in ROLES.items()}}


class PreflightTests(unittest.TestCase):
    def test_matched_staging_set(self):
        validate(fixture())

    def test_mismatched_secrets(self):
        env = fixture()
        for name, override in [('SERVICE_KEY',env['ANON_KEY']),('JWT_SECRET','z'*40),
                               ('PGRST_DB_URI',env['DATABASE_URL']),
                               ('DATABASE_URL',env['DATABASE_URL'].replace('fixture.neon','other.neon')),
                               ('DATABASE_URL',env['DATABASE_URL']+'&host=alternate.invalid')]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                validate({**env,name:override})
