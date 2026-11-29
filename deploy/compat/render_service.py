#!/usr/bin/env python3
"""Emit Cloud Run v1 Service JSON (valid YAML). Only secret references are emitted."""
import argparse
import json
import re


def render(args):
    if not re.fullmatch(r'https://[a-z0-9-]+\.pages\.dev', args.site):
        raise ValueError('site must be an exact staging Pages origin')
    if not re.fullmatch(r'https://[a-z0-9.-]+\.run\.app', args.api):
        raise ValueError('api must be the exact staging Cloud Run origin')
    if not re.fullmatch(r'[a-z0-9.-]+-docker\.pkg\.dev/[a-z0-9./_-]+@sha256:[0-9a-f]{64}', args.image):
        raise ValueError('supply an Artifact Registry gateway image pinned by digest')
    if not re.fullmatch(r'https://[a-z0-9.-]+', args.s3_endpoint):
        raise ValueError('supply the TLS S3 origin')
    if not re.fullmatch(r'[1-9][0-9]*', args.secret_version):
        raise ValueError('supply a numeric Secret Manager version')
    def container(name, image, config, secrets, probe):
        env = [{'name': key, 'value': str(value)} for key, value in config.items()]
        env += [{'name': key, 'valueFrom': {'secretKeyRef':{
            'name': 'fairbanks-staging-' + value, 'key': args.secret_version
        }}} for key, value in secrets.items()]
        return {'name': name, 'image': image, 'env': env, 'resources': {'limits':{
            'cpu':'1','memory':'512Mi'}}, 'startupProbe':{**probe, 'periodSeconds':4,
            'timeoutSeconds':3,'failureThreshold':40}}
    gateway = container('gateway', args.image, {
        'STAGING_SITE_URL': args.site,'STAGING_API_URL':args.api
    }, {'ANON_KEY':'anon-jwt','SERVICE_KEY':'service-jwt'}, {'tcpSocket':{'port':8080}})
    gateway['ports'] = [{'name':'http1','containerPort':8080}]
    rest = container('rest', 'postgrest/postgrest:v14.5', {
        'PGRST_SERVER_PORT':'3000','PGRST_DB_SCHEMAS':'public',
        'PGRST_ADMIN_SERVER_PORT':'3001','PGRST_ADMIN_SERVER_HOST':'0.0.0.0',
        'PGRST_DB_EXTRA_SEARCH_PATH':'public,extensions','PGRST_DB_MAX_ROWS':'1000',
        'PGRST_DB_ANON_ROLE':'anon','PGRST_DB_POOL':'4',
        'PGRST_LOG_LEVEL':'crit','PGRST_LOG_QUERY':'false',
        'PGSSLROOTCERT':'/etc/fairbanks-db-ca/root.pem'
    }, {'PGRST_DB_URI':'authenticator-dsn','PGRST_JWT_SECRET':'jwt-signing-secret'},
       {'httpGet':{'path':'/ready','port':3001}})
    rest['volumeMounts'] = [{'name':'postgres-root-ca','mountPath':'/etc/fairbanks-db-ca'}]
    auth_config = {
        'GOTRUE_API_HOST':'0.0.0.0','GOTRUE_API_PORT':'9999','GOTRUE_DB_DRIVER':'postgres',
        'API_EXTERNAL_URL':args.api + '/auth/v1','GOTRUE_JWT_ISSUER':args.api + '/auth/v1',
        'GOTRUE_SITE_URL':args.site,
        'GOTRUE_URI_ALLOW_LIST':args.site + '/api/auth/callback**',
        'GOTRUE_JWT_ADMIN_ROLES':'service_role','GOTRUE_JWT_AUD':'authenticated',
        'GOTRUE_JWT_DEFAULT_GROUP_NAME':'authenticated','GOTRUE_JWT_EXP':'3600',
        'GOTRUE_DB_MAX_POOL_SIZE':'4', 'GOTRUE_EXTERNAL_EMAIL_ENABLED':'true',
        'GOTRUE_LOG_FILE':'/dev/null','GOTRUE_LOG_LEVEL':'panic','GOTRUE_LOG_SQL':'none',
        'GOTRUE_AUDIT_LOG_DISABLE_POSTGRES':'true',
        'GOTRUE_DISABLE_SIGNUP':'false','GOTRUE_MAILER_AUTOCONFIRM':'false',
        'GOTRUE_EXTERNAL_GOOGLE_ENABLED':'false' if getattr(args, 'disable_google', False) else 'true',
        'GOTRUE_EXTERNAL_GOOGLE_REDIRECT_URI':args.api + '/auth/v1/callback',
        'GOTRUE_SMTP_PORT':str(args.smtp_port),'GOTRUE_SMTP_SENDER_NAME':'Fairbanks Staging'
    }
    for flow in ['INVITE','CONFIRMATION','RECOVERY','EMAIL_CHANGE']:
        auth_config['GOTRUE_MAILER_URLPATHS_' + flow] = '/auth/v1/verify'
    auth_secrets = {
        'GOTRUE_DB_DATABASE_URL':'auth-admin-dsn','GOTRUE_JWT_SECRET':'jwt-signing-secret',
        'GOTRUE_SMTP_ADMIN_EMAIL':'smtp-from','GOTRUE_SMTP_HOST':'smtp-host',
        'GOTRUE_SMTP_USER':'smtp-user','GOTRUE_SMTP_PASS':'smtp-password'
    }
    if not getattr(args, 'disable_google', False):
        auth_secrets.update(GOTRUE_EXTERNAL_GOOGLE_CLIENT_ID='google-client-id',
                            GOTRUE_EXTERNAL_GOOGLE_SECRET='google-client-secret')
    auth = container('auth','supabase/gotrue:v2.199.0', auth_config, auth_secrets,
                     {'httpGet':{'path':'/health','port':9999}})
    storage = container('storage','supabase/storage-api:v1.100.0', {
        'SERVER_PORT':'5000','POSTGREST_URL':'http://127.0.0.1:3000','STORAGE_BACKEND':'s3',
        'STORAGE_PUBLIC_URL':args.api,'REQUEST_ALLOW_X_FORWARDED_PATH':'true',
        'GLOBAL_S3_ENDPOINT':args.s3_endpoint,'GLOBAL_S3_BUCKET':args.s3_bucket,
        'GLOBAL_S3_FORCE_PATH_STYLE':'true','REGION':args.s3_region, 'AWS_REGION':args.s3_region,
        'TENANT_ID':'fairbanks-staging','FILE_SIZE_LIMIT':'52428800','ENABLE_IMAGE_TRANSFORMATION':'false',
        'DB_SUPER_USER':'supabase_storage_admin','DB_INSTALL_ROLES':'false',
        'STORAGE_S3_REQUEST_CHECKSUM_CALCULATION':'WHEN_REQUIRED',
        'STORAGE_S3_RESPONSE_CHECKSUM_VALIDATION':'WHEN_REQUIRED',
        'LOG_LEVEL':'silent','LOGFLARE_ENABLED':'false','TRACING_ENABLED':'false'
    }, {'DATABASE_URL':'storage-admin-dsn','AUTH_JWT_SECRET':'jwt-signing-secret',
        'PGRST_JWT_SECRET':'jwt-signing-secret','ANON_KEY':'anon-jwt','SERVICE_KEY':'service-jwt',
        'AWS_ACCESS_KEY_ID':'s3-key-id','AWS_SECRET_ACCESS_KEY':'s3-access-key'},
        {'httpGet':{'path':'/status','port':5000}})
    return {'apiVersion':'serving.knative.dev/v1','kind':'Service','metadata':{'name':'fairbanks-compat-staging'},
        'spec':{'template':{'metadata':{'annotations':{'autoscaling.knative.dev/minScale':'0',
        'autoscaling.knative.dev/maxScale':'2','run.googleapis.com/execution-environment':'gen2',
        'run.googleapis.com/container-dependencies':json.dumps({'gateway':['auth','rest','storage']})}},
        'spec':{'containerConcurrency':16,'timeoutSeconds':120,'serviceAccountName':args.service_account,
        'containers':[gateway,rest,auth,storage],
        'volumes':[{'name':'postgres-root-ca','secret':{'secretName':'fairbanks-staging-postgres-root-ca',
                    'items':[{'key':args.secret_version,'path':'root.pem'}]}}]}}}}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ['site','api','image','s3-endpoint','s3-bucket','s3-region','service-account','secret-version']:
        parser.add_argument('--' + name, required=True)
    parser.add_argument('--smtp-port', type=int, default=587)
    parser.add_argument('--disable-google', action='store_true',
                        help='Stage password workflows while a separate Google OAuth client is pending.')
    print(json.dumps(render(parser.parse_args()), indent=2))
