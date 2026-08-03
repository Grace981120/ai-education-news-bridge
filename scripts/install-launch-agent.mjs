import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nodePath = process.execPath;
const codexBinDir = '/Applications/ChatGPT.app/Contents/Resources';
const npmGlobalBinDir = path.join(os.homedir(), '.npm-global', 'bin');
const label = 'com.aieducation.newsbridge';
const launchAgentsDir = path.join(os.homedir(), 'Library', 'LaunchAgents');
const plistPath = path.join(launchAgentsDir, `${label}.plist`);
const logsDir = path.join(projectDir, '.data', 'logs');
const uid = process.getuid();

mkdirSync(launchAgentsDir, { recursive: true });
mkdirSync(logsDir, { recursive: true });

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key><array><string>${nodePath}</string><string>src/index.mjs</string></array>
  <key>WorkingDirectory</key><string>${projectDir}</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>${path.dirname(nodePath)}:${codexBinDir}:${npmGlobalBinDir}:/usr/local/bin:/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>${path.join(logsDir, 'bridge.stdout.log')}</string>
  <key>StandardErrorPath</key><string>${path.join(logsDir, 'bridge.stderr.log')}</string>
</dict></plist>\n`;

if (existsSync(plistPath)) {
  try { execFileSync('/bin/launchctl', ['bootout', `gui/${uid}/${label}`], { stdio: 'ignore' }); } catch {}
}
writeFileSync(plistPath, xml, { mode: 0o644 });
execFileSync('/bin/launchctl', ['bootstrap', `gui/${uid}`, plistPath], { stdio: 'inherit' });
console.log(`后台服务已安装并启动：${label}`);
console.log(`日志：${logsDir}`);
