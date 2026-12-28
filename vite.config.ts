import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

function readPackageVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
      version?: string;
    };
    return pkg.version || '0.9.5';
  } catch {
    return '0.9.5';
  }
}

function readGitSha(): string {
  const envSha = process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA;
  if (envSha && envSha.length >= 7) {
    return envSha.slice(0, 7);
  }
  try {
    return execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return 'dev';
  }
}

function formatBuildTime(date: Date): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mo = months[date.getUTCMonth()];
  const day = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  return `${mo} ${day} · ${hh}:${mm} UTC`;
}

const appVersion = readPackageVersion();
const gitSha = readGitSha();
const buildDate = new Date();
const buildTime = formatBuildTime(buildDate);
const buildId = `${appVersion}-${gitSha}-${Math.floor(buildDate.getTime() / 1000)}`;
const versionLabel = `v${appVersion} · ${gitSha}`;

function wingVersionManifestPlugin(): Plugin {
  const payload = JSON.stringify(
    {
      version: appVersion,
      gitSha,
      buildId,
      buildTime,
      label: versionLabel,
    },
    null,
    2,
  );

  return {
    name: 'wing-version-manifest',
    transformIndexHtml(html) {
      return html.replace(/%WING_VERSION_TAG%/g, versionLabel);
    },
    configureServer(server) {
      server.middlewares.use('/version.json', (_req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.end(payload);
      });
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: payload,
      });
    },
  };
}

export default defineConfig({
  define: {
    __WING_VERSION__: JSON.stringify(appVersion),
    __WING_GIT_SHA__: JSON.stringify(gitSha),
    __WING_BUILD_TIME__: JSON.stringify(buildTime),
    __WING_BUILD_ID__: JSON.stringify(buildId),
  },
  plugins: [wingVersionManifestPlugin()],
});
