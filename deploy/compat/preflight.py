#!/usr/bin/env python3
"""Validate the API secret set in memory; reads secret values only from the environment."""
import base64
import hashlib
import hmac
import json
import os
import time
from urllib.parse import parse_qs, unquote, urlsplit

ROLES = {'PGRST_DB_URI':'authenticator','GOTRUE_DB_DATABASE_URL':'supabase_auth_admin',
         'DATABASE_URL':'supabase_storage_admin'}


def unbase64(part):
    return base64.b64decode(part + '=' * (-len(part) % 4), altchars=b'-_', validate=True)


def validate(env):
    key = env['JWT_SECRET'].encode()
    if len(key) < 32:
        raise ValueError('JWT_SECRET is too short')
    for name, role in [('ANON_KEY','anon'),('SERVICE_KEY','service_role')]:
        try:
            header, body, signature = env[name].split('.')
            claims = json.loads(unbase64(body))
            signed = hmac.digest(key, (header + '.' + body).encode('ascii'), hashlib.sha256)
            valid = (json.loads(unbase64(header)).get('alg') == 'HS256'
                     and hmac.compare_digest(signed, unbase64(signature))
                     and claims['role'] == role and claims['exp'] > time.time()
                     and claims.get('nbf', 0) <= time.time()
                     and claims.get('ref') == ('fairbanks-production' if env.get('STAGING_SITE_URL') == 'https://www.fairbankseagle.org' else 'fairbanks-staging'))
        except (ValueError, KeyError, TypeError, UnicodeError):
            valid = False
        if not valid:
            raise ValueError(name + ' requires a valid unexpired HS256 Fairbanks staging token with the expected role')
    target = None
    for name, role in ROLES.items():
        db = urlsplit(env[name])
        if (db.scheme not in ('postgres','postgresql') or not db.hostname
                or not db.hostname.endswith('.neon.tech') or unquote(db.username or '') != role
                or not db.password or db.path != '/fairbanks_staging'
                or db.fragment or parse_qs(db.query, keep_blank_values=True, strict_parsing=True) != {'sslmode':['verify-full']}):
            raise ValueError(name + ' requires a dedicated TLS-verified Neon staging role DSN')
        if target and target != (db.hostname, db.port or 5432):
            raise ValueError('role DSNs must all point to the same staging endpoint')
        target = (db.hostname, db.port or 5432)


if __name__ == '__main__':
    try:
        validate(os.environ)
    except (KeyError, ValueError) as exc:
        # Never print a URL/parser exception or secret.
        raise SystemExit('Invalid or missing staging secret set. Check the JWTs and the three role DSNs.') from None
    print('Validated both staging JWT signatures, expiry, roles and three matching Neon endpoint DSNs.')
