/**
 * The push path end to end, without a network: raw HTTP/2 data chunks go through alexa-remote2's own
 * push client (http2.connect is replaced by a fake session) and AlexaRemote's event mapping into the
 * bridge's handlers. Guards that large directives split across several chunks reach the status topics
 * — alexa-remote2 up to 8.1.1 dropped them — and that nothing on our side interferes with the
 * library's stream handling.
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import http2 from 'node:http2';
import { EventEmitter } from 'node:events';
import AlexaRemote from 'alexa-remote2';
import { AlexaRemoteMqtt } from '../src/bridge.js';

const KITCHEN = { accountName: 'Kitchen', serialNumber: 'G090', deviceType: 'A1', hasMusicPlayer: true };
const BATH = { accountName: 'Bath', serialNumber: 'G091', deviceType: 'A1', isControllable: true };
const BOUNDARY = '------abcdefghijklmnopqrstuvwxyz';

/** One multipart part as Amazon sends it: a RenderUpdate directive carrying the command as nested JSON. */
function part(command, payload) {
  const directive = {
    directive: {
      header: { namespace: 'Alexa.Mobile.Push', name: 'RenderUpdate', messageId: `msg-${command}` },
      payload: {
        renderingUpdates: [
          {
            route: 'EventBus:tcomm::message',
            resourceId: command,
            resourceMetadata: JSON.stringify({ command, payload: JSON.stringify(payload) }),
          },
        ],
      },
    },
  };
  return `${BOUNDARY}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(directive)}\r\n`;
}

/** Split a string into Buffers of at most `size` bytes. */
function chunks(text, size) {
  const buf = Buffer.from(text);
  const out = [];
  for (let i = 0; i < buf.length; i += size) out.push(buf.subarray(i, i + size));
  return out;
}

function setup(t) {
  const stream = new EventEmitter();
  stream.end = () => {};
  stream.destroy = () => {};
  const client = new EventEmitter();
  client.request = () => stream;
  client.ping = cb => cb();
  client.close = () => client.emit('close');
  client.destroy = () => {};
  mock.method(http2, 'connect', (_url, cb) => {
    setImmediate(cb);
    return client;
  });

  const published = [];
  const logged = [];
  const log = {};
  for (const level of ['debug', 'info', 'warn', 'error']) {
    log[level] = (...args) => logged.push([level, args.join(' ')]);
  }
  const adapter = {
    log,
    pkg: { name: 'alexa-remote-mqtt', version: '0.0.0' },
    pubStatus: (item, value, options) => published.push({ item, value, retain: options?.retain !== false }),
    publishInfo: () => {},
    setDeviceConnected: () => {},
  };

  const alexa = new AlexaRemote();
  alexa._options = {};
  alexa.authApiBearerToken = 'token';
  alexa.serialNumbers = { G090: KITCHEN, G091: BATH };
  alexa.names = {};
  alexa.friendlyNames = {};

  const bridge = new AlexaRemoteMqtt({
    config: { name: 'alexa', amazonPage: 'amazon.de', cookieFile: '/tmp/none.json', pollInterval: 0 },
    adapter,
  });
  bridge.alexa = alexa;
  bridge.alexaReady = true;
  const refreshed = [];
  bridge.schedulePlayerRefresh = device => refreshed.push(device.accountName);
  bridge.registerAlexaEvents();

  t.after(() => {
    alexa.stop();
    mock.restoreAll();
  });

  return { alexa, stream, published, logged, refreshed };
}

async function connected(alexa) {
  alexa.initPushConnection();
  // the fake session calls back on the next turn, then the stream exists
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(alexa.alexahttp2Push.stream, 'push stream opened');
  return alexa.alexahttp2Push.stream;
}

const PLAYER_STATE = {
  destinationUserId: 'U1',
  mediaReferenceId: 'ref-1',
  dopplerId: { deviceSerialNumber: 'G090', deviceType: 'A1' },
  audioPlayerState: 'PLAYING',
  quality: { name: 'High Definition', badge: { altText: 'https://example.invalid/badges/HD.png' } },
  error: false,
  errorMessage: null,
};

test('a player state split across several data chunks reaches status/<device>/player_state', async t => {
  const { alexa, published, logged, refreshed } = setup(t);
  const stream = await connected(alexa);

  for (const chunk of chunks(part('PUSH_AUDIO_PLAYER_STATE', PLAYER_STATE), 64)) stream.emit('data', chunk);

  assert.deepEqual(
    published.filter(p => p.item === 'Kitchen/player_state'),
    [{ item: 'Kitchen/player_state', value: 'PLAYING', retain: true }],
  );
  assert.deepEqual(refreshed, ['Kitchen']);
  assert.deepEqual(
    logged.filter(([level]) => level === 'warn'),
    [],
  );
});

test('NotifyNowPlayingUpdated split across chunks refreshes every music device', async t => {
  const { alexa, refreshed } = setup(t);
  const stream = await connected(alexa);

  const nowPlaying = {
    customerId: 'U1',
    update: {
      taskSessionId: 'session-1',
      update: {
        cause: 'PLAYBACK_STARTED',
        nowPlayingData: { mediaId: 'track-1', playerState: 'PLAYING', transport: { playPause: 'ENABLED' } },
      },
    },
  };
  for (const chunk of chunks(part('NotifyNowPlayingUpdated', nowPlaying), 50)) stream.emit('data', chunk);

  assert.deepEqual(refreshed.sort(), ['Bath', 'Kitchen']);
});

test('several messages in one chunk are all delivered, a broken one is reported at warn', async t => {
  const { alexa, published, logged } = setup(t);
  const stream = await connected(alexa);

  const volume = { dopplerId: { deviceSerialNumber: 'G091', deviceType: 'A1' }, volumeSetting: 35, isMuted: false };
  stream.emit('data', Buffer.from(part('PUSH_VOLUME_CHANGE', volume) + part('PUSH_AUDIO_PLAYER_STATE', PLAYER_STATE)));
  assert.equal(published.find(p => p.item === 'Bath/volume')?.value, 35);
  assert.equal(published.find(p => p.item === 'Kitchen/player_state')?.value, 'PLAYING');

  // a part whose JSON is cut by the next boundary is broken for good
  stream.emit('data', Buffer.from(`${BOUNDARY}\r\nContent-Type: application/json\r\n\r\n{"directive":{"header":\r\n`));
  stream.emit('data', Buffer.from(part('PUSH_AUDIO_PLAYER_STATE', { ...PLAYER_STATE, audioPlayerState: 'PAUSED' })));
  assert.ok(logged.some(([level, text]) => level === 'warn' && text.includes('could not be parsed')));
  assert.equal(published.filter(p => p.item === 'Kitchen/player_state').at(-1).value, 'PAUSED');
});
