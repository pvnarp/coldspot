# Third-party notices

These are the runtime packages in `package-lock.json`: every entry that is not marked `"dev": true`. Development tools (Vite, Vitest, Playwright, fast-check, ESLint, TypeScript and the rest) are not shipped in the app and are not listed.

| Package | Version | License | Homepage |
| --- | --- | --- | --- |
| chevrotain | 6.5.0 | Apache-2.0 | https://sap.github.io/chevrotain/docs/ |
| hyperformula | 3.5.0 | GPL-3.0-only | https://hyperformula.handsontable.com/ |
| react | 19.3.1 | MIT | https://react.dev/ |
| react-dom | 19.3.1 | MIT | https://react.dev/ |
| regexp-to-ast | 0.4.0 | MIT | https://github.com/bd82/regexp-to-ast |
| scheduler | 0.28.0 | MIT | https://react.dev/ |
| tiny-emitter | 2.1.0 | MIT | https://github.com/scottcorgan/tiny-emitter |
| xlsx (SheetJS Community Edition) | 0.20.3 | Apache-2.0 | https://sheetjs.com/ |

Versions, licenses and homepages were read from the installed packages in the dev container. Neither Apache 2.0 package (chevrotain, xlsx) ships a NOTICE file in its installed folder, so there is no NOTICE text to copy here.

Coldspot uses HyperFormula under its GPLv3 license (`licenseKey: 'gpl-v3'`), so the app is GPLv3. See `LICENSE`.
