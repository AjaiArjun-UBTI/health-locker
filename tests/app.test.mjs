import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const project = new URL('../', import.meta.url);
const owner = '11111111-1111-4111-8111-111111111111';
const stranger = '22222222-2222-4222-8222-222222222222';
const memberId = '33333333-3333-4333-8333-333333333333';
const foreignMemberId = '44444444-4444-4444-8444-444444444444';
const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
const heic = Buffer.alloc(32);
heic.writeUInt32BE(24, 0);
heic.write('ftyp', 4);
heic.write('heic', 8);

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

async function startApp(t, config = {}) {
  const reservation = createServer();
  const url = await listen(reservation);
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  let log = '';
  const child = spawn(process.execPath, ['dist/server/entry.mjs'], {
    cwd: project,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      PUBLIC_SUPABASE_URL: '',
      PUBLIC_SUPABASE_PUBLISHABLE_KEY: '',
      ...config,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (data) => { log = (log + data).slice(-8000); });
  child.stderr.on('data', (data) => { log = (log + data).slice(-8000); });
  t.after(async () => {
    if (child.exitCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
  });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) assert.fail(`App exited: ${log}`);
    try {
      await fetch(url);
      return url;
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      await delay(50);
    }
  }
  assert.fail(`App did not start: ${log}`);
}

function browser(base) {
  const cookies = new Map();
  return async (path, body, options = {}) => {
    const headers = new Headers(options.headers);
    if (cookies.size) headers.set('cookie', [...cookies].map(([key, value]) => `${key}=${value}`).join('; '));
    if (body) headers.set('origin', base);
    const response = await fetch(new URL(path, base), {
      ...options,
      headers,
      method: body ? 'POST' : 'GET',
      body,
      redirect: 'manual',
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(';');
      const index = pair.indexOf('=');
      cookies.set(pair.slice(0, index), pair.slice(index + 1));
    }
    return response;
  };
}

test('Unconfigured app has accessible pages, working routes, and explicit setup gate', async (t) => {
  const base = await startApp(t);
  for (const [path, title] of [
    ['/', 'Overview'],
    ['/login/', 'Account'],
    ['/setup/', 'Setup'],
  ]) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.ok(html.includes(`<title>${title} | Family medical locker</title>`));
    assert.match(html, /<html lang="en">/);
    assert.equal((html.match(/<h1(?:\s|>)/g) ?? []).length, 1);
    assert.match(html, /href="#main"/);
    if (path !== '/setup/') assert.match(html, /aria-current="page"/);
  }
  for (const path of ['/family/', '/reports/', '/upload/']) {
    const response = await fetch(base + path, { redirect: 'manual' });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), '/setup/');
  }
  const missing = await fetch(base + '/does-not-exist/');
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /get you back home/);
});

test('Authenticated locker workflows against a local Supabase HTTP test double', async (t) => {
  const state = {
    members: [],
    reports: [],
    files: new Map(),
    failMetadata: false,
    failCleanup: false,
    failUpload: false,
    failRead: false,
  };
  const user = (id) => ({
    id, aud: 'authenticated', role: 'authenticated',
    email: id === owner ? 'alex@example.test' : 'other@example.test',
    app_metadata: {}, user_metadata: {}, created_at: '2026-12-11T00:00:00Z',
  });
  const expiresAt = Math.floor(Date.now() / 1000) + 3600;
  const token = (id) => [
    Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
    Buffer.from(JSON.stringify({ sub: id, exp: expiresAt, role: 'authenticated' })).toString('base64url'),
    'test-signature',
  ].join('.');
  const session = (id) => ({
    access_token: token(id), refresh_token: `refresh-${id}`, token_type: 'bearer',
    expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: user(id),
  });
  const backend = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let uid = '';
    const bearer = req.headers.authorization?.replace('Bearer ', '');
    if (bearer === token(owner)) uid = owner;
    if (bearer === token(stranger)) uid = stranger;
    // The test double models RLS for HTTP workflow tests; SQL policies need a real project test too.
    const json = (body, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    if (url.pathname === '/auth/v1/token') {
      const credentials = JSON.parse(body);
      if (credentials.password !== 'test-password-123') return json({ msg: 'Invalid credentials' }, 400);
      return json(session(credentials.email === 'other@example.test' ? stranger : owner));
    }
    if (url.pathname === '/auth/v1/user') {
      return uid ? json(user(uid)) : json({ msg: 'Invalid JWT' }, 401);
    }
    if (url.pathname === '/auth/v1/logout') return json({});
    if (url.pathname === '/auth/v1/signup') return json(user(owner));
    const signPrefix = '/storage/v1/object/sign/medical-reports/';
    if (url.pathname.startsWith(signPrefix) && req.method === 'GET') {
      const file = state.files.get(decodeURIComponent(url.pathname.slice(signPrefix.length)));
      if (url.searchParams.get('token') !== 'signed-token' || !file) return json({ message: 'Invalid token' }, 400);
      const headers = { 'content-type': file.type };
      if (url.searchParams.has('download')) headers['content-disposition'] = `attachment; filename="${url.searchParams.get('download')}"`;
      res.writeHead(200, headers);
      return res.end(file.bytes);
    }
    if (!uid) return json({ message: 'Not authenticated' }, 401);
    const signUrlPrefix = '/storage/v1/object/sign/medical-reports/';
    if (url.pathname.startsWith(signUrlPrefix) && req.method === 'POST') {
      const path = decodeURIComponent(url.pathname.slice(signUrlPrefix.length));
      if (!path.startsWith(uid + '/')) return json({ message: 'RLS denied' }, 403);
      if (!state.files.has(path)) return json({ message: 'Object not found' }, 404);
      return json({ signedURL: `/object/sign/medical-reports/${path}?token=signed-token` });
    }
    if (url.pathname === '/rest/v1/locker_family_members') {      if (state.failRead) return json({ message: 'Database unavailable' }, 503);
      if (req.method === 'POST') {
        const data = JSON.parse(body);
        if (data.owner_id !== uid) return json({ message: 'RLS denied' }, 403);
        if (state.members.some((item) => item.owner_id === uid && item.name.toLowerCase() === data.name.toLowerCase())) {
          return json({ code: '23505', message: 'Duplicate' }, 409);
        }
        const firstForOwner = !state.members.some((item) => item.owner_id === uid);
        state.members.push({
          ...data,
          id: firstForOwner ? (uid === owner ? memberId : foreignMemberId) : crypto.randomUUID(),
          created_at: new Date().toISOString(),
        });
        return json(null, 201);
      }
      let result = state.members.filter((item) => item.owner_id === uid);
      if (url.searchParams.has('id')) result = result.filter((item) => `eq.${item.id}` === url.searchParams.get('id'));
      return json(result);
    }
    if (url.pathname === '/rest/v1/locker_reports') {
      if (req.method === 'POST') {
        if (state.failMetadata) return json({ message: 'Insert failed' }, 500);
        const data = JSON.parse(body);
        if (data.owner_id !== uid || !state.members.some((item) => item.id === data.person_id && item.owner_id === uid)) {
          return json({ message: 'RLS denied' }, 403);
        }
        state.reports.push({ ...data, created_at: new Date().toISOString() });
        return json(null, 201);
      }
      let result = state.reports.filter((item) => item.owner_id === uid);
      for (const column of ['id', 'person_id']) {
        if (url.searchParams.has(column)) result = result.filter((item) => `eq.${item[column]}` === url.searchParams.get(column));
      }
      return json(result.sort((a, b) => b.report_date.localeCompare(a.report_date)));
    }
    if (url.pathname === '/storage/v1/object/medical-reports' && req.method === 'DELETE') {
      if (state.failCleanup) return json({ message: 'Remove failed' }, 500);
      for (const path of JSON.parse(body).prefixes) state.files.delete(path);
      return json([]);
    }
    const storagePrefix = '/storage/v1/object/medical-reports/';
    if (url.pathname.startsWith(storagePrefix)) {
      const path = decodeURIComponent(url.pathname.slice(storagePrefix.length));
      if (!path.startsWith(uid + '/')) return json({ message: 'RLS denied' }, 403);
      if (req.method === 'POST') {
        if (state.failUpload) return json({ message: 'Quota exceeded' }, 400);
        state.files.set(path, { bytes: body, type: req.headers['content-type'] });
        return json({ Key: `medical-reports/${path}` });
      }
      const file = state.files.get(path);
      if (!file) return json({ message: 'Not found' }, 404);
      res.writeHead(200, { 'content-type': file.type });
      return res.end(file.bytes);
    }
    return json({ message: `Unhandled mock path: ${req.method} ${url.pathname}` }, 500);
  });
  const supabase = await listen(backend);
  t.after(() => new Promise((resolve) => backend.close(resolve)));
  const base = await startApp(t, {
    PUBLIC_SUPABASE_URL: supabase,
    PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  });
  const request = browser(base);
  const other = browser(base);
  const credentials = (email = 'alex@example.test', password = 'test-password-123') =>
    new URLSearchParams({ email, password, action: 'signin' });
  const upload = (bytes = pdf, name = 'prescription.pdf', person = memberId, date = '2026-12-01', type = 'prescription', mime = 'application/pdf') => {
    const form = new FormData();
    form.set('report', new File([bytes], name, { type: mime }));
    form.set('person', person);
    form.set('date', date);
    form.set('type', type);
    return form;
  };

  await t.test('Protected pages require sign-in and invalid credentials show an error', async () => {
    const protectedPage = await request('/family/');
    assert.equal(protectedPage.status, 303);
    assert.equal(protectedPage.headers.get('location'), '/login/');
    const invalid = await request('/login/', credentials('alex@example.test', 'wrong-password'));
    assert.equal(invalid.status, 400, await invalid.clone().text());
    assert.match(await invalid.text(), /Sign-in failed/);
  });

  await t.test('Sign-up explains email confirmation and invalid callbacks are handled', async () => {
    const signup = browser(base);
    const form = credentials();
    form.set('action', 'signup');
    const response = await signup('/login/', form);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Check your email to confirm/);
    const callback = await signup('/auth/callback/');
    assert.equal(callback.status, 303);
    assert.equal(callback.headers.get('location'), '/login/?error=confirmation');
  });

  await t.test('Sign-in uses HttpOnly cookies and family creation persists', async () => {
    const response = await request('/login/', credentials());
    assert.equal(response.status, 303, await response.clone().text());
    assert.match(response.headers.getSetCookie().join(';'), /HttpOnly/i);
    let family = await request('/family/');
    assert.match(await family.text(), /No family members yet/);
    const added = await request('/family/', new URLSearchParams({ name: 'Alex' }));
    assert.equal(added.status, 303);
    family = await request('/family/');
    assert.match(await family.text(), /Alex/);
    const duplicate = await request('/family/', new URLSearchParams({ name: 'alex' }));
    assert.equal(duplicate.status, 400);
    assert.match(await duplicate.text(), /already exists/);
  });

  await t.test('Report form is usable and valid uploads persist metadata and bytes', async () => {
    const page = await request('/upload/');
    const html = await page.text();
    assert.match(html, /enctype="multipart\/form-data"/);
    assert.match(html, /Maximum 10 MB/);
    assert.match(html, /accept="\.pdf/);
    assert.match(html, /id="file-error"/);
    assert.match(html, /setCustomValidity/);
    assert.doesNotMatch(html, /<button[^>]*disabled/);
    const response = await request('/upload/', upload());
    assert.equal(response.status, 303, await response.clone().text());
    assert.equal(response.headers.get('location'), `/reports/?person=${memberId}&saved=1`);
    assert.equal(state.reports.length, 1);
    assert.equal(state.reports[0].report_date, '2026-12-01');
    assert.equal(state.reports[0].person_id, memberId);
    assert.equal(state.reports[0].report_type, 'prescription');
    assert.equal(state.files.size, 1);
  });

  await t.test('Reports are listed with metadata, filter, and open/download links', async () => {
    const response = await request(`/reports/?person=${memberId}`);
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(html, /prescription.pdf/);
    assert.match(html, /Dec 1, 2026/);
    assert.match(html, /Prescription/);
    assert.match(html, /Alex/);
    assert.ok(html.includes(`/reports/${state.reports[0].id}/open/`));
    assert.ok(html.includes(`/reports/${state.reports[0].id}/download/`));
    const invalid = await request('/reports/?person=invalid');
    assert.equal(invalid.status, 400);
    assert.match(await invalid.text(), /valid family member/);
  });

  await t.test('Open and download redirect to short-lived signed URLs that serve the exact bytes', async () => {
    for (const [action, disposition] of [['open', null], ['download', 'attachment']]) {
      const redirect = await request(`/reports/${state.reports[0].id}/${action}/`);
      assert.equal(redirect.status, 303, await redirect.clone().text());
      assert.match(redirect.headers.get('cache-control'), /no-store/);
      const signed = new URL(redirect.headers.get('location'));
      assert.match(signed.pathname, /\/object\/sign\/medical-reports\//);
      assert.equal(signed.searchParams.has('download'), action === 'download');
      const response = await fetch(signed);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'application/pdf');
      if (disposition) assert.ok(response.headers.get('content-disposition').startsWith(disposition));
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), pdf);
    }
    assert.equal((await request('/reports/not-an-id/open/')).status, 404);
    assert.equal((await request(`/reports/${crypto.randomUUID()}/open/`)).status, 404);
  });

  await t.test('Another account cannot list, filter, upload to, open, or download the first account records', async () => {
    assert.equal((await other('/login/', credentials('other@example.test'))).status, 303);
    const family = await other('/family/');
    assert.doesNotMatch(await family.text(), />Alex</);
    assert.match(await (await other('/reports/')).text(), /No reports yet/);
    assert.equal((await other(`/reports/?person=${memberId}`)).status, 400);
    assert.equal((await other('/upload/', upload())).status, 400);
    for (const action of ['open', 'download']) {
      assert.equal((await other(`/reports/${state.reports[0].id}/${action}/`)).status, 404);
    }
    await other('/family/', new URLSearchParams({ name: 'Other person' }));
    assert.equal((await other('/upload/', upload(pdf, 'other.pdf', foreignMemberId))).status, 303);
    assert.equal((await request(`/reports/?person=${foreignMemberId}`)).status, 400);
    assert.doesNotMatch(await (await request('/reports/')).text(), /other.pdf/);
  });

  await t.test('Images persist and filtering keeps two family members separate', async () => {
    await request('/family/', new URLSearchParams({ name: 'Sam' }));
    const sam = state.members.find((member) => member.owner_id === owner && member.name === 'Sam');
    assert.ok(sam);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
    const uploaded = await request('/upload/', upload(png, 'lab-image.png', sam.id, '2026-12-10', 'lab-report', 'image/png'));
    assert.equal(uploaded.status, 303);
    const heicUploaded = await request('/upload/', upload(heic, 'iphone-photo.heic', sam.id, '2026-12-09', 'other', 'image/heic'));
    assert.equal(heicUploaded.status, 303, await heicUploaded.clone().text());
    const samHtml = await (await request(`/reports/?person=${sam.id}`)).text();
    assert.match(samHtml, /lab-image.png/);
    assert.match(samHtml, /iphone-photo.heic/);
    assert.doesNotMatch(samHtml, /prescription.pdf/);
    const alexHtml = await (await request(`/reports/?person=${memberId}`)).text();
    assert.match(alexHtml, /prescription.pdf/);
    assert.doesNotMatch(alexHtml, /lab-image.png/);
    const all = await (await request('/reports/')).text();
    assert.ok(all.indexOf('lab-image.png') < all.indexOf('prescription.pdf'));
    const report = state.reports.find((item) => item.file_name === 'lab-image.png');
    const imageRedirect = await request(`/reports/${report.id}/download/`);
    assert.equal(imageRedirect.status, 303);
    const image = await fetch(imageRedirect.headers.get('location'));
    assert.equal(image.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
    const heicReport = state.reports.find((item) => item.file_name === 'iphone-photo.heic');
    assert.equal(heicReport.mime_type, 'image/heic');
    const heicRedirect = await request(`/reports/${heicReport.id}/download/`);
    assert.equal(heicRedirect.status, 303);
    const heicDownload = await fetch(heicRedirect.headers.get('location'));
    assert.equal(heicDownload.headers.get('content-type'), 'image/heic');
    assert.deepEqual(Buffer.from(await heicDownload.arrayBuffer()), heic);
  });

  await t.test('HTML disguised as PDF, invalid metadata, and oversized uploads are rejected', async () => {
    const before = state.reports.length;
    assert.equal((await request('/upload/', upload(Buffer.from('<html>fake</html>')))).status, 400);
    assert.equal((await request('/upload/', upload(pdf, 'report.pdf', memberId, '2026-02-30'))).status, 400);
    assert.equal((await request('/upload/', upload(pdf, 'report.pdf', memberId, '2026-12-01', 'bad'))).status, 400);
    const tooBig = new Uint8Array(10 * 1024 * 1024 + 1);
    tooBig.set(pdf);
    const oversized = await request('/upload/', upload(tooBig));
    assert.equal(oversized.status, 400);
    assert.match(await oversized.text(), /10 MB/);
    assert.equal(state.reports.length, before);
  });

  await t.test('Failed metadata save cleans up its file and cleanup failures are surfaced', async () => {
    const before = state.files.size;
    state.failMetadata = true;
    const failed = await request('/upload/', upload());
    assert.equal(failed.status, 503);
    assert.match(await failed.text(), /uploaded file was removed/);
    assert.equal(state.files.size, before);
    state.failCleanup = true;
    const orphan = await request('/upload/', upload());
    assert.equal(orphan.status, 503);
    assert.match(await orphan.text(), /could not be removed/);
    assert.equal(state.files.size, before + 1);
    state.failMetadata = false;
    state.failCleanup = false;
  });

  await t.test('Storage and database outages surface errors, not false success/empty states', async () => {
    state.failUpload = true;
    const uploadFailed = await request('/upload/', upload());
    assert.equal(uploadFailed.status, 503);
    assert.match(await uploadFailed.text(), /could not be uploaded/);
    state.failUpload = false;
    state.failRead = true;
    const databaseFailed = await request('/family/');
    assert.equal(databaseFailed.status, 503);
    const html = await databaseFailed.text();
    assert.match(html, /Unable to load family members/);
    assert.doesNotMatch(html, /No family members yet/);
    state.failRead = false;
    const report = state.reports[0];
    const file = state.files.get(report.storage_path);
    state.files.delete(report.storage_path);
    assert.equal((await request(`/reports/${report.id}/open/`)).status, 503);
    state.files.set(report.storage_path, file);
  });

  await t.test('Cross-origin writes are blocked, and sign-out removes access', async () => {
    const crossOrigin = await fetch(base + '/family/', {
      method: 'POST',
      headers: { origin: 'https://untrusted.example' },
      body: new URLSearchParams({ name: 'Injected' }),
    });
    assert.equal(crossOrigin.status, 403);
    const sameOriginReferer = await fetch(base + '/family/', {
      method: 'POST',
      headers: { referer: base + '/login/' },
      body: new URLSearchParams({ name: 'Test' }),
      redirect: 'manual',
    });
    assert.equal(sameOriginReferer.status, 303);
    const sameOriginFetchMetadata = await fetch(base + '/family/', {
      method: 'POST',
      headers: { 'sec-fetch-site': 'same-origin' },
      body: new URLSearchParams({ name: 'Test' }),
      redirect: 'manual',
    });
    assert.equal(sameOriginFetchMetadata.status, 303);
    const opaqueOriginWithSameOriginFetchMetadata = await fetch(base + '/family/', {
      method: 'POST',
      headers: { origin: 'null', 'sec-fetch-site': 'same-origin' },
      body: new URLSearchParams({ name: 'Test' }),
      redirect: 'manual',
    });
    assert.equal(opaqueOriginWithSameOriginFetchMetadata.status, 303);
    const opaqueOriginWithCrossSiteFetchMetadata = await fetch(base + '/family/', {
      method: 'POST',
      headers: { origin: 'null', 'sec-fetch-site': 'cross-site' },
      body: new URLSearchParams({ name: 'Test' }),
      redirect: 'manual',
    });
    assert.equal(opaqueOriginWithCrossSiteFetchMetadata.status, 403);
    const missingOriginMetadata = await fetch(base + '/family/', {
      method: 'POST',
      body: new URLSearchParams({ name: 'Test' }),
      redirect: 'manual',
    });
    assert.equal(missingOriginMetadata.status, 403);
    assert.equal((await request('/auth/signout/', new URLSearchParams())).status, 303);
    assert.equal((await request('/reports/')).headers.get('location'), '/login/');
  });
});
