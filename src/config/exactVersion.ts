// Decides whether a package.json dependency value pins one exact version
// (requirement 15.2). Accepted forms:
// - a full semantic version such as 3.5.0 or 1.0.0-rc.1
// - an npm alias that pins a full version, such as npm:typescript@7.0.2
// - an https tarball URL whose path carries a full version, in a folder or only
//   in the file name, such as https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz
//   or https://example.com/pkg-1.2.3.tgz. Every version token in the path must
//   be a valid SemVer version, prerelease and build suffix included. A query
//   string is allowed when the path itself carries the version; a version only
//   in the query, or any hash, is rejected.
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
// A version token in a path segment: three dot-separated numbers without
// leading zeroes, not part of a longer number run, followed by every character
// a prerelease or build suffix can hold. The whole token is then checked with
// the SemVer rules, so pkg-1.2.3-01.tgz is rejected like 1.2.3-01, and
// pkg-1.2.tgz, pkg-1.2.3.4.tgz and pkg-01.2.3.tgz are rejected too.
const VERSION_TOKEN = new RegExp(`(?<![0-9.])${NUMBER}\\.${NUMBER}\\.${NUMBER}[0-9A-Za-z.+-]*`, 'g');
// A file name ends in an extension such as .tgz or .tar.gz, which is not part
// of the version.
const FILE_EXTENSION = /\.(?:tar\.)?[A-Za-z][0-9A-Za-z]*$/;

export function isExactSemver(value: string): boolean {
  return EXACT_SEMVER.test(value);
}

// Every version token in the path, with the file extension cut from a token
// that runs to the end of the file name.
function versionTokens(pathname: string): readonly string[] {
  const segments = pathname.split('/');
  const lastIndex = segments.length - 1;
  return segments.flatMap((segment, index) =>
    Array.from(segment.matchAll(VERSION_TOKEN), (match) =>
      index === lastIndex && match.index + match[0].length === segment.length
        ? match[0].replace(FILE_EXTENSION, '')
        : match[0],
    ),
  );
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
  const tokens = versionTokens(url.pathname);
  return tokens.length > 0 && tokens.every(isExactSemver);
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
