#!/usr/bin/env python3
"""Audit and optionally replace source public Storage URLs in cloned presentation data."""
import argparse
import os
import re
from stage_database import connection, query, quote, REF

FIELDS = {
    "orgs": ("logo_url", "favicon_url", "theme"),
    "properties": ("logo_url", "landing_image_url", "about_content", "puck_pages",
                   "puck_root", "puck_pages_draft", "puck_root_draft", "puck_page_meta",
                   "landing_page", "custom_map"),
    "knowledge_items": ("body", "body_html", "cover_image_url"),
    "users": ("avatar_url",),
}
PUBLIC_PATH = "/storage/v1/object/public/"
SOURCE = f"https://{REF}.supabase.co{PUBLIC_PATH}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin", help="HTTPS origin of the isolated staging Storage gateway")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--from-staging", action="store_true",
                        help="Replace the original staging public media origin in a separate performance clone.")
    parser.add_argument("--from-performance", action="store_true",
                        help="Replace completed-performance media references in the isolated update-cache clone.")
    args = parser.parse_args()
    if not (re.fullmatch(r"https://fairbanks-compat-(?:staging|perf|cache)-[a-z0-9-]+(?:\.[a-z0-9-]+)*\.run\.app", args.origin)
            or args.origin == 'https://fairbanks-compat-production-89400879355.us-east1.run.app'):
        parser.error("Expected the Cloud Run HTTPS gateway origin.")
    if args.from_staging and args.from_performance:
        parser.error("Select one source clone origin.")
    if 'fairbanks-compat-cache-' in args.origin and not args.from_performance:
        parser.error("The update-cache clone requires its explicit performance source binding.")
    source = SOURCE
    clone_host = 'fairbanks-eagle-performance.patjackson52.workers.dev'
    if args.from_staging:
        if args.origin != 'https://fairbanks-compat-perf-89400879355.us-east1.run.app':
            parser.error("A staging-to-performance copy requires the exact isolated performance origin.")
        source = 'https://fairbanks-compat-staging-89400879355.us-east1.run.app' + PUBLIC_PATH
    if args.from_performance:
        if args.origin != 'https://fairbanks-compat-cache-89400879355.us-east1.run.app':
            parser.error("A performance-to-cache copy requires the exact isolated update-cache origin.")
        source = 'https://fairbanks-compat-perf-89400879355.us-east1.run.app' + PUBLIC_PATH
        clone_host = 'fairbanks-eagle-update-cache.patjackson52.workers.dev'
    db = connection(os.environ["FAIRBANKS_NEON_URL"], False)
    if query(db, "SELECT current_database();") != "fairbanks_staging":
        raise ValueError("Unexpected target database.")
    if args.from_staging or args.from_performance:
        # The original imported migration DB has no experimental binding.
        # Reject that otherwise similarly named database before any UPDATE.
        if query(db, "SELECT to_regclass('edge.site') IS NOT NULL;") != 't' or query(db,
            "SELECT count(*) FROM edge.site WHERE singleton AND "
            f"host='{clone_host}' "
            "AND source_domain='www.fairbankseagle.org';") != '1':
            raise ValueError("Expected the explicitly bound performance clone.")
    columns = query(db, """SELECT table_name,column_name,udt_name FROM information_schema.columns
        WHERE table_schema='public' AND udt_name IN ('text','varchar','json','jsonb','_text','_varchar','_json','_jsonb')
        AND EXISTS (SELECT FROM information_schema.tables t WHERE t.table_schema='public'
                    AND t.table_type='BASE TABLE' AND t.table_name=columns.table_name)
        ORDER BY 1,2;""")
    commands = ["BEGIN;" if args.apply else "BEGIN READ ONLY;"]
    remaining = []
    for column in columns.splitlines():
        table, field, datatype = column.split("|")
        col = quote(field)
        rel = "public." + quote(table)
        condition = f"strpos({col}::text, '{source}') > 0"
        if not re.fullmatch(r'[a-zA-Z_][a-zA-Z_0-9]*', table) or not re.fullmatch(r'[a-zA-Z_][a-zA-Z_0-9]*', field):
            raise ValueError("Unexpected table or column name. Review remaining Storage URLs manually.")
        remaining.append(f"SELECT 'remaining {table}.{field}', count(*) FROM {rel} WHERE {condition} HAVING count(*)>0;")
        if field not in FIELDS.get(table, ()) or datatype not in ('text','varchar','json','jsonb'):
            continue
        commands.append(f"SELECT '{table}.{field}', count(*) FROM {rel} WHERE {condition};")
        if args.apply:
            # The replacement adds only an HTTPS origin (validated above); document
            # keys, paths, query strings and unrelated or signed URLs stay intact.
            expr = f"replace({col}::text, '{source}', '{args.origin}{PUBLIC_PATH}')"
            commands.append(f"UPDATE {rel} SET {col}=({expr})::{datatype} WHERE {condition};")
    commands.extend(remaining)
    commands.append("COMMIT;")
    print(query(db, "\n".join(commands)))


if __name__ == "__main__":
    main()
