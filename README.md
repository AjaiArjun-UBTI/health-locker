# Family medical locker

Astro + TypeScript + Supabase. Each signed-in account manages its own family
members and private PDF/image reports. There is no shared-family access.

## Features

- Email/password sign-up, confirmation, sign-in, and sign-out.
- Add, rename, and remove family members; member names are unique within each account.
- Upload reports with a family member, report date, and type.
- List all reports or filter by family member, type, and inclusive date range, newest report date first.
- Edit report details or delete a report and its stored file.
- Open a report in a new tab or download its original bytes.
- Server-side checks for PDF, JPG/JPEG, PNG, WebP, GIF, HEIC, or HEIF signatures, MIME,
  extension, and a 10 MB limit (10,485,760 bytes). SVG is not supported.
- Ownership policies on tables and private storage. No service-role key.
- Forms work without client-side JavaScript.

Password reset UI, shared access, OCR, and medical advice are not part of this
version. HEIC previews depend on browser support; the original can always be downloaded.

The interface is styled as a traditional medical records binder: patient tabs
filter charts, section tabs move between Overview, Reports, and Account, and each
page is presented on chart paper.

## 1. Install and run

Use Node.js 22.23.4 or newer (Node 24 LTS recommended) and npm.

```powershell
Set-Location 'C:\Users\Public\Documents\Github Copilot Training\family-medical-locker'
npm ci
npm run dev
```

Open the printed URL, normally http://localhost:4321. If configuration is
missing, the public pages work and the locker routes direct you to Setup.
There is no fake local storage or pretend upload success.

## 2. Connect your NEW Supabase project

Use a separate project, not the one for your other app.

1. In Supabase's **SQL Editor**, run the migration files in order:
   [202612110001_locker.sql](supabase/migrations/202612110001_locker.sql),
   [202612150001_manage.sql](supabase/migrations/202612150001_manage.sql), then
   [202612150002_heic.sql](supabase/migrations/202612150002_heic.sql).
   Each file is run once. They create the locker tables and private bucket, add
   owner-only editing/deletion, and allow HEIC/HEIF uploads. Don't make the bucket public.
2. In PowerShell, copy the environment template:

   ```powershell
   Copy-Item .env.example .env
   ```

3. Edit `.env` locally, using Project Settings / Connect / API in Supabase:

   ```dotenv
   PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
   PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_YOUR_KEY
   ```

   A legacy **anon** key is also supported. Never use a secret/service-role key
   or database password. The app rejects service-role keys. Do not send keys
   through chat or commit `.env`. These two values are read on the server;
   the names retain the original project's environment convention.
4. In **Authentication > URL Configuration**, set Site URL to
   `http://localhost:4321`. Add both allowed Redirect URLs:
   - `http://localhost:4321/auth/callback/`
   - `http://127.0.0.1:4321/auth/callback/`

   Use the actual port if Astro starts on a different one. Use the same hostname
   throughout your sign-up and confirmation flow.
5. Keep the **Email** provider enabled. Configure email delivery/SMTP for real
   users; the default email service is restricted and rate limited. The default
   confirmation template uses the PKCE callback. Open the confirmation email
   **in the same browser** used to sign up, then sign in if prompted.
6. Restart `npm run dev` after editing `.env`.
7. Open Account, create an account, confirm your email, add a family member, then
   upload a **dummy** PDF or supported image, including a HEIC/HEIF photo.

Do not rerun a migration on an already-initialised project; the initial
migration intentionally fails rather than silently replacing policies. If the
initial migration and manage migration have already been run, run only the
HEIC migration once. Keep the Supabase API max-row
setting at its default 1,000 or higher; the app fetches lists in 1,000-row pages.

## 3. Verify

```powershell
npm run check
npm test
```

`check` runs Astro/TypeScript diagnostics. `test` builds the Node server, then runs
Node's built-in tests:

- Input and file validation, including HEIC/HEIF signatures and exactly 10 MB and one byte over.
- Real HTTP requests to the built app with a **local Supabase test double**:
  authentication/cookies, family creation, PDF upload, listing/filtering,
  open/download bytes, isolation between accounts, invalid input, storage and
  database failures, rollback cleanup, CSRF blocking, and sign-out.
- Missing-configuration routing and accessible page structure.

These are not a substitute for testing the real Supabase project.
No tests contact your cloud project or use real medical documents.
After setup, optionally run [the transactional policy checks](supabase/tests/ownership.sql)
in SQL Editor on your development project. They create temporary test users and
metadata inside a transaction, assert ownership/FK/anonymous/storage policies,
then roll everything back. No physical files are written.

### Real-project acceptance checklist

1. Account A: add two family members. Upload a PDF for one, a PNG for the other,
   and a HEIC photo.
2. Reload the page/restart the app: members and reports must persist.
3. Filter each person: only their reports appear with the correct date and type.
4. Open and download the documents: verify their contents and filenames. If the
   browser cannot preview the HEIC file, verify its downloaded original.
5. Try a renamed text file (`fake.pdf`), SVG, and a file over 10 MB: each is rejected.
6. Account B in a separate browser profile: it sees none of A's members/reports.
   Paste A's open/download URLs: expect 404. Signed-out access redirects to login.
7. Confirm in Storage that the bucket is **private**. Anonymous/public object URLs
   must not serve documents.

Cloud sign-up/email delivery, migration execution, physical object storage, and
actual policy enforcement need this final check after you connect Supabase.

## Routes and implementation

| Route | Purpose |
| --- | --- |
| `/` | Binder cover and overview |
| `/login/` | Account registration/sign-in/status |
| `/setup/` | Setup and privacy guidance |
| `/family/` | Add, rename, and remove family members |
| `/reports/?person=UUID` | All reports or one member's reports |
| `/upload/` | Validated multipart upload |
| `/reports/UUID/open/` | Session + RLS check, then redirect to a 60-second signed URL (inline) |
| `/reports/UUID/download/` | Same, with a signed URL that forces download |
| `/auth/callback/` | Email confirmation code exchange |
| `/auth/signout/` | POST-only sign-out |

Astro middleware checks sessions using Supabase `getUser`, guards private routes,
blocks cross-origin writes, and sets private/no-store response headers. Sessions
use HttpOnly, SameSite=Lax cookies (Secure on HTTPS). The shared layout and CSS are
in `src/layouts` and `src/styles`. Server data operations are in `src/lib`.

Uploads use random paths under the account ID, never a user-supplied path.
The composite foreign key prevents associating a report with another account's
family member. Database policies allow only owner access; storage policies
allow only the owner's folder. Open/download re-check the session and query
metadata under RLS before asking Storage for a signed URL (valid 60 seconds,
created with the user's own session so the storage policy applies). The signed
link works for anyone holding it until it expires, so treat it as temporary and
do not share it. The upload form also checks type and size in the browser for
friendly messages; the server and bucket rules remain the real enforcement.

If metadata insertion fails after an upload, the app removes the unlinked file.
If cleanup also fails it displays an explicit warning with the object's path.
A network interruption/process crash can still leave an unlinked file; inspect
Reports before retrying and remove unlinked objects through the project
administrator. Database and object storage cannot share one atomic transaction.

## Production and privacy

```powershell
npm run build
npm start
```

This is now a **Node server** app, not a static-only website. Provide the Supabase
environment variables to the running server (or when building), and use a
Node-compatible host. `npm start` does not automatically load `.env`; in Node 24,
you can run `node --env-file=.env .\dist\server\entry.mjs` for a local production
check. The default production server listens on port 4321; `HOST` and `PORT`
environment variables can override it.

Before deploying, add your **exact production HTTPS hostname** to
`security.allowedDomains` in `astro.config.mjs`, rebuild, and update Supabase's
Site URL and callback allowlist. Don't use a wildcard allowed domain. Configure
HTTPS, a request body limit of at least 11 MB, and adequate memory for concurrent
10 MB uploads/downloads. Astro's Node adapter enforces an 11 MB total request cap;
the application enforces the smaller file/form limits.

File signature checking is **not antivirus/malware scanning** or a full document
parser. Only upload trusted documents; do not make a public untrusted upload
service without additional protections. Treat email access and shared devices
carefully and sign out when done.

Use dummy reports until consent, access controls, retention/deletion procedures,
account recovery, backups, audit requirements, regional data residency, and
applicable privacy/compliance obligations have been reviewed. The Supabase Free
tier is useful for development but is not a medical-data compliance guarantee
and may pause when inactive. Deleting a Supabase auth user cascades table rows but
does not automatically remove physical storage files; administrators must handle
storage retention/deletion separately. Supabase quotas and mail limits still apply.
