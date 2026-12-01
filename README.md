# Save80 Stove Tracker

A Netlify frontend backed by Firebase Authentication and Cloud Firestore Standard edition. The retired Flask/Dash/MySQL/Redis app is preserved under `legacy/` for reference only. Netlify publishes **only `dist/`**.

## Features

- Email/password accounts, verification email with persistent delivery feedback and a resend cooldown, password reset and explicit session/remember-me choice.
- Administrator-approved team access: viewer, editor and administrator.
- Individual Save80 stove registration, optional phone, string Product IDs, recipient households and validated coordinates. Date values are blank in Records and its CSV export; the actual registration date and server timestamp remain in Firestore.
- Full-height Google satellite/street map, text/state filters, sorting, stable record selection, paginated Records and CSV export with formula injection protection.
- 1,000-record database pages, 25-row table pages and explicit load-more. Search, regional/map details and export cover loaded records; load older records to include them. The Stoves registered total is counted across the entire database.
- Optional authenticated, rate-limited Netlify geocoding function; manual coordinates work without Google API billing.
- Editors and administrators can correct household/contact/location fields from Records or the selected map record. Product IDs and original registration metadata stay fixed; each correction saves an immutable before/after revision in one transaction. Deletes remain denied.

- Responsive sidebar drawer on phones, collapsible desktop navigation, a horizontally scrollable mobile records table, and persistent light/dark mode. Partner logos are at the bottom of the expanded sidebar and hidden when collapsed.

## Local development

Use Node.js 24 LTS (24.12+) and npm 11.19.0. Run `npm ci`, copy `.env.example` to `.env`, fill in your Firebase web config, and run `npm run dev`.

`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID` and `VITE_FIREBASE_APP_ID` are public web configuration. `VITE_GOOGLE_MAPS_API_KEY` is the separate browser map key; restrict it to the site hostname and Maps JavaScript API. The map defaults to satellite imagery with a street-layer switch. Never put a service-account private key, database password or Google server key in a `VITE_` variable. No Admin SDK credentials are needed by the deployed website.

## Firebase setup

1. Create a Firebase project and a **Standard edition `(default)` Firestore database** in the selected permanent region. Do not enable public/test-mode access.
2. Register a Firebase Web app and obtain its SDK configuration.
3. Enable Email/Password authentication. Set the password policy to at least 8 characters. Leave email enumeration protection enabled.
4. Add the Netlify hostname to Authentication > Settings > Authorized domains. Add localhost only if local development is needed.
5. Deploy rules and indexes using `npx -y firebase-tools@latest deploy --only firestore --project PROJECT_ID`. Rules must be deployed before real records are stored.
6. Create your first account on the website and verify your email. In the Firestore console create `members/FIREBASE_AUTH_UID` containing exactly `{ "role": "admin" }`. This privileged bootstrap happens only in the trusted console, never via self-registration.
7. Use Team access in the website to grant other verified accounts `viewer`, `editor` or `admin` access. Administrators can update other members' roles. Revocation is available by deleting the relevant `members/UID` document in the trusted Firebase console.

Accounts are now identified by email. Existing MySQL usernames/passwords are not automatically imported; users should create and verify Firebase accounts. User profile details remain in Firebase Authentication rather than a shared users collection. Membership documents contain only a role. Project/client details are shared only with explicitly approved workspace members.

## Netlify deployment

- Import this repository and select the migration branch (or main after merge).
- Build command: `npm run build`; publish directory: `dist`; Functions directory: `netlify/functions`; Node: 24; npm: 11.19.0.
- Set the four `VITE_FIREBASE_*` variables above for builds **and Functions**, and `VITE_GOOGLE_MAPS_API_KEY` for builds. Build fails if any public configuration is absent.
- Set `GOOGLE_GEOCODING_API_KEY` for Functions, enable the Google Geocoding API, restrict this separate server key to that API and configure quotas. A website/referrer-restricted browser key cannot be used for server-side geocoding. The key is never sent to the browser. Without this key, Find coordinates reports its unavailability and users enter coordinates manually.
- Deploy, then verify sign-in, access checks, registration, map selection and CSV export on the live hostname. Netlify deploy previews use the same backend if given production configuration; use a separate Firebase project for isolated testing.

`netlify.toml` defines SPA routing, API routing and security headers. The map uses Google Maps JavaScript API with its required attribution. Enable the API in the Google Cloud project associated with the website-restricted browser key. Satellite is the default view. Google venue/transit labels and icons are hidden on both layers; the map markers represent registered stoves. Map script, tile, font, worker and connection domains are allowed explicitly in the CSP; inline script execution remains blocked. Records are rendered as text; map popups do not interpret database values as HTML.

## Existing record migration

Export `zamfara_customers` from MySQL as a JSON array, preserving `id`, `name`, `address`, `phone`, `nin`, `asset_count`, `latitude`, `longitude`, `state`, `date`. Keep exports outside the repository and outside `public/`. Null or absent phone becomes blank. Rows missing required fields or coordinates must be corrected before import. Product IDs map from `nin`; leading zeros lost in the original numeric database cannot be reconstructed automatically.

Validate without connecting to Firebase:

```sh
npm run import:records -- /absolute/private/records.json --project=YOUR_PROJECT_ID
```

After a backup and dry-run review, use an authorised Application Default Credential (`GOOGLE_APPLICATION_CREDENTIALS` pointing outside this repository) and add `--commit`. The importer requires one stove per row, rejects duplicate Product IDs and grouped counts, and creates the same deterministic `stove-SHA256` documents as the app. It skips identical prior imports and refuses to overwrite conflicting records. Each successful row is durable; rerun after fixing a failure. It never logs private field values. Admin SDK access bypasses Firestore rules; use only trusted exports and an explicitly selected target project.

Do not retire the Heroku service or original database until the imported counts and fields have been reconciled. This code change alone does not transfer records or rotate credentials exposed in Git history.

## Validation

- `npm test` — validation, migration mapping, record identity, CSV safety and geocoding authorization.
- `npm run test:rules` — Firestore emulator authorization/schema tests; requires Java 21+.
- `npm run build:check` — source build without deployment configuration.
- `npm run build` — deployable build requiring Firebase configuration.
- `npm audit --audit-level=moderate` — dependency audit. Patched transitive dependencies are pinned through overrides because upstream packages retain vulnerable ranges.

See `REVIEW.md` for original-code findings and remaining operational requirements.

## Save80 programme update

The user-facing app is generalised for the TBCN–atmosfair Save80 collaboration across states/regions. The Product ID printed on each stove is the unique identifier; every new registration represents one stove and links it to a recipient and delivery location. The prior `project` and `assetCount` storage fields are retained for compatibility (`project` stores the Product ID, `assetCount` is 1 for new records). New record IDs are `stove-` plus the SHA-256 digest of the exact, trimmed Product ID. Firestore validates that relationship and prevents duplicate creation. Corrections require an atomic audit entry and cannot change Product ID or creation metadata. Leading zeroes and punctuation are preserved; IDs remain case-sensitive as printed.

The Save80 programme page uses product background and a credited stove photograph from Oliver Adria's September 2014 bigEE/Wuppertal technology guide supplied by the user. Product background is not a measured programme result. Dashboard counts do not imply certified carbon credits or quantified emission savings. Partner logos reuse the established project assets.

Historical Excel migration resumed on 1 December 2026 using the user-provided export. Imported dates and exact Product IDs are preserved; records with questionable coordinates or conflicting existing IDs are reconciled separately. The original platform database is untouched. Historical resource IDs and repository names may retain Zamfara internally; they do not restrict programme locations.

Partner logos are displayed at the bottom of the expanded authenticated navigation and on public programme pages. They are hidden when the sidebar is collapsed.

## Rollback before the 30 October client redesign

The previous production version is preserved at commit `f371ba1daddd3213b224782d6e62c346c60a2552` on branch `backup/save80-before-client-redesign-2026-10-30`. The retained Netlify production deploy is `6ae1065ee362a505a765ae73`. Publish that retained deployment in Netlify to restore the earlier UI, or deploy the backup branch. Keep an eye on auto-publishing so a later push does not replace a deliberate rollback. No database migration or rules change is part of this redesign.


## Excel upload and corrections — 1 December 2026

Administrators can open **Bulk upload** from Records or the sidebar and download `Save80-Import-Template.xlsx`. Fill its **Records** sheet, one stove per row (up to 1,000 rows / 2 MB). The five text columns are mandatory: Product ID, Recipient name, Phone number, State / region, Delivery address. IDs and phone numbers must be text to preserve leading zeroes. Latitude and Longitude may both be blank; supplying only one is rejected. The model, one-stove count and registration date are generated by the app.

The workbook is parsed in a separate browser worker. Formulas, hyperlinks/date objects, unexpected columns, malformed/oversized archives, missing fields, invalid coordinates and duplicate file IDs are rejected. Existing IDs are checked against Firestore, including records outside the loaded page. Workbooks and contact data are not uploaded to a file-storage service. Address checks send addresses to the authenticated Netlify function and Google.

**Check remaining locations** geocodes up to five addresses per request, throttled below the existing request rate limit. Coordinate pairs over **5 km** from the address result require review, as do approximate/partial or multiple address matches. This is a distance comparison, not proof of household identity or a surveyed location. For flagged rows, choose file or address coordinates and enter a review note. If lookup fails, verified supplied coordinates can be chosen explicitly; rows without any usable coordinates must be corrected or skipped. Every unresolved row must be resolved or explicitly skipped before import. A confirmation states the import and skip counts.

Import uses create-only transactions, never upserts. Successful rows remain saved if the process stops; a retry continues remaining rows. The per-session import ID prevents a lost-response retry from duplicating a completed row. Review notes and selected coordinate source are saved with Excel provenance. The results CSV describes invalid/skipped/failed rows. Upload progress is saved in IndexedDB on this browser, scoped to the Firebase project and signed-in administrator, for seven days. Reload and reopen Bulk upload to restore the same import ID, location decisions and completed-row status. No automatic import starts after restoration; review and confirm the remaining rows. Discard saved upload clears the local draft while leaving imported records intact. If browser storage is unavailable, the app shows that failure and keeps the unsaved-work warning.

Records remains a real HTML table at phone sizes with visible column borders, a sticky Product ID column and horizontal scrolling. A row click, Enter or Space selects that exact stove on Map. The separate Edit action does not trigger map navigation. Both pages open the same edit dialog, which checks changed locations and detects concurrent corrections. **View recent changes** shows the ten latest before/after revisions. Viewer access remains read-only; bulk imports are administrator-only.

Deploy the updated `firestore.rules` **before** publishing the frontend. The former UI continues to work with the new rules. Backup branch `backup/save80-before-excel-editing-2026-12-01` preserves commit `816f3732fed69c63fa5c08a287754f23c3785f52`, and Netlify deploy `6ae4bbcaa466fc10433b5e8e` preserves the prior UI. A UI rollback does not undo legitimate record corrections/imports; never replace production data with the UI source backup. Restore the earlier rules only if deliberately disabling edits, after reviewing impact.


## 1,000-row upload update

The workbook and validator accept up to 1,000 stoves (2 MB). The first database fetch covers up to 1,000 records so this migration can be viewed together; additional records remain available through Load older records. The Records table still uses 25-row pages.

Upload progress is stored locally for seven days, scoped to project and administrator account. A resumed upload keeps the original import ID, preventing a lost-response retry from creating a duplicate record. Location checks run in small, rate-limited groups. Restoring a draft never automatically writes records; the administrator reviews and confirms the remaining rows. A discarded local draft leaves imported database records intact.

The pre-update UI is preserved on `backup/save80-before-1000-uploads-2026-12-01` at commit `aec5d8ca413cf096831ffb82014ff4c522a673d3`. Source/UI rollback is separate from historical-data reconciliation.


The **Stoves registered** metric uses an unfiltered Firestore server aggregation over the whole records collection. It is independent of the 25-row table page, loaded database pages and search/region filters. Refresh, registration and completed imports refresh the total. If the count request fails, the app shows an unavailable total and a retry message instead of substituting a page count.
