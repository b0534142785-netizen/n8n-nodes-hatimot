// בדיקה בלי אינטרנט: שרת מדומה במחשב (לפי docs/API.md של אתר החתימות), והנוד שולח אליו בקשות אמיתיות.
// הרצה: npm run build && npm test
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const { NodeApiError } = require('n8n-workflow');
const { Hatimot } = require('../dist/nodes/Hatimot/Hatimot.node.js');
const { HatimotTrigger, verifySignature } = require('../dist/nodes/HatimotTrigger/HatimotTrigger.node.js');
const { HatimotApi } = require('../dist/credentials/HatimotApi.credentials.js');

const KEY = 'hk_test_123';
const PDF = Buffer.from('%PDF-1.4\n% test file\n%%EOF');

// ---------- השרת המדומה ----------
const log = [];
const webhooks = [];
let rateLimitOnce = false;

const requestObj = (over = {}) => ({
	id: 'req-1',
	title: 'הסכם שירות',
	status: 'pending',
	order: 'parallel',
	source: 'api',
	externalId: null,
	metadata: null,
	signers: [{ id: 's-1', order: 0, name: 'ישראל', status: 'sent', signUrl: 'https://x/s/t' }],
	...over,
});

function send(res, status, data, headers = {}) {
	res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
	res.end(data === undefined ? '' : JSON.stringify(data));
}
const fail = (res, status, code, message, field) =>
	send(res, status, { error: { code, message, ...(field ? { field } : {}) } });

const server = http.createServer((req, res) => {
	let raw = '';
	req.on('data', (c) => (raw += c));
	req.on('end', () => {
		const url = new URL(req.url, 'http://x');
		const body = raw ? JSON.parse(raw) : undefined;
		log.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body });
		const p = url.pathname.replace(/^\/api\/v1/, '');
		if (!url.pathname.startsWith('/api/v1/')) return fail(res, 404, 'not_found', 'נתיב לא קיים');
		if (req.headers.authorization !== `Bearer ${KEY}`)
			return fail(res, 401, 'invalid_api_key', 'המפתח שגוי או מבוטל');
		if (rateLimitOnce) {
			rateLimitOnce = false;
			res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '1' });
			return res.end(JSON.stringify({ error: { code: 'rate_limited', message: 'יותר מדי בקשות' } }));
		}
		let m;
		if (req.method === 'GET' && p === '/me') return send(res, 200, { email: 'a@b.c', name: 'בדיקה', emailConnected: true });
		if (req.method === 'POST' && p === '/requests') {
			if (!body.signers?.length) return fail(res, 400, 'validation_error', 'חסר חותם', 'signers');
			return send(res, 201, requestObj({ title: body.title, externalId: body.externalId ?? null }));
		}
		if (req.method === 'GET' && p === '/requests') {
			const page = url.searchParams.get('cursor') === 'c2' ? 2 : 1;
			const lim = Number(url.searchParams.get('limit'));
			const list = Array.from({ length: Math.min(lim, page === 1 ? 3 : 2) }, (_, n) =>
				requestObj({ id: `r${page}-${n}` }),
			);
			return send(res, 200, { requests: list, nextCursor: page === 1 ? 'c2' : null });
		}
		if ((m = p.match(/^\/requests\/([^/]+)$/)) && req.method === 'GET') {
			if (m[1] === 'missing') return fail(res, 404, 'not_found', 'הבקשה לא נמצאה');
			return send(res, 200, requestObj({ id: m[1], title: 'הסכם/שירות: 2026' }));
		}
		if ((m = p.match(/^\/requests\/([^/]+)\/cancel$/)))
			return fail(res, 409, 'conflict', 'אי אפשר לבטל מסמך שנחתם');
		if ((m = p.match(/^\/requests\/([^/]+)\/(resend|remind|extend)$/)))
			return send(res, 200, requestObj({ id: m[1] }));
		if ((m = p.match(/^\/requests\/([^/]+)\/events$/)))
			return send(res, 200, { events: [{ id: 'e1', type: 'request.created' }, { id: 'e2', type: 'signer.sent' }] });
		if ((m = p.match(/^\/requests\/([^/]+)\/files\/(signed|original)$/))) {
			res.writeHead(200, { 'Content-Type': 'application/pdf' });
			return res.end(PDF);
		}
		if (req.method === 'GET' && p === '/templates')
			return send(res, 200, { templates: [{ id: 't1', name: 'חוזה', roles: ['לקוח', 'ערב'] }, { id: 't2', name: 'טופס', roles: ['לקוח'] }] });
		if ((m = p.match(/^\/templates\/([^/]+)$/))) {
			if (req.method === 'DELETE') return send(res, 200, { ok: true });
			if (req.method === 'PATCH') return send(res, 200, { id: m[1], ...body });
			return send(res, 200, { id: m[1], name: 'חוזה', roles: ['לקוח', 'ערב'] });
		}
		if (req.method === 'POST' && p === '/templates') return send(res, 201, { id: 't9', ...body, pdfBase64: undefined });
		if (req.method === 'GET' && p === '/webhooks/deliveries') return send(res, 200, { deliveries: [{ id: 'd1' }] });
		if (req.method === 'GET' && p === '/webhooks')
			return send(res, 200, { webhooks: webhooks.map(({ secret, ...w }) => w) });
		if (req.method === 'POST' && p === '/webhooks') {
			const w = { id: `w${webhooks.length + 1}`, url: body.url, events: body.events, active: true, secret: 'whsec_abc' };
			webhooks.push(w);
			return send(res, 201, w);
		}
		if ((m = p.match(/^\/webhooks\/([^/]+)\/test$/))) return send(res, 200, { ok: true, status: 200, error: null });
		if ((m = p.match(/^\/webhooks\/([^/]+)$/)) && req.method === 'DELETE') {
			const idx = webhooks.findIndex((w) => w.id === m[1]);
			if (idx < 0) return fail(res, 404, 'not_found', 'לא נמצא');
			webhooks.splice(idx, 1);
			return send(res, 200, { ok: true });
		}
		return fail(res, 404, 'not_found', 'נתיב לא קיים במדומה');
	});
});

// ---------- מה ש-n8n עושה בבקשת HTTP (מספיק קרוב לבדיקה) ----------
class AxiosError extends Error {}

function evalExpression(text, credentials) {
	if (typeof text !== 'string' || !text.startsWith('=')) return text;
	return text.slice(1).replace(/\{\{([\s\S]+?)\}\}/g, (_, expr) =>
		String(new Function('$credentials', `return (${expr});`)(credentials)),
	);
}

async function httpRequest(opts) {
	const url = new URL(opts.url);
	for (const [k, v] of Object.entries(opts.qs ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
	const headers = { ...(opts.headers ?? {}) };
	let body;
	if (opts.body !== undefined) {
		body = Buffer.isBuffer(opts.body) ? opts.body : JSON.stringify(opts.body);
		headers['Content-Type'] = headers['Content-Type'] ?? 'application/json';
	}
	const r = await fetch(url, { method: opts.method ?? 'GET', headers, body });
	const buf = Buffer.from(await r.arrayBuffer());
	const respHeaders = Object.fromEntries(r.headers.entries());
	let data = opts.encoding === 'arraybuffer' ? buf : buf.toString('utf8');
	if (opts.encoding !== 'arraybuffer' && data) {
		try { data = JSON.parse(data); } catch {}
	}
	if (r.status >= 400) {
		const e = new AxiosError(`Request failed with status code ${r.status}`);
		e.response = { status: r.status, data, headers: respHeaders };
		throw e;
	}
	return opts.returnFullResponse ? { body: data, headers: respHeaders, statusCode: r.status } : data;
}

const NODE = { name: 'חתימות דיגיטליות', type: 'hatimot', typeVersion: 1, parameters: {} };

function makeCtx(params, { items = [{ json: {} }], baseUrl, wrapErrors = false, continueOnFail = false } = {}) {
	const credentials = { baseUrl, apiKey: ` ${KEY} ` };
	const staticData = {};
	return {
		staticData,
		getInputData: () => items,
		getNode: () => NODE,
		getWorkflow: () => ({ name: 'בדיקה' }),
		continueOnFail: () => continueOnFail,
		getCredentials: async () => credentials,
		getWorkflowStaticData: () => staticData,
		getNodeWebhookUrl: () => 'https://n8n.example.com/webhook/abc/webhook',
		getCurrentNodeParameter: (name) => params[name],
		getNodeParameter: (name, a, b) => {
			const fallback = typeof a === 'number' ? b : a;
			return name in params ? params[name] : fallback;
		},
		helpers: {
			httpRequestWithAuthentication: async function (credName, opts) {
				assert.equal(credName, 'hatimotApi');
				const auth = new HatimotApi().authenticate.properties.headers;
				const withAuth = { ...opts, headers: { ...opts.headers } };
				for (const [k, v] of Object.entries(auth)) withAuth.headers[k] = evalExpression(v, credentials);
				try {
					return await httpRequest(withAuth);
				} catch (e) {
					// n8n עוטף לפעמים את השגיאה ב-NodeApiError. בודקים ששני המצבים עובדים.
					if (wrapErrors) throw new NodeApiError(NODE, e);
					throw e;
				}
			},
			assertBinaryData: () => ({ fileName: 'a.pdf', mimeType: 'application/pdf' }),
			getBinaryDataBuffer: async () => PDF,
			prepareBinaryData: async (buffer, fileName, mimeType) => ({ data: buffer.toString('base64'), fileName, mimeType }),
			returnJsonArray: (d) => (Array.isArray(d) ? d : [d]).map((json) => ({ json })),
		},
	};
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const last = () => log[log.length - 1];
let BASE;

test('בדיקת החיבור: הכתובת נבנית נכון גם עם /api/v1 ו-/ בסוף', async () => {
	const t = new HatimotApi().test.request;
	const base = evalExpression(t.baseURL, { baseUrl: `${BASE}/api/v1/` });
	assert.equal(base, `${BASE}/api/v1`);
	const r = await httpRequest({ url: base + t.url, method: t.method, headers: { Authorization: `Bearer ${KEY}` } });
	assert.equal(r.email, 'a@b.c');
});

test('יצירה מקובץ: גוף לפי התיעוד, מפתח נגד כפילות בכותרת', async () => {
	const ctx = makeCtx({
		resource: 'request', operation: 'create', title: ' הסכם ', fileSource: 'binary', binaryPropertyName: 'data',
		signers: { signer: [{ name: 'ישראל', phone: '0501234567', email: '', otp: true }, { name: 'רחל', phone: '', email: 'r@x.y', otp: false }] },
		order: 'sequential', fieldsMode: 'list',
		fields: { field: [
			{ type: 'signature', signer: 0, page: 0, x: 0.1, y: 0.8, w: 0.3, h: 0.08, required: 'auto', label: '', id: '', value: '' },
			{ type: 'text', signer: -1, page: 0, x: 0.1, y: 0.1, w: 0.4, h: 0.04, required: 'no', label: '', id: 'cust', value: 'מספר לקוח 1234' },
			{ type: 'checkbox', signer: 1, page: 1, x: 0.5, y: 0.5, w: 0.05, h: 0.05, required: 'yes', label: 'מסכים', id: '', value: 'true' },
		] },
		options: { message: 'שלום', expiresInDays: 10, sendWhatsApp: false, sendEmail: true, externalId: 'order-1', metadata: '{"crmId":55}', idempotencyKey: 'k-1' },
	}, { baseUrl: `${BASE}/` });
	const [[out]] = await new Hatimot().execute.call(ctx);
	const call = last();
	assert.equal(call.method, 'POST');
	assert.equal(call.path, '/api/v1/requests');
	assert.equal(call.headers['idempotency-key'], 'k-1');
	assert.equal(call.headers.authorization, `Bearer ${KEY}`);
	const b = call.body;
	assert.equal(b.title, 'הסכם');
	assert.equal(b.pdfBase64, PDF.toString('base64'));
	assert.equal(b.order, 'sequential');
	assert.deepEqual(b.signers, [{ name: 'ישראל', phone: '0501234567', otp: true }, { name: 'רחל', email: 'r@x.y', otp: false }]);
	assert.deepEqual(b.fields[0], { type: 'signature', page: 0, x: 0.1, y: 0.8, w: 0.3, h: 0.08, signer: 0 });
	assert.deepEqual(b.fields[1], { type: 'text', page: 0, x: 0.1, y: 0.1, w: 0.4, h: 0.04, signer: null, required: false, id: 'cust', value: 'מספר לקוח 1234' });
	assert.equal(b.fields[2].value, true);
	assert.equal(b.fields[2].required, true);
	assert.deepEqual(b.metadata, { crmId: 55 });
	assert.equal(b.sendWhatsApp, false);
	assert.equal(b.sendEmail, true);
	assert.equal(b.signers[1].email, 'r@x.y');
	assert.equal(b.expiresInDays, 10);
	assert.equal(out.json.externalId, 'order-1');
	assert.deepEqual(out.pairedItem, { item: 0 });
});

test('יצירה מקישור, שדות כ-JSON', async () => {
	const ctx = makeCtx({
		resource: 'request', operation: 'create', title: 'x', fileSource: 'url', pdfUrl: 'https://e.com/a.pdf',
		signers: { signer: [{ name: 'א' }] }, order: 'parallel', fieldsMode: 'json',
		fieldsJson: '[{"type":"signature","page":0,"x":0,"y":0,"w":0.1,"h":0.1,"signer":0}]', options: {},
	}, { baseUrl: BASE });
	await new Hatimot().execute.call(ctx);
	assert.equal(last().body.pdfUrl, 'https://e.com/a.pdf');
	assert.equal(last().body.pdfBase64, undefined);
	assert.equal(last().body.fields.length, 1);
	assert.equal(last().headers['idempotency-key'], undefined);
});

test('יצירה מתבנית: חותמים לפי תפקיד, מילוי מראש', async () => {
	const node = new Hatimot();
	const ctx = makeCtx({
		resource: 'request', operation: 'createFromTemplate', templateId: 't1', title: '', order: 'template',
		roleSigners: { signer: [{ role: '1', name: 'ערב' }, { role: '0', name: 'לקוח', phone: '050' }] },
		prefill: { item: [{ key: 'address', value: 'ירושלים' }] }, options: {},
	}, { baseUrl: BASE });
	const templates = await node.methods.loadOptions.getTemplates.call(ctx);
	assert.deepEqual(templates.map((t) => t.value), ['t1', 't2']);
	const roles = await node.methods.loadOptions.getTemplateRoles.call(ctx);
	assert.deepEqual(roles, [{ name: '1. לקוח', value: '0' }, { name: '2. ערב', value: '1' }]);
	await node.execute.call(ctx);
	const b = last().body;
	assert.equal(b.templateId, 't1');
	assert.deepEqual(b.signers.map((s) => s.name), ['לקוח', 'ערב']);
	assert.deepEqual(b.prefill, { address: 'ירושלים' });
	assert.equal(b.order, undefined);
	assert.equal(b.title, undefined);
	assert.equal(b.fields, undefined);
});

test('רשימה: מעבר בין דפים עם cursor, סינונים', async () => {
	const ctx = makeCtx({
		resource: 'request', operation: 'getAll', returnAll: true,
		filters: { status: ['pending', 'completed'], q: 'הסכם', createdFrom: '2026-11-01T00:00:00' },
	}, { baseUrl: BASE });
	const start = log.length;
	const [out] = await new Hatimot().execute.call(ctx);
	assert.equal(out.length, 5);
	const calls = log.slice(start);
	assert.equal(calls.length, 2);
	assert.equal(calls[0].query.status, 'pending,completed');
	assert.equal(calls[0].query.limit, '100');
	assert.equal(calls[1].query.cursor, 'c2');
	assert.ok(calls[0].query.createdFrom.endsWith('Z'));

	const ctx2 = makeCtx({ resource: 'request', operation: 'getAll', returnAll: false, limit: 2, filters: {} }, { baseUrl: BASE });
	const [out2] = await new Hatimot().execute.call(ctx2);
	assert.equal(out2.length, 2);
	assert.equal(last().query.limit, '2');
});

test('הורדה: קובץ PDF עם שם מהכותרת', async () => {
	const ctx = makeCtx({ resource: 'request', operation: 'download', id: 'req-7', fileType: 'signed', binaryPropertyName: 'data' }, { baseUrl: BASE, wrapErrors: true });
	const [[out]] = await new Hatimot().execute.call(ctx);
	assert.equal(last().path, '/api/v1/requests/req-7/files/signed');
	assert.equal(out.binary.data.fileName, 'הסכם שירות 2026 - חתום.pdf');
	assert.equal(Buffer.from(out.binary.data.data, 'base64').toString(), PDF.toString());
	assert.equal(out.json.size, PDF.length);
});

test('פעולות על בקשה: ביטול, שליחה מחדש, תזכורת, הארכה, היסטוריה, תיעוד', async () => {
	const run = (params) => new Hatimot().execute.call(makeCtx({ resource: 'request', id: 'r1', ...params }, { baseUrl: BASE }));
	await run({ operation: 'resend', signerId: 's-1', channel: 'email' });
	assert.deepEqual(last().body, { signerId: 's-1', channel: 'email' });
	await run({ operation: 'remind', channel: 'both', signerId: '' });
	assert.equal(last().path, '/api/v1/requests/r1/remind');
	assert.deepEqual(last().body, {});
	await run({ operation: 'remind', channel: 'whatsapp' });
	assert.deepEqual(last().body, { channel: 'whatsapp' });
	await run({ operation: 'extend', days: 7 });
	assert.deepEqual(last().body, { expiresInDays: 7 });
	const [events] = await run({ operation: 'getEvents' });
	assert.equal(events.length, 2);
});

test('שגיאה: ההודעה בעברית מהשרת, עם קוד ו-HTTP (גם כש-n8n עוטף את השגיאה)', async () => {
	for (const wrapErrors of [false, true]) {
		const ctx = makeCtx({ resource: 'request', operation: 'cancel', id: 'r1', reason: 'טעות' }, { baseUrl: BASE, wrapErrors });
		await assert.rejects(new Hatimot().execute.call(ctx), (e) => {
			assert.ok(e instanceof NodeApiError);
			assert.equal(e.message, 'אי אפשר לבטל מסמך שנחתם');
			assert.match(e.description, /conflict/);
			assert.equal(e.httpCode, '409');
			return true;
		});
		assert.deepEqual(last().body, { reason: 'טעות' });
	}
});

test('שגיאה עם continueOnFail: ממשיכים, והשגיאה בתוצאה', async () => {
	const ctx = makeCtx({ resource: 'request', operation: 'get', id: 'missing' }, { baseUrl: BASE, continueOnFail: true, items: [{ json: {} }, { json: {} }] });
	const [out] = await new Hatimot().execute.call(ctx);
	assert.equal(out.length, 2);
	assert.equal(out[0].json.error, 'הבקשה לא נמצאה');
	assert.deepEqual(out[1].pairedItem, { item: 1 });
});

test('מפתח שגוי: הודעה ברורה', async () => {
	const ctx = makeCtx({ resource: 'webhook', operation: 'getAll' }, { baseUrl: BASE });
	ctx.getCredentials = async () => ({ baseUrl: BASE, apiKey: 'hk_wrong' });
	// גם ה-authenticate צריך את המפתח השגוי
	const orig = ctx.helpers.httpRequestWithAuthentication;
	ctx.helpers.httpRequestWithAuthentication = async (n, o) => httpRequest({ ...o, headers: { ...o.headers, Authorization: 'Bearer hk_wrong' } }).catch((e) => { throw e; });
	await assert.rejects(new Hatimot().execute.call(ctx), /המפתח שגוי או מבוטל/);
	ctx.helpers.httpRequestWithAuthentication = orig;
});

test('429: מחכים לפי Retry-After ומנסים שוב', async () => {
	rateLimitOnce = true;
	const t0 = Date.now();
	const [out] = await new Hatimot().execute.call(makeCtx({ resource: 'webhook', operation: 'getDeliveries', limit: 5 }, { baseUrl: BASE }));
	assert.ok(Date.now() - t0 >= 900);
	assert.equal(out[0].json.id, 'd1');
	assert.equal(last().query.limit, '5');
});

test('תבניות: יצירה, רשימה, עדכון, מחיקה', async () => {
	const run = (params) => new Hatimot().execute.call(makeCtx({ resource: 'template', ...params }, { baseUrl: BASE }));
	await run({ operation: 'create', name: 'חוזה', fileSource: 'url', pdfUrl: 'https://e.com/a.pdf', roles: ['לקוח', ' ', 'ערב'], order: 'parallel', fieldsMode: 'none' });
	assert.deepEqual(last().body, { name: 'חוזה', pdfUrl: 'https://e.com/a.pdf', order: 'parallel', roles: ['לקוח', 'ערב'] });
	const [list] = await run({ operation: 'getAll', returnAll: false, limit: 1 });
	assert.equal(list.length, 1);
	await run({ operation: 'update', id: 't1', updateFields: { name: 'חדש', fieldsJson: '[]' } });
	assert.equal(last().method, 'PATCH');
	assert.deepEqual(last().body, { name: 'חדש', fields: [] });
	const [del] = await run({ operation: 'delete', id: 't1' });
	assert.deepEqual(del[0].json, { deleted: true, id: 't1' });
});

test('טריגר: רישום, בדיקה שקיים, מחיקה', async () => {
	const trig = new HatimotTrigger();
	const ctx = makeCtx({ events: ['signer.signed', 'request.completed'] }, { baseUrl: BASE });
	const hooks = trig.webhookMethods.default;
	assert.equal(await hooks.checkExists.call(ctx), false);
	assert.equal(await hooks.create.call(ctx), true);
	assert.deepEqual(last().body.events, ['signer.signed', 'request.completed']);
	assert.equal(last().body.url, 'https://n8n.example.com/webhook/abc/webhook');
	assert.equal(ctx.staticData.webhookSecret, 'whsec_abc');
	assert.equal(await hooks.checkExists.call(ctx), true);
	assert.equal(await hooks.delete.call(ctx), true);
	assert.equal(webhooks.length, 0);
	assert.equal(ctx.staticData.webhookId, undefined);
	// מחיקה כשכבר נמחק באתר: עדיין מצליח
	ctx.staticData.webhookId = 'gone';
	assert.equal(await hooks.delete.call(ctx), true);
	// '*' עם עוד אירועים: נשלח רק '*'
	const ctx2 = makeCtx({ events: ['*', 'signer.sent'] }, { baseUrl: BASE });
	await hooks.create.call(ctx2);
	assert.deepEqual(last().body.events, ['*']);
	await hooks.delete.call(ctx2);
});

function webhookCtx({ body, secret = 'whsec_abc', sign = secret, ts = Math.floor(Date.now() / 1000), params = {} }) {
	const raw = Buffer.from(JSON.stringify(body));
	const sig = 'v1=' + crypto.createHmac('sha256', sign).update(`${ts}.${raw}`).digest('hex');
	const response = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { this.sent = d; return this; }, send(d) { this.sent = d; return this; } };
	const ctx = makeCtx({ events: ['*'], options: {}, ...params }, { baseUrl: BASE });
	ctx.staticData.webhookSecret = secret;
	Object.assign(ctx, {
		response,
		getRequestObject: () => ({ rawBody: raw }),
		getResponseObject: () => response,
		getHeaderData: () => ({ 'x-hatimot-timestamp': String(ts), 'x-hatimot-signature': sig, 'x-hatimot-event': body.event }),
		getBodyData: () => body,
	});
	return ctx;
}

test('טריגר: חתימה נכונה עוברת, שגויה או ישנה נדחית', async () => {
	const trig = new HatimotTrigger();
	const body = { id: 'd1', event: 'signer.signed', data: { request: { id: 'r1', externalId: 'order-1', title: 'הסכם' } } };
	let r = await trig.webhook.call(webhookCtx({ body }));
	assert.equal(r.workflowData[0][0].json.data.request.title, 'הסכם');

	let ctx = webhookCtx({ body, sign: 'whsec_other' });
	r = await trig.webhook.call(ctx);
	assert.equal(r.noWebhookResponse, true);
	assert.equal(ctx.response.statusCode, 401);

	ctx = webhookCtx({ body, ts: Math.floor(Date.now() / 1000) - 600 });
	r = await trig.webhook.call(ctx);
	assert.equal(ctx.response.statusCode, 401);

	// סינון לפי מזהה חיצוני
	r = await trig.webhook.call(webhookCtx({ body, params: { options: { externalId: 'order-2' } } }));
	assert.equal(r.workflowData, undefined);
	r = await trig.webhook.call(webhookCtx({ body, params: { options: { externalId: 'order-1' } } }));
	assert.equal(r.workflowData.length, 1);

	// אירוע שלא נבחר, והודעת בדיקה
	r = await trig.webhook.call(webhookCtx({ body, params: { events: ['request.completed'] } }));
	assert.equal(r.workflowData, undefined);
	r = await trig.webhook.call(webhookCtx({ body: { event: 'ping' } }));
	assert.equal(r.workflowData, undefined);
	r = await trig.webhook.call(webhookCtx({ body: { event: 'ping' }, params: { options: { includePing: true } } }));
	assert.equal(r.workflowData.length, 1);

	assert.equal(verifySignature('', '1', 'x', 'v1=00'), false);
});

test('הגדרות הנוד: כלי ל-AI, שמות, חיבור', () => {
	const d = new Hatimot().description;
	assert.equal(d.name, 'hatimot');
	assert.equal(d.usableAsTool, true);
	assert.equal(d.credentials[0].name, 'hatimotApi');
	assert.equal(new HatimotTrigger().description.name, 'hatimotTrigger');
	assert.equal(new HatimotApi().name, 'hatimotApi');
});

(async () => {
	await new Promise((r) => server.listen(0, '127.0.0.1', r));
	BASE = `http://127.0.0.1:${server.address().port}`;
	let failed = 0;
	for (const t of tests) {
		try {
			await t.fn();
			console.log(`עבר: ${t.name}`);
		} catch (e) {
			failed++;
			console.log(`נכשל: ${t.name}\n  ${e.stack}`);
		}
	}
	server.close();
	console.log(failed ? `\n${failed} נכשלו מתוך ${tests.length}` : `\nכל ${tests.length} הבדיקות עברו`);
	process.exit(failed ? 1 : 0);
})();
