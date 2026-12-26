# Changelog

## 2.0.6 (2026-12-26)

### Fixed

- **A lost push connection is noticed and restored** — by alexa-remote2 8.2.1, thank you @Apollon77!
  When Amazon silently stopped answering on the push connection, nothing was logged, the connection
  was not reopened and live events (player state, volume, media, voice commands) stayed away until the
  next cookie refresh or a restart; only polling went on. Now `alexa push connection lost (…)` is logged and the
  connection is reopened.
- **The push connection is retried when Amazon hands out no access token at the first attempt.**
  Until now it stayed off for good after that, with `alexa push connection was never initialised` in
  the log.
- The push connection and its timers are closed on shutdown and before a new connection is opened
  after a cookie refresh.

### Changed

- alexa-remote2 `^8.2.1`. A fresh npm install of 2.0.5 already gets it; **the Docker image of 2.0.5
  contains 8.2.0**, so Docker users need this release for the fixes above.

## 2.0.5 (2026-12-12)

### Fixed

- **alexa-remote2 8.2.0 reassembles push messages itself; the work-around is gone.** alexa-remote2
  up to 8.1.1 parsed every HTTP/2 data chunk of the push connection as a complete message, so the
  larger directives that arrive split across chunks — player state, `NotifyNowPlayingUpdated`, media
  events — were dropped, while small ones such as volume changes came through. alexa-remote-mqtt
  had worked around that since 1.0 by wrapping the library's stream listener and feeding it
  reassembled text. alexa-remote2 8.2.0 fixes it upstream
  ([Apollon77/alexa-remote#311](https://github.com/Apollon77/alexa-remote/issues/311)) — thank you
  @Apollon77! It now expects the raw chunks, and the old wrapper made its listener throw on the
  first push message that carried JSON. 2.0.4 allows alexa-remote2 `^8.1.1`, so **a fresh install
  of 2.0.4 picks up 8.2.0 and is affected — update to 2.0.5.** The topics and payloads are
  unchanged: `player_state`, `media` and the refresh after a track change are fed by the push
  connection as before, now by the library alone.
- A push message that still cannot be parsed is logged at `warn` (`alexa push message could not
be parsed: …`), now through alexa-remote2's `ws-unknown-message` event instead of a listener on
  its internals.

### Changed

- alexa-remote2 `^8.2.0`. Besides the push fix it brings the cookie refresh and login fixes of
  8.2.0 (no endless re-initialisation when a refresh fails or the login returns no `macDms`; an
  existing cookie that is still valid is kept when a refresh fails).
- mqtt-interfaces-core `^0.18.0` (from 0.15.2): an availability entry is left out of the Home
  Assistant discovery until its item has a value (0.17.0) — the per-Echo `connected` item is
  published by the first poll — and the readback and child devices, which this adapter does not
  use.
- Development: eslint 10, `@eslint/js` 10, globals 17, prettier 3.10; `npm audit` reports nothing.

## 2.0.4

### Fixed

- **Home Assistant refused every device this adapter published.** The availability entries of the
  discovery payload carried `avty_tpl` — the shared one from the core and the per-Echo one here.
  Inside an entry of an `availability` list that key expands to `availability_template`, which
  Home Assistant's schema for such an entry does not allow (there the template is `val_tpl`), and
  the device payload is validated as a whole: HA logged "Invalid MQTT device discovery payload"
  through `homeassistant.components.mqtt.discovery` and created nothing of the device. Found on
  lgtv2mqtt ([#20](https://github.com/hobbyquaker/lgtv2mqtt/issues/20)), fixed in
  `mqtt-interfaces-core` 0.15.2 and here.
  **After updating**, clear the retained discovery messages once so nothing of the refused payloads
  is left behind (`mosquitto_sub -t 'homeassistant/device/#' -v` shows them; an empty retained
  message on such a topic removes it).
- The core moves from 0.8 to 0.15.2 with this release, with everything that landed there since:
  device discovery, the config schema for management UIs, the installer's hardening and the fixes
  of 0.9 to 0.15.1.

## 2.0.3 (2026-08-29)

- mqtt-interfaces-core 0.8: the instance publishes `<name>/maintenance/stats` (memory, CPU share, event loop lag) every 60 s — `--stats-interval`, 0 = off; she shows it on the Instances tab.

## 2.0.2 (2026-08-29)

- `mqttInterfaces.needs` uses the vocabulary the core documents now: `network` + `cloud` (was ["network-host"]) — shown as badges in she's catalog.
- Package description without the Home Assistant discovery clause (discovery is a given for adapters on the core).

## 2.0.1 (2026-08-26)

### Fixed

- `npm test` failed on Node 21+ (`node --test test/` treats the directory as a glob that
  matches the directory itself), which broke CI and the 2.0.0 release: 2.0.0 never reached npm.
  `npm test` now uses the runner's default discovery, which finds the same files on every
  supported Node version.

## 2.0.0 (2026-08-25)

alexa-remote-mqtt now runs on [mqtt-interfaces-core](https://github.com/hobbyquaker/mqtt-interfaces-core)
(mqtt-smarthome spec 2.x), like the other adapters of the fleet. This is a hard break: topics,
payloads, CLI options and the systemd service changed, there are no compatibility shims.
See "Upgrading from 1.x" in the README for the full migration table and the one-off cleanup of the
1.x Home Assistant discovery topics.

### Changed

- mqtt-interfaces-core 0.6.0: `--config-schema` marks `--mqtt-password` as secret and declares
  `--cookie-file` as a file (`x-file`, binary — shown, not edited); `package.json` carries the
  `mqttInterfaces` field (`needs: network-host` for the login proxy) so she's Services page can
  describe the adapter. she lists adapters by their dependency on the core — no keyword needed.

### Breaking

- `alexa/status/bridge/connected` is now `alexa/connected` (same 0/1/2 semantics, LWT).
- Status payloads are `{"val": …, "ts": …, "lc": …}` JSON by default; `--no-json-payloads`
  restores plain values.
- Items are snake_case: `audioPlayerState` → `player_state`, `imageUrl` → `image_url`,
  `lastVoiceCommand` → `last_voice_command`, `lastActivity` → `last_activity`,
  `textCommand` → `text_command`; the keys inside `media`, `last_activity` and
  `notifications` follow.
- Booleans are `true`/`false` everywhere; `isMuted` (`ON`/`OFF`) is now `mute`.
- `--topic-prefix`/`-t` → `--name`/`-n` (default `alexa` as before),
  `--verbose`/`-v` → `--verbosity <level>`.
- Home Assistant discovery is on by default and device-based: one HA device per Echo plus a bridge
  device, one `<ha-prefix>/device/<id>/config` topic each. The 1.x per-entity config topics are
  not cleared automatically.
- `--install` installs the template service `alexa-remote-mqtt@<name>` with
  `/etc/alexa-remote-mqtt/<name>.env` and `/var/lib/alexa-remote-mqtt/<name>/cookie.json`
  (`Restart=always`, `SyslogIdentifier`, shared `/etc/mqtt-interfaces/broker.env`). The 1.x
  unit is left alone; `--install` copies its login and prints how to remove it.
- Requires Node.js ^20.19, ^22.12 or >= 24.

### Added

- `alexa/info` (retained): version, spec, host, pid, uptime plus `amazonPage`, the number of
  bridged devices and whether the push connection is up.
- `alexa/maintenance/set/loglevel` and `.../restart` (`--no-maintenance` to disable).
- `--config-schema`, typed environment variables for every option and the shared
  `MQTT_URL`/`MQTT_USERNAME`/`MQTT_PASSWORD` fallback.
- `--mqtt-client-id-prefix`, `--mqtt-tls-ca`, `--json-payloads`, `--maintenance`.
- Home Assistant: a bridge device (device count, push connection), per-device availability from
  `status/<device>/connected`, a text entity for text commands and notify entities for
  speak/announcement.
- Status topics of an Echo that disappeared from the account are cleared.
- Several instances side by side (one Amazon account each): `alexa-remote-mqtt@work` with its own
  `--name` and `--proxy-port`.

### Changed

- Poll failures are reported once per poll cycle instead of once per device; the login proxy URL
  is logged at `warn` so it is visible at any log level.

## 1.0.1 (2026-08-22)

- Release workflow: create a GitHub release with generated notes (CHANGELOG section + commits),
  `workflow_dispatch` to re-release an existing tag, npm publish skipped when the version is already published.
- Fix file modes in the repository (only `bin/` script and `deploy.sh` executable).
- README: drop the author-only "Deploy to a server" chapter.

## 1.0.0 (2026-08-22)

- Initial release.
- Status/command topics for Echo devices (player state, volume, mute, media info, voice commands,
  notifications, DND, bluetooth, equalizer, TTS/announcements, routines, TuneIn, text commands).
- Push connection with chunk reassembly work-around for alexa-remote2 8.x, periodic full state poll.
- Home Assistant MQTT discovery (`--ha-discovery`).
- `--install` / `--uninstall` systemd service, `deploy.sh`.
- eslint + prettier, CI on Node 20/22/24, release to npm and ghcr.io on `v*` tags, Dockerfile.
