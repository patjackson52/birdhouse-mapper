import base64
import hashlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import restore_storage as s


class Reply(io.BytesIO):
    status = 200


class RestoreTest(unittest.TestCase):
    def test_staging_only_and_key_scope(self):
        url = 'https://fairbanks-compat-staging-123.us-west1.run.app/storage/v1'
        def jwt(role, ref):
            claims = json.dumps({'role':role, 'ref':ref}).encode()
            return 'header.' + base64.urlsafe_b64encode(claims).decode().rstrip('=') + '.signature'
        self.assertEqual(s.Storage(url,jwt('service_role','fairbanks-staging')).base,url)
        self.assertEqual(s.endpoint(url.removesuffix('/storage/v1')),url)
        for value in [url.replace('run.app','run.app.attacker.com'),url.replace('staging','production'),url+'?next=production']:
            with self.assertRaises(ValueError):
                s.endpoint(value)
        for key in [jwt('anon','fairbanks-staging'),jwt('service_role','uptovdyutcpngeeluhwx')]:
            with self.assertRaises(ValueError):
                s.Storage(url,key)

    def test_never_overwrite_and_check_version_during_readback(self):
        row = {'archive_sha256': hashlib.sha256(b'expected').hexdigest(), 'archive_bytes':8}
        api = Mock()
        api.open.return_value = Reply(b'conflict')
        with self.assertRaisesRegex(ValueError,'never overwritten'):
            s.copy_object(api,'private/file',None,row,'v1',lambda:'v1')
        api.open.assert_called_once_with('/object/authenticated/private/file')
        api.open.return_value = Reply(b'expected')
        with self.assertRaisesRegex(ValueError,'changed during verification'):
            s.copy_object(api,'private/file',None,row,'v1',Mock(side_effect=['v1','v2']))

    def test_non_upsert_and_authenticated_byte_check(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp)/'00000000.blob'
            p.write_bytes(b'expected')
            api = Mock()
            api.open.side_effect = [Reply(),Reply(b'expected')]
            row = {'archive_sha256': hashlib.sha256(b'expected').hexdigest(),'archive_bytes':8}
            self.assertEqual(s.copy_object(api,'private/file',p,row,None,lambda:'v1'), 'v1')
            self.assertEqual(api.open.call_args_list[0].args[2]['x-upsert'],'false')
            self.assertEqual(api.open.call_args_list[1].args,('/object/authenticated/private/file',))

    def test_cleanup_uses_service_api_after_committed_proof(self):
        api = Mock(base='https://fairbanks-compat-staging-example.run.app/storage/v1')
        api.open.side_effect = [Reply(b'{"id":"sentinel","name":"nonce","public":false}'), Reply()]
        with patch.object(s, 'query', side_effect=['nonce','t','']) as db:
            s.cleanup({},api,'claim','sentinel','fairbanks_migration.storage_copy')
        self.assertEqual(api.open.call_args_list[1].kwargs, {'method':'DELETE'})
        self.assertIn('DROP TABLE fairbanks_migration.storage_copy', db.call_args_list[-1].args[1])
        self.assertNotIn('DELETE FROM storage.buckets', db.call_args_list[-1].args[1])

    def test_cleanup_never_deletes_other_database_or_public_bucket(self):
        for resource in [{'id':'sentinel','name':'wrong','public':False},
                         {'id':'sentinel','name':'nonce','public':True}]:
            api = Mock(base='https://fairbanks-compat-staging-example.run.app/storage/v1')
            api.open.return_value = Reply(json.dumps(resource).encode())
            with patch.object(s,'query',side_effect=['nonce','t']), self.assertRaisesRegex(ValueError,'unverified'):
                s.cleanup({},api,'claim','sentinel','fairbanks_migration.storage_copy')
            api.open.assert_called_once_with('/bucket/sentinel')

    def test_public_flag_types_and_paths(self):
        source = {'buckets':[{'name':'private','id':'private','public':'false'}], 'objects':[], 'policies':[]}
        with self.assertRaises(ValueError):
            s.validate(source)
        for name in ['a/../b','a//b','/private','bad\\key','bad\nkey']:
            with self.assertRaises(ValueError):
                s.checked_path('private', name)
        self.assertEqual(s.checked_path('private','one/ü file'), 'private/one/%C3%BC%20file')


if __name__ == '__main__':
    unittest.main()
