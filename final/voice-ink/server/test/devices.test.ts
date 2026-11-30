import test from 'node:test';
import assert from 'node:assert/strict';
import example from '../devices.example.json' with { type: 'json' };
import { DeviceDirectory } from '../src/devices.ts';

test('directory validates required fields, unique ids and two-way pairing', () => {
  const [a, b] = example.devices;
  for (const devices of [null, [a], [a, a], [a, { ...b, peers: ['other'] }], [a, b, { ...a, id: 'c', peers: ['a'] }], [{ ...a, peers: ['b', 'c'] }, b]]) {
    assert.throws(() => DeviceDirectory.parse({ devices }));
  }
  for (const [field, invalid] of Object.entries({ id: ['A', '-', 'x'.repeat(33), 'bad id'], name: ['', ' '.repeat(3), 'x'.repeat(17)], peers: [['a'], [''], [], 'b', ['b', 'b']], token: ['short', 42], wakeAt: ['24:00'], timeZone: ['Mars/Olympus'] })) {
    for (const value of [...invalid, undefined]) {
      assert.throws(() => DeviceDirectory.parse({ devices: [{ ...a, [field]: value }, b] }), new RegExp(field === 'id' ? 'id|peer' : field));
    }
  }
});

test('a bearer token authenticates its board and stays out of public device records', () => {
  const directory = DeviceDirectory.parse(example);
  const [a, b] = directory.all();
  assert.equal(a.id, 'a');
  assert.deepEqual(b.peers, [a.id]);
  assert.equal('token' in a, false);
  assert.deepEqual(directory.authenticate('a', 'Bearer ' + example.devices[0].token), { ok: true, device: a });
  for (const auth of [undefined, 'Bearer wrong', 'Bearer ' + example.devices[1].token]) {
    assert.deepEqual(directory.authenticate('a', auth), { ok: false, reason: 'bad_token' });
  }
  assert.deepEqual(directory.authenticate('unknown', undefined), { ok: false, reason: 'unknown_device' });
});

test('a board can list several peers when each lists it back', () => {
  const [a, b] = example.devices;
  const c = { ...b, id: 'c', name: 'Cy', peers: ['a'], token: 'change-me-c-0000000000' };
  const hub = DeviceDirectory.parse({ devices: [{ ...a, peers: ['b', 'c'] }, b, c] });
  assert.deepEqual(hub.all().map(device => device.peers), [['b', 'c'], ['a'], ['a']]);
  const group = [{ ...a, peers: ['b', 'c'] }, { ...b, peers: ['a', 'c'] }, { ...c, peers: ['a', 'b'] }];
  assert.deepEqual(DeviceDirectory.parse({ devices: group }).get('c')?.peers, ['a', 'b']);
  assert.throws(() => DeviceDirectory.parse({ devices: [{ ...a, peers: ['b', 'c'] }, b, { ...c, peers: ['b'] }] }), /a: peer c must list this board/);
});
