// בדיקה חיה: הנוד שולח בקשות אמיתיות לאתר החתימות באוויר.
// הרצה: npm run build, ואז:
//   BASE=https://hatimot.vercel.app KEY=hk_... HATIMOT_DIR=<תיקיית האתר> HOOK_URL=<מקלט> HOOK_LOG=<יומן המקלט> node test/live.test.js
// HOOK_URL ו-HOOK_LOG: מקלט ציבורי להתראות, כדי לבדוק את הטריגר עם התראה אמיתית מהאתר. בלעדיהם הבדיקה הזאת מדלגת.
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { NodeApiError } = require('n8n-workflow');
const { Hatimot } = require('../dist/nodes/Hatimot/Hatimot.node.js');
const { HatimotTrigger } = require('../dist/nodes/HatimotTrigger/HatimotTrigger.node.js');
const { HatimotApi } = require('../dist/credentials/HatimotApi.credentials.js');

const BASE = (process.env.BASE || 'https://hatimot.vercel.app').replace(/\/$/, '');
const KEY = process.env.KEY;
const { HOOK_URL, HOOK_LOG } = process.env;
if (!KEY) throw new Error('חסר KEY');
const { PDFDocument, StandardFonts } = createRequire(process.env.HATIMOT_DIR + '/package.json')('pdf-lib');
const RUN = Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
	const r = await fetch(url, { method: opts.method ?? 'GET', headers, body, signal: AbortSignal.timeout(60000) });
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
let PDF;
function makeCtx(params, { items = [{ json: {} }], key = KEY, webhookUrl, continueOnFail = false } = {}) {
	const credentials = { baseUrl: BASE, apiKey: key };
	const staticData = {};
	return {
		staticData,
		getInputData: () => items,
		getNode: () => NODE,
		getWorkflow: () => ({ name: 'בדיקה חיה' }),
		continueOnFail: () => continueOnFail,
		getCredentials: async () => credentials,
		getWorkflowStaticData: () => staticData,
		getNodeWebhookUrl: () => webhookUrl || `${HOOK_URL}?kind=all`,
		getCurrentNodeParameter: (name) => params[name],
		getNodeParameter: (name, a, b) => {
			const fallback = typeof a === 'number' ? b : a;
			return name in params ? params[name] : fallback;
		},
		helpers: {
			httpRequestWithAuthentication: async function (credName, opts) {
				const auth = new HatimotApi().authenticate.properties.headers;
				const withAuth = { ...opts, headers: { ...opts.headers } };
				for (const [k, v] of Object.entries(auth)) withAuth.headers[k] = evalExpression(v, credentials);
				return httpRequest(withAuth);
			},
			assertBinaryData: () => ({ fileName: 'a.pdf', mimeType: 'application/pdf' }),
			getBinaryDataBuffer: async () => PDF,
			prepareBinaryData: async (buffer, fileName, mimeType) => ({ data: buffer.toString('base64'), fileName, mimeType }),
			returnJsonArray: (d) => (Array.isArray(d) ? d : [d]).map((json) => ({ json })),
		},
	};
}
const run = (params, opts) => new Hatimot().execute.call(makeCtx(params, opts));

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const state = {};

test('בדיקת החיבור (כמו הכפתור "בדיקה" ב-n8n)', async () => {
	const t = new HatimotApi().test.request;
	const base = evalExpression(t.baseURL, { baseUrl: `${BASE}/api/v1/` });
	const me = await httpRequest({ url: base + t.url, method: t.method, headers: { Authorization: `Bearer ${KEY}` } });
	assert.ok(me.email);
});

test('יצירה מקובץ: שני חותמים, שדות, מזהה חיצוני, מפתח נגד כפילות', async () => {
	const params = {
		resource: 'request', operation: 'create', title: `נוד חי ${RUN}`, fileSource: 'binary', binaryPropertyName: 'data',
		signers: { signer: [{ name: 'לקוח ראשון', phone: '0501234567', email: '', otp: false }, { name: 'לקוחה שנייה', phone: '', email: '', otp: false }] },
		order: 'sequential', fieldsMode: 'list',
		fields: { field: [
			{ type: 'signature', signer: 0, page: 0, x: 0.1, y: 0.8, w: 0.3, h: 0.08, required: 'auto', label: '', id: '', value: '' },
			{ type: 'signature', signer: 1, page: 1, x: 0.1, y: 0.8, w: 0.3, h: 0.08, required: 'auto', label: '', id: '', value: '' },
			{ type: 'text', signer: -1, page: 0, x: 0.1, y: 0.1, w: 0.4, h: 0.04, required: 'no', label: '', id: 'cust', value: 'מספר לקוח 1234' },
			{ type: 'checkbox', signer: 1, page: 1, x: 0.5, y: 0.5, w: 0.03, h: 0.021, required: 'yes', label: 'מסכים', id: '', value: '' },
		] },
		options: { message: 'שלום', expiresInDays: 10, sendWhatsApp: false, sendEmail: false, externalId: `node-${RUN}`, metadata: '{"crmId":55}', idempotencyKey: `node-${RUN}` },
	};
	const [[out]] = await run(params);
	assert.equal(out.json.title, `נוד חי ${RUN}`);
	assert.equal(out.json.order, 'sequential');
	assert.equal(out.json.signers.length, 2);
	assert.equal(out.json.externalId, `node-${RUN}`);
	assert.deepEqual(out.json.metadata, { crmId: 55 });
	assert.equal(out.json.fields.find((f) => f.id === 'cust').value, 'מספר לקוח 1234');
	state.req = out.json;
	// אותו מפתח נגד כפילות: אותה בקשה, בלי חדשה
	const [[again]] = await run(params);
	assert.equal(again.json.id, out.json.id);
});

test('חותם בלי שם: הנוד עוצר לפני השליחה, בהודעה בעברית', async () => {
	await assert.rejects(
		run({ resource: 'request', operation: 'create', title: 'x', fileSource: 'binary', binaryPropertyName: 'data', signers: { signer: [{ name: '', phone: '12' }] }, order: 'parallel', fieldsMode: 'none', options: {} }),
		/לכל חותם שם/,
	);
});

test('טלפון לא תקין: הודעת שגיאה בעברית מהאתר, עם השדה', async () => {
	await assert.rejects(
		run({ resource: 'request', operation: 'create', title: 'x', fileSource: 'binary', binaryPropertyName: 'data', signers: { signer: [{ name: 'א', phone: '12' }] }, order: 'parallel', fieldsMode: 'none', options: {} }),
		(e) => { assert.ok(e instanceof NodeApiError); assert.match(e.description || '', /validation_error/); assert.match(e.description || '', /phone/); return true; },
	);
});

test('קבלת פרטים, רשימה עם סינון, היסטוריה ותיעוד', async () => {
	const [[g]] = await run({ resource: 'request', operation: 'get', id: state.req.id });
	assert.equal(g.json.status, 'pending');
	const [list] = await run({ resource: 'request', operation: 'getAll', returnAll: false, limit: 10, filters: { externalId: `node-${RUN}` } });
	assert.equal(list.length, 1);
	const [all] = await run({ resource: 'request', operation: 'getAll', returnAll: true, filters: { status: ['pending'], q: `נוד חי ${RUN}` } });
	assert.ok(all.some((x) => x.json.id === state.req.id));
	const [events] = await run({ resource: 'request', operation: 'getEvents', id: state.req.id });
	assert.ok(events.some((e) => e.json.type === 'request.created'));
	const [[audit]] = await run({ resource: 'request', operation: 'getAudit', id: state.req.id });
	assert.ok(audit.json.hashes?.originalSha256);
});

test('הורדת המקור: קובץ PDF זהה למה שנשלח', async () => {
	const [[out]] = await run({ resource: 'request', operation: 'download', id: state.req.id, fileType: 'original', binaryPropertyName: 'data' });
	assert.ok(Buffer.from(out.binary.data.data, 'base64').equals(PDF));
	assert.match(out.binary.data.fileName, /נוד חי/);
});

test('הארכה, שליחה מחדש בוואטסאפ לא מחובר (מדולג, לא נשלח), ביטול', async () => {
	const [[ext]] = await run({ resource: 'request', operation: 'extend', id: state.req.id, days: 20 });
	assert.ok(Math.abs(new Date(ext.json.expiresAt) - Date.now() - 20 * 864e5) < 180000);
	const [[rs]] = await run({ resource: 'request', operation: 'resend', id: state.req.id, channel: 'whatsapp', signerId: '' });
	assert.equal(rs.json.status, 'pending');
	assert.ok(!JSON.stringify(rs.json).includes('"whatsapp":"sent"'), 'נשלח בוואטסאפ למרות שאין חיבור');
	const [[c]] = await run({ resource: 'request', operation: 'cancel', id: state.req.id, reason: 'בדיקה של הנוד' });
	assert.equal(c.json.status, 'cancelled');
	await assert.rejects(run({ resource: 'request', operation: 'cancel', id: state.req.id, reason: '' }), /./);
});

test('המשך עם שגיאה: בקשה שלא קיימת לא עוצרת את השאר', async () => {
	const [out] = await run({ resource: 'request', operation: 'get', id: '00000000-0000-4000-8000-000000000000' }, { continueOnFail: true, items: [{ json: {} }, { json: {} }] });
	assert.equal(out.length, 2);
	assert.ok(out[0].json.error);
});

test('מפתח שגוי: הודעה ברורה', async () => {
	await assert.rejects(run({ resource: 'webhook', operation: 'getAll' }, { key: 'hk_wrong' }), /שגוי|מבוטל|לא תקין/);
});

test('תבניות: יצירה, רשימה, תפקידים, שליחה מתבנית, עדכון, מחיקה', async () => {
	const [[tpl]] = await run({
		resource: 'template', operation: 'create', name: `תבנית נוד ${RUN}`, fileSource: 'binary', binaryPropertyName: 'data',
		roles: ['לקוח', 'ערב'], order: 'parallel', fieldsMode: 'json',
		fieldsJson: JSON.stringify([
			{ type: 'signature', page: 0, x: 0.1, y: 0.8, w: 0.3, h: 0.08, signer: 0 },
			{ type: 'signature', page: 1, x: 0.1, y: 0.8, w: 0.3, h: 0.08, signer: 1 },
			{ id: 'address', type: 'text', page: 0, x: 0.1, y: 0.2, w: 0.4, h: 0.04, signer: 0, label: 'כתובת' },
		]),
	});
	assert.ok(tpl.json.id);
	const node = new Hatimot();
	const ctx = makeCtx({
		resource: 'request', operation: 'createFromTemplate', templateId: tpl.json.id, title: '', order: 'template',
		roleSigners: { signer: [{ role: '1', name: 'ערב' }, { role: '0', name: 'לקוח' }] },
		prefill: { item: [{ key: 'address', value: 'ירושלים' }] }, options: {},
	});
	const templates = await node.methods.loadOptions.getTemplates.call(ctx);
	assert.ok(templates.some((t) => t.value === tpl.json.id));
	const roles = await node.methods.loadOptions.getTemplateRoles.call(ctx);
	assert.deepEqual(roles, [{ name: '1. לקוח', value: '0' }, { name: '2. ערב', value: '1' }]);
	const [[req]] = await node.execute.call(ctx);
	assert.deepEqual(req.json.signers.map((s) => s.name), ['לקוח', 'ערב']);
	assert.equal(req.json.fields.find((f) => f.id === 'address').value, 'ירושלים');
	await run({ resource: 'request', operation: 'cancel', id: req.json.id, reason: 'בדיקה' });
	const [[upd]] = await run({ resource: 'template', operation: 'update', id: tpl.json.id, updateFields: { name: `תבנית נוד ${RUN} 2` } });
	assert.equal(upd.json.name, `תבנית נוד ${RUN} 2`);
	const [del] = await run({ resource: 'template', operation: 'delete', id: tpl.json.id });
	assert.equal(del[0].json.deleted, true);
});

test('התראות: רשימה, משלוחים', async () => {
	const [list] = await run({ resource: 'webhook', operation: 'getAll' });
	assert.ok(Array.isArray(list));
	const [dl] = await run({ resource: 'webhook', operation: 'getDeliveries', limit: 5 });
	assert.ok(dl.length <= 5);
});

test('טריגר: נרשם באתר, מקבל התראה אמיתית עם חתימה נכונה, ונמחק', async () => {
	if (!HOOK_URL || !HOOK_LOG) { console.log('  (דילוג: אין מקלט ציבורי)'); return; }
	const trig = new HatimotTrigger();
	const hooks = trig.webhookMethods.default;
	const tag = `trig${RUN}`;
	const ctx = makeCtx({ events: ['request.created'], options: {} }, { webhookUrl: `${HOOK_URL}?kind=${tag}` });
	assert.equal(await hooks.checkExists.call(ctx), false);
	assert.equal(await hooks.create.call(ctx), true);
	assert.ok(ctx.staticData.webhookSecret?.startsWith('whsec_'));
	assert.equal(await hooks.checkExists.call(ctx), true);
	// בקשה חדשה: האתר שולח request.created למקלט
	const [[req]] = await run({ resource: 'request', operation: 'create', title: `טריגר ${RUN}`, fileSource: 'binary', binaryPropertyName: 'data', signers: { signer: [{ name: 'טריגר' }] }, order: 'parallel', fieldsMode: 'none', options: { sendEmail: false, sendWhatsApp: false } });
	let row;
	for (let i = 0; i < 15 && !row; i++) {
		await sleep(2000);
		const rows = await fetch(HOOK_LOG).then((r) => r.json());
		row = rows.find((x) => x.kind === tag && x.event === 'request.created');
	}
	assert.ok(row, 'ההתראה לא הגיעה למקלט');
	// מעבירים את ההתראה האמיתית לטריגר, כמו ש-n8n היה עושה
	const body = JSON.parse(row.body);
	const response = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { this.sent = d; return this; }, send(d) { this.sent = d; return this; } };
	Object.assign(ctx, {
		getRequestObject: () => ({ rawBody: Buffer.from(row.body) }),
		getResponseObject: () => response,
		getHeaderData: () => ({ 'x-hatimot-timestamp': row.ts, 'x-hatimot-signature': row.sig, 'x-hatimot-event': row.event }),
		getBodyData: () => body,
	});
	const r = await trig.webhook.call(ctx);
	assert.equal(r.workflowData?.[0]?.[0]?.json?.data?.request?.id, req.json.id, 'הטריגר לא קיבל את ההתראה');
	// חתימה מזויפת: נדחית
	const bad = { ...ctx, staticData: { ...ctx.staticData, webhookSecret: 'whsec_other' }, getWorkflowStaticData: () => ({ webhookSecret: 'whsec_other' }) };
	const r2 = await trig.webhook.call(bad);
	assert.equal(r2.workflowData, undefined);
	assert.equal(await hooks.delete.call(ctx), true);
	assert.equal(await hooks.checkExists.call(ctx), false);
	await run({ resource: 'request', operation: 'cancel', id: req.json.id, reason: 'בדיקה' });
});

(async () => {
	const d = await PDFDocument.create();
	const f = await d.embedFont(StandardFonts.Helvetica);
	for (let i = 1; i <= 2; i++) d.addPage([595, 842]).drawText(`Node live test - page ${i}`, { x: 60, y: 780, size: 18, font: f });
	PDF = Buffer.from(await d.save());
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
	console.log(failed ? `\n${failed} נכשלו מתוך ${tests.length}` : `\nכל ${tests.length} הבדיקות עברו`);
	process.exit(failed ? 1 : 0);
})();
