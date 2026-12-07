"""Run with python3 -m unittest discover -s tests."""
import http.client
import json
from pathlib import Path
import socket
import subprocess
import tempfile
import time
import unittest
from uuid import uuid4


API = Path(__file__).resolve().parents[1] / 'api.php'


class PlannerTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        (root / 'api.php').write_text(API.read_text().replace(
            '/var/lib/rahul-security/bootstrap.php', str(root / 'fixture.php')
        ).replace('/var/lib/rahul-security/meal-planner-auth.php', str(root / 'fixture.php')))
        (root / 'fixture.php').write_text(
            '<?php function home_same_origin(): void {} function meal_auth_require(): void {}'
        )
        with socket.socket() as listener:
            listener.bind(('127.0.0.1', 0))
            self.port = listener.getsockname()[1]
        server = subprocess.Popen(
            ['php', '-S', f'127.0.0.1:{self.port}', '-t', str(root)],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        self.addCleanup(server.wait, 5)
        self.addCleanup(server.terminate)
        self.recovery = root / 'data' / '.planner-previous.php'

        for _ in range(50):
            try:
                self.current = self.request()[1]
                break
            except ConnectionRefusedError:
                time.sleep(0.02)
        else:
            self.fail('PHP test server did not start')

    def request(self, body=None, path='/api.php'):
        connection = http.client.HTTPConnection('127.0.0.1', self.port, timeout=2)
        try:
            if body is None:
                connection.request('GET', path)
            else:
                connection.request('POST', path, json.dumps(body), {'Content-Type': 'application/json'})
            response = connection.getresponse()
            data = response.read()
            return response.status, json.loads(data) if data else None
        finally:
            connection.close()

    @staticmethod
    def meal(identifier, name):
        return {'id': identifier, 'name': name, 'notes': '', 'createdAt': '2026-12-01T00:00:00Z'}

    def save(self, **fields):
        code, planner = self.request({'revision': self.current['revision'], 'requestId': uuid4().hex, **fields})
        self.assertEqual(code, 200, planner)
        self.current = planner
        return planner

    def test_replay_is_safe_even_after_a_different_save(self):
        poha = self.meal('poha', 'Poha')
        masar = self.meal('masar', 'Masar Dal')
        payload = {'revision': self.current['revision'], 'requestId': uuid4().hex, 'meals': [poha], 'assignments': {}}
        status, self.current = self.request(payload)
        self.assertEqual(status, 200)
        expected = self.save(meals=[poha, masar], assignments={})
        code, replay = self.request(payload)
        self.assertEqual(code, 200)
        self.assertEqual(replay, expected)
        self.assertEqual(self.request(payload | {'meals': []})[0], 409)

    def test_undo_restores_available_slots_and_keeps_intervening_edit(self):
        poha = self.meal('poha', 'Poha')
        masar = self.meal('masar', 'Masar Dal')
        monday, tuesday = '2026-12-07:breakfast', '2026-12-08:breakfast'
        before = self.save(meals=[poha, masar], assignments={monday: ['poha', 'masar'], tuesday: 'poha'})
        self.save(meals=[masar], assignments={monday: 'masar'})
        self.assertEqual(self.current['lastDeletion']['slotCount'], 2)
        self.assertEqual(json.loads(self.recovery.read_text().split('\n', 1)[1])['assignments'], before['assignments'])
        self.assertEqual(self.request(path='/data/.planner-previous.php')[0], 404)
        deletion_id = self.current['lastDeletion']['id']
        self.save(meals=[masar], assignments={monday: 'masar', tuesday: 'masar'})
        restored = self.save(undoDeletion=deletion_id)
        self.assertIsNone(restored['lastDeletion'])
        self.assertEqual(restored['assignments'], {monday: ['poha', 'masar'], tuesday: 'masar'})
        self.assertEqual(restored['receipt'], {'restoredSlots': 1, 'skippedSlots': 1})

    def test_invalid_dates_ids_and_references_do_not_change_the_planner(self):
        meal = self.meal('poha', 'Poha')
        before = self.save(meals=[meal], assignments={})
        for meals, assignments in [
            ([meal, meal | {'name': 'Duplicate ID'}], {}),
            ([meal], {'2026-02-30:breakfast': 'poha'}),
            ([meal], {'2026-12-02:breakfast': 'missing'}),
        ]:
            status, _ = self.request({'revision': before['revision'], 'meals': meals, 'assignments': assignments})
            self.assertEqual(status, 400)
        current = self.request()[1]
        self.assertEqual(current['revision'], before['revision'])
