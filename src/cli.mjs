import { spawn } from 'node:child_process';

export function run(command, args, { input = '', cwd = process.cwd(), env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: { ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0) return resolve({ stdout, stderr });
      const error = new Error(`${command} 退出，code=${code}, signal=${signal ?? ''}: ${stderr.trim() || stdout.trim()}`);
      error.code = code;
      error.stdout = stdout;
      error.stderr = stderr;
      reject(error);
    });
    child.stdin.end(input);
  });
}

export async function runJson(command, args, options) {
  const { stdout, stderr } = await run(command, args, options);
  let parsed;
  try { parsed = JSON.parse(stdout); }
  catch { throw new Error(`${command} 未返回合法 JSON：${stdout.slice(0, 500)}\n${stderr.slice(0, 500)}`); }
  if (parsed?.ok === false) throw new Error(parsed.error?.hint || parsed.error?.message || '命令执行失败');
  return parsed?.data ?? parsed;
}
