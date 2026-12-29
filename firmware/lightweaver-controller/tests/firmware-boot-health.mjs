import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const root = resolve(import.meta.dirname, '..');
const sourceRoot = resolve(root, 'src');
const headerPath = resolve(sourceRoot, 'LightweaverFirmwareBootHealth.h');
const sourcePath = resolve(sourceRoot, 'LightweaverFirmwareBootHealth.cpp');
assert.ok(existsSync(headerPath) && existsSync(sourcePath),
  'firmware boot-health module must exist');

const temp = mkdtempSync(join(tmpdir(), 'lw-firmware-boot-health-'));
try {
  const binary = join(temp, 'firmware-boot-health');
  execFileSync(process.env.CXX || 'c++', [
    '-std=c++17', '-Wall', '-Wextra', '-Werror',
    resolve(import.meta.dirname, 'firmware-boot-health.cpp'), '-o', binary,
  ], { stdio: 'inherit' });
  execFileSync(binary, [], { stdio: 'inherit' });
} finally {
  rmSync(temp, { recursive: true, force: true });
}

const source = readFileSync(sourcePath, 'utf8');
const main = readFileSync(resolve(sourceRoot, 'main.cpp'), 'utf8');
const storage = readFileSync(resolve(sourceRoot, 'LightweaverStorage.cpp'), 'utf8');
assert.match(source, /esp_ota_get_state_partition/);
assert.match(source, /ESP_OTA_IMG_PENDING_VERIFY/);
assert.match(source, /^extern "C" bool verifyRollbackLater\(\) \{ return true; \}$/m,
  'without this the Arduino core approves every new version before setup() runs');
assert.match(source, /identityMatches = !handoffValid \|\|/,
  'a good version that cannot find the note of the old one is not sent back');
assert.match(source, /g_probationStartedAtMs = millis\(\);\s*startProbationTimer\(\);/,
  'a version that hangs in setup() is stopped by a timer beside it');
assert.match(source, /esp_ota_mark_app_valid_cancel_rollback/);
assert.match(source, /esp_ota_mark_app_invalid_rollback_and_reboot/);
assert.match(source, /RTC_NOINIT_ATTR/,
  'rollback correlation is retained without writing owner data partitions');
assert.match(source, /FirmwareBootEvidenceDecision::RolledBack[\s\S]*restoredFirmwareVersion|restoredFirmwareVersion[\s\S]*FirmwareBootEvidenceDecision::RolledBack/,
  'the old slot publishes its restored firmware identity for a valid rollback record');
assert.match(source, /total power loss|power loss clears/i,
  'RTC-only rollback diagnostics document that total power loss clears correlation without touching data storage');
assert.match(source,
  /firmwareRollbackRecordIsStale\(\s*g_bootHandoff\.rollbackReportedByTag, runningTag\)\) \{[\s\S]*?cancelLightweaverFirmwareBootHealthHandoff\(\);\s*return false;/,
  'a rollback record first reported by a different build is dropped, not restamped with the running build');
assert.match(source, /g_bootHandoff\.rollbackReportedByTag = runningTag;\s*sealHandoff\(\);/,
  'the build that first reports a rollback tags the record');
assert.match(source, /uint16_t version;\s*uint8_t outcome;\s*uint8_t rollbackReportedByTag;[^\n]*\n\s*char expectedBuildId\[41\];/,
  'the tag reuses the spare byte: the record layout an older build arms must not change');
assert.match(source, /LW_BOOT_HANDOFF_VERSION = 1;/,
  'the handoff record version an older build writes must stay readable');
assert.match(main, /beginLightweaverFirmwareBootHealth\(\)/,
  'pending OTA state is detected before application storage initialization');
assert.match(main, /confirmLightweaverFirmwareBootHealth/,
  'mark-valid occurs only after local subsystems initialize');
assert.match(main, /handleLightweaverFirmwareBootHealth/,
  'the deadline is enforced from the main loop');
assert.match(storage, /RuntimeStorageAccessMode::ReadOnlyProbation/,
  'pending firmware reads configuration without migrations, cleanup, or NVS writes');
assert.doesNotMatch(source, /WiFi\.status|MDNS|browser/i,
  'router, mDNS, and browser presence are not boot-health requirements');

console.log('firmware boot health tests passed');
