const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { SIGNATURE_FILE, signDirectory, verifyDirectory } = require('./patch-signature');

const EXCLUDED_TOP_NAMES = new Set([
  'node_modules',
  'tests',
  'dist',
  'team-config.json',
  '.git',
  '.vscode'
]);

function compareSemver(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

function getCurrentAppVersion(appDir) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8'));
    return String(pkg.version || '1.0.0').trim();
  } catch {
    return '1.0.0';
  }
}

const MAX_PATCH_BYTES = 20 * 1024 * 1024;
async function readPatchResponse(response, expectedSize) {
  const limit = Number(expectedSize);
  if (!Number.isSafeInteger(limit) || limit < 64 || limit > MAX_PATCH_BYTES) throw new Error('更新清单中的文件大小无效');
  const declared = response.headers.get('content-length');
  if (declared !== null && Number(declared) !== limit) throw new Error('更新包大小与清单不一致');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('更新响应没有内容');
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) throw new Error('更新包超过清单大小');
      chunks.push(Buffer.from(value));
    }
    if (total !== limit) throw new Error('更新包大小与清单不一致');
    return Buffer.concat(chunks, total);
  } finally {
    try { await reader.cancel(); } catch {}
    reader.releaseLock();
  }
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function copyFilteredDir(srcDir, dstDir, isRoot = true) {
  let count = 0;
  fs.mkdirSync(dstDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const ent of entries) {
    if (isRoot && EXCLUDED_TOP_NAMES.has(ent.name)) continue;
    if (ent.name === SIGNATURE_FILE || ent.name === 'team-config.json' || ent.name.endsWith('.bak') || ent.name.endsWith('.tmp') || ent.name.endsWith('.log')) {
      continue;
    }
    const srcPath = path.join(srcDir, ent.name);
    const dstPath = path.join(dstDir, ent.name);
    if (ent.isDirectory()) {
      count += copyFilteredDir(srcPath, dstPath, false);
    } else if (ent.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
      count += 1;
    }
  }
  return count;
}

function runPowerShellArchive(psScript) {
  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', "$ErrorActionPreference = 'Stop'; " + psScript],
    { timeout: 60000, windowsHide: true }
  );
}

// 使用 .NET 的 ZIP 流逐项解压，兼容旧版 Windows PowerShell / Archive 模块。
// 在写入每个条目前验证最终绝对路径，避免路径穿越和重复条目覆盖。
function extractZipSafely(zipPath, extractDir) {
  const escapedZip = zipPath.replace(/'/g, "''");
  const escapedExtract = extractDir.replace(/'/g, "''");
  runPowerShellArchive(`
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $root = [IO.Path]::GetFullPath('${escapedExtract}')
    $prefix = $root.TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
    [void][IO.Directory]::CreateDirectory($root)
    $archive = [IO.Compression.ZipFile]::OpenRead('${escapedZip}')
    try {
      if ($archive.Entries.Count -gt 5000) { throw "ZIP contains too many entries" }
      [long]$total = 0
      foreach ($entry in $archive.Entries) {
        $total += $entry.Length
        if ($total -gt 100MB) { throw "ZIP expansion exceeds limit" }
        $relative = $entry.FullName.Replace('/', [IO.Path]::DirectorySeparatorChar)
        if ([string]::IsNullOrWhiteSpace($relative) -or [IO.Path]::IsPathRooted($relative) -or $relative.Contains(':')) {
          throw ('Invalid ZIP entry: ' + $entry.FullName)
        }
        foreach ($segment in $relative.TrimEnd([IO.Path]::DirectorySeparatorChar).Split([IO.Path]::DirectorySeparatorChar)) {
          if ($segment -eq '.' -or $segment -eq '..' -or $segment.EndsWith('.') -or $segment.EndsWith(' ') -or $segment -match '^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)') { throw ('Invalid ZIP path segment: ' + $segment) }
        }
        $target = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $relative))
        if (-not $target.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
          throw ('Invalid ZIP entry path: ' + $entry.FullName)
        }
        if ([string]::IsNullOrEmpty($entry.Name) -or $entry.FullName.EndsWith('/')) {
          [void][IO.Directory]::CreateDirectory($target)
          continue
        }
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
        $source = $entry.Open()
        try {
          $destination = [IO.File]::Open($target, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
          try { $source.CopyTo($destination) } finally { $destination.Dispose() }
        } finally { $source.Dispose() }
      }
    } finally { $archive.Dispose() }
  `);
}

/**
 * 管理员端：将当前 resources/app 下的业务代码（排除 node_modules、team-config.json、tests）
 * 打包为轻量增量热更新 zip 包（通常仅 200~500 KB）
 */
function buildAppPatchZip(appDir, targetVersion, { signingKey, trustedKey } = {}) {
  const cleanVer = String(targetVersion || '').trim().replace(/^v/i, '');
  if (!/^\d+\.\d+\.\d+(?:\.\d+)?$/.test(cleanVer)) {
    throw new Error('版本号格式不正确，请使用如 1.0.1 的语义化版本号');
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-patch-build-'));
  const stageDir = path.join(tmpRoot, 'stage');
  const zipPath = path.join(tmpRoot, `orbit-patch-${cleanVer}.zip`);

  try {
    const fileCount = copyFilteredDir(appDir, stageDir, true);
    if (fileCount === 0) throw new Error('未找到可打包的应用代码文件');

    // 将目标版本号写入补丁包内的 package.json
    const pkgPath = path.join(stageDir, 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      pkg.version = cleanVer;
      fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
    }

    if (signingKey) signDirectory(stageDir, cleanVer, signingKey, trustedKey);
    const escapedStage = stageDir.replace(/'/g, "''");
    const escapedZip = zipPath.replace(/'/g, "''");
    runPowerShellArchive(`Compress-Archive -Path '${escapedStage}\\*' -DestinationPath '${escapedZip}' -Force`);

    const zipBuffer = fs.readFileSync(zipPath);
    const sha256 = sha256Buffer(zipBuffer);
    return {
      version: cleanVer,
      zipBuffer,
      sha256,
      size: zipBuffer.length,
      fileCount
    };
  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  }
}

function listFilesRecursive(rootDir, relBase = '') {
  const results = [];
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  for (const ent of entries) {
    const full = path.join(rootDir, ent.name);
    const rel = relBase ? path.join(relBase, ent.name) : ent.name;
    if (ent.isDirectory()) {
      results.push(...listFilesRecursive(full, rel));
    } else if (ent.isFile()) {
      results.push(rel);
    }
  }
  return results;
}

/**
 * 成员端：严格校验 SHA-256 与目录结构后，自动备份旧文件并应用增量热更新补丁
 * 绝不触碰 team-config.json、node_modules 与用户个人数据目录
 */
function applyPatchZipBuffer({ zipBuffer, expectedSha256, expectedVersion, appDir, backupRootDir, trustedKey }) {
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length < 64 || zipBuffer.length > MAX_PATCH_BYTES) {
    throw new Error('热更新包为空或已损坏');
  }
  const actualSha256 = sha256Buffer(zipBuffer);
  if (!/^[a-f0-9]{64}$/i.test(String(expectedSha256 || '')) || actualSha256.toLowerCase() !== String(expectedSha256).trim().toLowerCase()) {
    throw new Error('热更新包 SHA-256 校验失败，已中止更新以防文件被篡改');
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-patch-apply-'));
  const zipPath = path.join(tmpRoot, 'patch.zip');
  const extractDir = path.join(tmpRoot, 'extracted');

  try {
    fs.writeFileSync(zipPath, zipBuffer);
    extractZipSafely(zipPath, extractDir);

    // 校验关键入口文件必须存在，防止空包/错误包破坏程序
    const requiredFiles = ['package.json', 'main.js', path.join('renderer', 'index.html')];
    for (const reqFile of requiredFiles) {
      if (!fs.existsSync(path.join(extractDir, reqFile))) {
        throw new Error(`热更新包结构不完整，缺少关键文件：${reqFile}`);
      }
    }

    const pkg = JSON.parse(fs.readFileSync(path.join(extractDir, 'package.json'), 'utf8'));
    const newVersion = String(pkg.version || '');
    if (!/^\d+\.\d+\.\d+(?:\.\d+)?$/.test(newVersion) || (expectedVersion && expectedVersion !== newVersion) || compareSemver(newVersion, getCurrentAppVersion(appDir)) <= 0) {
      throw new Error('补丁版本无效、与清单不一致或不高于当前版本');
    }
    if (trustedKey) verifyDirectory(extractDir, newVersion, trustedKey);
    const relFiles = listFilesRecursive(extractDir).filter(rel => rel !== SIGNATURE_FILE);
    const resolvedAppDir = path.resolve(appDir);

    // 写权限预检：避免解压在 Program Files 等只读目录时覆盖一半失败
    const probeFile = path.join(resolvedAppDir, `.orbit-write-probe-${process.pid}-${Date.now()}`);
    try {
      fs.writeFileSync(probeFile, 'ok');
      fs.unlinkSync(probeFile);
    } catch {
      throw new Error('当前程序目录无写入权限，请将 ORBIT 文件夹移动到 D 盘或桌面（或以管理员身份运行）后再更新');
    }

    const backupDir = backupRootDir
      ? path.join(backupRootDir, `backup-${Date.now()}`)
      : fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-patch-backup-'));
    fs.mkdirSync(backupDir, { recursive: true });

    let appliedFiles = 0;
    const touchedFiles = [];
    try {
      for (const rel of relFiles) {
        const topSegment = rel.split(/[\\/]/)[0];
        if (EXCLUDED_TOP_NAMES.has(topSegment.toLowerCase()) || rel.toLowerCase() === 'team-config.json') {
          continue;
        }
        const targetPath = path.resolve(resolvedAppDir, rel);
        // 严格防止 Zip Slip 路径穿越
        if (!targetPath.startsWith(resolvedAppDir + path.sep)) {
          throw new Error(`检测到非法补丁路径：${rel}`);
        }
        const srcPath = path.join(extractDir, rel);

        const existed = fs.existsSync(targetPath);
        if (existed) {
          const bakPath = path.join(backupDir, rel);
          fs.mkdirSync(path.dirname(bakPath), { recursive: true });
          fs.copyFileSync(targetPath, bakPath);
        }
        // 在写入前登记，失败的当前文件也必须回滚。
        touchedFiles.push({ rel, existed });
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.copyFileSync(srcPath, targetPath);
        appliedFiles += 1;
      }
    } catch (copyErr) {
      const rollbackErrors = [];
      for (const { rel, existed } of touchedFiles.reverse()) {
        const bakPath = path.join(backupDir, rel);
        const targetPath = path.resolve(resolvedAppDir, rel);
        try {
          if (existed) fs.copyFileSync(bakPath, targetPath);
          else if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
        } catch (err) { rollbackErrors.push(rel); }
      }
      if (rollbackErrors.length) throw new Error(`补丁失败且部分文件未能恢复：${rollbackErrors.join(', ')}；备份目录：${backupDir}`, { cause: copyErr });
      throw copyErr;
    }


    return {
      ok: true,
      appliedFiles,
      newVersion,
      sha256: actualSha256,
      backupDir
    };
  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  }
}

module.exports = {
  compareSemver,
  getCurrentAppVersion,
  sha256Buffer,
  readPatchResponse,
  buildAppPatchZip,
  applyPatchZipBuffer
};
