// Decides whether a package.json dependency value pins one exact version
// (requirement 15.2). Accepted forms:
// - a full semantic version such as 3.5.0 or 1.0.0-rc.1
// - an npm alias that pins a full version, such as npm:typescript@7.0.2
// - an https tarball URL whose path carries a full version, in a folder or only
//   in the file name, such as https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz
//   or https://example.com/pkg-1.2.3.tgz. A query string is allowed when the
//   path itself carries the version; a version only in the query, or any hash,
//   is rejected.
// Numeric parts have no leading zeroes (SemVer rules 2 and 9). Everything else
// (ranges, tags, wildcards, git or file sources, aliases that hold a range, a
// tag or a URL) is rejected.

const NUMBER = '(?:0|[1-9]\\d*)';
const PRERELEASE_ID = '(?:0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*)';
const PRERELEASE = `${PRERELEASE_ID}(?:\\.${PRERELEASE_ID})*`;
const BUILD = '[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*';
const SEMVER = `${NUMBER}\\.${NUMBER}\\.${NUMBER}(?:-${PRERELEASE})?(?:\\+${BUILD})?`;

const EXACT_SEMVER = new RegExp(`^${SEMVER}$`);
const NPM_ALIAS = /^npm:((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)@(.+)$/;
// Three dot-separated numbers without leading zeroes that are not part of a
// longer number run, so a file name such as pkg-1.2.3.tgz matches but
// pkg-1.2.tgz, pkg-1.2.3.4.tgz and pkg-01.2.3.tgz do not.
const FULL_VERSION_IN_PATH = new RegExp(`(?<![0-9.])${NUMBER}\\.${NUMBER}\\.${NUMBER}(?![0-9]|\\.[0-9])`);

export function isExactSemver(value: string): boolean {
  return EXACT_SEMVER.test(value);
}

function isVersionedTarballUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.hash !== '' || value.includes('#')) {
    return false;
  }
  return FULL_VERSION_IN_PATH.test(url.pathname);
}

export function isExactVersionSpec(value: string): boolean {
  if (isExactSemver(value)) {
    return true;
  }
  if (value.startsWith('npm:')) {
    const match = NPM_ALIAS.exec(value);
    const version = match?.[2];
    return version !== undefined && isExactSemver(version);
  }
  return isVersionedTarballUrl(value);
}
