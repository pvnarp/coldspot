# Font sources

These files are static assets. They are not an npm dependency: `package.json` and `package-lock.json`
do not list them. They were taken from the two Fontsource npm archives named below, which were
fetched with `npm pack` in a scratch folder and unpacked there. Nothing was installed. The archives
and the unpacked folders are not kept in the repository.

Both families are licensed under the SIL Open Font License 1.1. Each family has its own licence file
here, because the copyright lines differ. Only the Latin subset of each family is shipped, so a
character outside that subset is drawn by the fallback font in `--font-body` or `--font-mono`.

| File | Package | Version | Path inside the archive | sha256 | Upstream project |
| --- | --- | --- | --- | --- | --- |
| `plus-jakarta-sans-latin-wght-normal.woff2` | `@fontsource-variable/plus-jakarta-sans` | 5.3.0 | `package/files/plus-jakarta-sans-latin-wght-normal.woff2` | `153fc85b70298beeb1d61a5f723331649e7f23bb77302a66e61cb3e2fbdb5e79` | Plus Jakarta Sans, Tokotype, https://github.com/tokotype/PlusJakartaSans (variable file, weights 200 to 800) |
| `ibm-plex-mono-latin-400-normal.woff2` | `@fontsource/ibm-plex-mono` | 5.3.0 | `package/files/ibm-plex-mono-latin-400-normal.woff2` | `08949f728dc52d528e69b1667d15c89a5686a4ee9a296ff90983985f99c380f7` | IBM Plex Mono, IBM Corp., https://github.com/IBM/plex (Regular) |
| `ibm-plex-mono-latin-500-normal.woff2` | `@fontsource/ibm-plex-mono` | 5.3.0 | `package/files/ibm-plex-mono-latin-500-normal.woff2` | `01d285447409c8a588692162439a038b8cbd7871309ee20267b0d2d91c6e8e22` | IBM Plex Mono, IBM Corp., https://github.com/IBM/plex (Medium) |
| `OFL-PlusJakartaSans.txt` | `@fontsource-variable/plus-jakarta-sans` | 5.3.0 | `package/LICENSE` | `e07fd1167c2aaaa6fb965dd66e1e73b13c9c95b76b2d648b6e938780f30b37af` | Plus Jakarta Sans, Tokotype |
| `OFL-IBMPlexMono.txt` | `@fontsource/ibm-plex-mono` | 5.3.0 | `package/LICENSE` | `23b0a9d0c6d3f140a0b77e483c5cfa6bba574325ef5cb189ed9f2fec4884533f` | IBM Plex Mono, IBM Corp. |

## Pinned archives

The integrity is the value npm publishes for each exact version (`npm view <package>@<version> dist.integrity`).

| Package | Version | npm dist.integrity |
| --- | --- | --- |
| `@fontsource-variable/plus-jakarta-sans` | 5.3.0 | `sha512-/l/4r0yyWK9JzAlmA0LiYgGgmJe/Gswt4jTJEzr5QhJfwMbvJZDmYWyW0M4X7yCK69BajMVlV/Lx8g7WDc1+sw==` |
| `@fontsource/ibm-plex-mono` | 5.3.0 | `sha512-eTgnZjZEGk1QtD3ZstF+Vclo2HLAni8YMy34/DxllwZvyz1lR/1RF/xTiAquOBO7MvqBx8D2Ig2WCPMVfdZu7Q==` |

The sha256 column in the first table is the in-repo check: `src/app/styles/fonts.test.ts` compares it with
each file here. The integrity above is npm's published value for the archive, and no test fetches it.

## Reproduce

Run these in a scratch folder, once per package and version in the table above. Nothing is installed.

1. `npm view <package>@<version> dist.integrity` prints npm's published integrity.
2. `npm pack <package>@<version>` downloads the archive.
3. Compute the archive's sha512 in base64 (`openssl dgst -sha512 -binary <archive>.tgz | base64`, or
   node's `crypto` with `createHash('sha512')` and `digest('base64')`). Prefix it with `sha512-`. It must
   equal the integrity from step 1.
4. `tar -xzf <archive>.tgz`, then `sha256sum` each file named in the "Path inside the archive" column.
   Each must equal the sha256 in the first table, and the matching file in this folder.

This was run for both packages on 2026-12-03: each archive's sha512 equalled npm's `dist.integrity`, and
every `.woff2` and licence file matched its sha256. The archives were fetched from the npm registry, so
this shows the files match what npm serves for those versions, not an independent comparison with the
upstream font releases.

The Fontsource packages build their files from the upstream releases in
https://github.com/fontsource/font-files. This file records what the archives held, not an
independent comparison with the upstream release files.
