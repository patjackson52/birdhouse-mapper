"""Copy account data directly between two authenticated psql processes."""
import json
import re
import subprocess

TABLES = ("users", "identities", "schema_migrations")
EMPTY = set("""sessions refresh_tokens one_time_tokens flow_state audit_log_entries mfa_challenges
 mfa_amr_claims saml_relay_states oauth_authorizations oauth_consents webauthn_challenges
 oauth_client_states""".split())
STABLE = {
    "users": set("""instance_id id aud role email encrypted_password email_confirmed_at invited_at
      last_sign_in_at raw_app_meta_data raw_user_meta_data is_super_admin created_at updated_at phone
      phone_confirmed_at banned_until deleted_at is_sso_user is_anonymous confirmed_at""".split()),
    "identities": set("id provider_id user_id identity_data provider last_sign_in_at created_at updated_at email".split()),
    "schema_migrations": {"version"},
}
RESET = {
    **dict.fromkeys("""confirmation_token recovery_token email_change_token email_change_token_current
       email_change_token_new email_change phone_change phone_change_token reauthentication_token""".split(), "''"),
    **dict.fromkeys("""confirmation_sent_at recovery_sent_at email_change_sent_at phone_change_sent_at
       reauthentication_sent_at""".split(), "NULL"),
    "email_change_confirm_status": "0",
}
CONTRACT = """
SELECT
 EXISTS (SELECT FROM pg_trigger WHERE tgrelid='auth.users'::regclass AND NOT tgisinternal
   AND tgenabled IN ('O','A') AND tgname='on_auth_user_created'
   AND tgfoid='public.handle_new_user()'::regprocedure AND tgtype=5)
 AND EXISTS (SELECT FROM pg_constraint WHERE conrelid='auth.identities'::regclass
   AND confrelid='auth.users'::regclass AND contype='f' AND convalidated)
 AND EXISTS (SELECT FROM pg_constraint WHERE conrelid='auth.users'::regclass AND contype='p')
 AND EXISTS (SELECT FROM pg_proc WHERE oid='auth.uid()'::regprocedure);
"""


def projections(table, columns):
    # Fail closed on new GoTrue columns until classified. Generated columns are
    # calculated by the restored schema, and PostgreSQL rejects explicit writes.
    result = {}
    for name, generated in columns:
        if generated:
            continue
        if name in STABLE[table]:
            result[name] = f'"{name}"'
        elif table == "users" and name in RESET:
            result[name] = RESET[name]
        else:
            raise RuntimeError(f"Unclassified auth.{table} column {name}; review before import.")
    return result


def inspect(query):
    if query(CONTRACT) != "t":
        raise RuntimeError("Source is missing its expected signup trigger or identity constraints.")
    # Encrypted (project-key-bound) hashes cannot be used by a different GoTrue instance.
    if query("""SELECT EXISTS (SELECT FROM auth.users WHERE nullif(encrypted_password,'') IS NOT NULL
          AND encrypted_password !~ '^\\$2[aby]\\$[0-9]{2}\\$[./A-Za-z0-9]{53}$')""") == "t":
        raise RuntimeError("Source has nonstandard or encrypted password hashes; verify staging compatibility.")
    if query("""SELECT EXISTS(SELECT FROM auth.identities WHERE identity_data::text
            ~* '"(access_token|refresh_token|id_token|client_secret|provider_token|provider_refresh_token)"[[:space:]]*:')""") == "t":
        raise RuntimeError("Identity metadata contains credential fields; review a sanitized mapping.")
    schema = json.loads(query("""SELECT json_object_agg(table_name, cols) FROM (
      SELECT c.relname AS table_name, json_agg(json_build_array(a.attname,a.attgenerated<>'')
        ORDER BY a.attnum) cols FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
      WHERE c.relnamespace='auth'::regnamespace AND c.relkind IN ('r','p')
        AND a.attnum>0 AND NOT a.attisdropped GROUP BY c.relname) s"""))
    for table in schema.keys() - set(TABLES) - EMPTY:
        if not re.fullmatch(r"[a-zA-Z_][a-zA-Z_0-9]*", table):
            raise RuntimeError("Unexpected auth table name.")
        if query(f'SELECT EXISTS (SELECT FROM auth."{table}")') == "t":
            raise RuntimeError(f"Populated auth.{table} requires a dedicated migration.")
    return {table: projections(table, schema[table]) for table in TABLES}


def select_rows(table, columns, sanitize):
    select = ", ".join(f'{expr} AS "{name}"' if sanitize else f'"{name}"'
                       for name, expr in columns.items())
    return f'SELECT {select} FROM auth."{table}"'


def audit(table, columns, sanitize):
    return f"""SELECT 'auth.{table}', count(*),
      md5(coalesce(string_agg(hash,'' ORDER BY hash COLLATE "C"),'')) FROM (
        SELECT md5(to_jsonb(r)::text) AS hash FROM ({select_rows(table, columns, sanitize)}) r) digests"""


def transfer(psql, source_env, target_input, prefix, columns):
    for table, fields in columns.items():
        names = ", ".join(f'"{name}"' for name in fields)
        target_input.write(f'COPY auth."{table}" ({names}) FROM STDIN;\n'.encode())
        target_input.flush()
        # Never write auth rows or password hashes to SQL files, argv or stdout.
        query = prefix + "COPY (" + select_rows(table, fields, True) + ") TO STDOUT;"
        producer = subprocess.run(psql, env=source_env, input=query.encode(),
                                  stdout=target_input, stderr=subprocess.DEVNULL)
        if producer.returncode:
            raise RuntimeError(f"Failed to stream auth.{table}.")
        target_input.write(b"\\.\n")
