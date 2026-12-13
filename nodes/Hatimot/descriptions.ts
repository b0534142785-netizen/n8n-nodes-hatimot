import type { INodeProperties, INodePropertyOptions } from 'n8n-workflow';

type Show = Record<string, string[]>;

export const REQUEST_STATUSES: INodePropertyOptions[] = [
	{ name: 'מחכה לחתימות', value: 'pending' },
	{ name: 'נחתם', value: 'completed' },
	{ name: 'חותם סירב', value: 'declined' },
	{ name: 'בוטל', value: 'cancelled' },
	{ name: 'פג תוקף', value: 'expired' },
];

const FIELD_TYPES: INodePropertyOptions[] = [
	{ name: 'חתימה', value: 'signature' },
	{ name: 'ראשי תיבות', value: 'initials', description: 'ראשי תיבות בכתב יד' },
	{ name: 'שם', value: 'name', description: 'מתמלא לבד מהשם שהחותם כתב' },
	{ name: 'תאריך', value: 'date', description: 'מתמלא לבד בתאריך החתימה' },
	{ name: 'טקסט', value: 'text' },
	{ name: 'תיבת סימון', value: 'checkbox' },
];

const TEMPLATE_ORDER: INodePropertyOptions = { name: 'כמו בתבנית', value: 'template' };

export const orderField = (show: Show, withTemplateDefault = false): INodeProperties => {
	const field: INodeProperties = {
		displayName: 'סדר החתימה',
		name: 'order',
		type: 'options',
		options: [
			...(withTemplateDefault ? [TEMPLATE_ORDER] : []),
			{ name: 'כולם יחד', value: 'parallel', description: 'כל החותמים מקבלים את הקישור מיד' },
			{
				name: 'לפי הסדר',
				value: 'sequential',
				description: 'כל חותם מקבל את הקישור כשמגיע תורו, לפי הסדר ברשימה',
			},
		],
		default: 'parallel',
		displayOptions: { show },
	};
	if (withTemplateDefault) field.default = 'template';
	return field;
};

export const fileSourceFields = (show: Show): INodeProperties[] => [
	{
		displayName: 'מאיפה הקובץ',
		name: 'fileSource',
		type: 'options',
		options: [
			{ name: 'קובץ מהנוד הקודם', value: 'binary' },
			{ name: 'קישור לקובץ PDF', value: 'url' },
		],
		default: 'binary',
		displayOptions: { show },
	},
	{
		displayName: 'שם הקובץ שנכנס לנוד',
		name: 'binaryPropertyName',
		type: 'string',
		default: 'data',
		required: true,
		displayOptions: { show: { ...show, fileSource: ['binary'] } },
		description: 'השם של הקובץ (binary) שמגיע מהנוד הקודם. בדרך כלל data. עד 3 מגה, PDF בלבד.',
	},
	{
		displayName: 'קישור לקובץ',
		name: 'pdfUrl',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'https://example.com/file.pdf',
		displayOptions: { show: { ...show, fileSource: ['url'] } },
		description: 'קישור שמתחיל ב-https לקובץ PDF של עד 3 מגה',
	},
];

export const fieldsInputFields = (show: Show, signerLabel: string): INodeProperties[] => [
	{
		displayName: 'שדות במסמך',
		name: 'fieldsMode',
		type: 'options',
		options: [
			{
				name: 'בלי (מקום חתימה בתחתית הדף האחרון)',
				value: 'none',
				description: 'לכל חותם נוסף מקום חתימה בתחתית הדף האחרון',
			},
			{ name: 'רשימה', value: 'list' },
			{ name: 'JSON', value: 'json', description: 'רשימת שדות בפורמט של ה-API' },
		],
		default: 'none',
		displayOptions: { show },
	},
	{
		displayName: 'שדות',
		name: 'fields',
		type: 'fixedCollection',
		typeOptions: { multipleValues: true },
		placeholder: 'הוספת שדה',
		default: {},
		displayOptions: { show: { ...show, fieldsMode: ['list'] } },
		description:
			'עד 60 שדות. המיקום והגודל הם חלק מגודל הדף, מ-0 עד 1, מהפינה השמאלית העליונה. הדף הראשון הוא 0.',
		options: [
			{
				displayName: 'שדה',
				name: 'field',
				values: [
					{
						displayName: 'סוג',
						name: 'type',
						type: 'options',
						options: FIELD_TYPES,
						default: 'signature',
					},
					{
						displayName: signerLabel,
						name: 'signer',
						type: 'number',
						default: 0,
						typeOptions: { minValue: -1 },
						description:
							'המספר ברשימה, מתחיל ב-0. ‎-1 = טקסט קבוע שלא שייך לאף חותם (רק לשדה טקסט עם ערך).',
					},
					{
						displayName: 'דף',
						name: 'page',
						type: 'number',
						default: 0,
						typeOptions: { minValue: 0 },
						description: 'הדף הראשון הוא 0',
					},
					{
						displayName: 'מיקום מהשמאל (x)',
						name: 'x',
						type: 'number',
						default: 0.1,
						typeOptions: { minValue: 0, maxValue: 1, numberPrecision: 3 },
					},
					{
						displayName: 'מיקום מלמעלה (y)',
						name: 'y',
						type: 'number',
						default: 0.8,
						typeOptions: { minValue: 0, maxValue: 1, numberPrecision: 3 },
					},
					{
						displayName: 'רוחב (w)',
						name: 'w',
						type: 'number',
						default: 0.3,
						typeOptions: { minValue: 0, maxValue: 1, numberPrecision: 3 },
					},
					{
						displayName: 'גובה (h)',
						name: 'h',
						type: 'number',
						default: 0.08,
						typeOptions: { minValue: 0, maxValue: 1, numberPrecision: 3 },
					},
					{
						displayName: 'חובה',
						name: 'required',
						type: 'options',
						options: [
							{
								name: 'לפי הסוג',
								value: 'auto',
								description: 'חובה, חוץ מטקסט ותיבת סימון',
							},
							{ name: 'כן', value: 'yes' },
							{ name: 'לא', value: 'no' },
						],
						default: 'auto',
					},
					{
						displayName: 'תווית',
						name: 'label',
						type: 'string',
						default: '',
						description: 'מה החותם רואה ליד השדה (לא חובה)',
					},
					{
						displayName: 'מזהה השדה',
						name: 'id',
						type: 'string',
						default: '',
						description: 'שם קבוע לשדה, למשל address (לא חובה). משמש למילוי מראש מתבנית.',
					},
					{
						displayName: 'ערך קבוע',
						name: 'value',
						type: 'string',
						default: '',
						description:
							'לשדה טקסט: טקסט שהחותם רואה ולא יכול לשנות. לתיבת סימון: true כדי שתהיה מסומנת.',
					},
				],
			},
		],
	},
	{
		displayName: 'שדות (JSON)',
		name: 'fieldsJson',
		type: 'json',
		default:
			'[\n  { "type": "signature", "page": 0, "x": 0.1, "y": 0.8, "w": 0.3, "h": 0.08, "signer": 0 }\n]',
		displayOptions: { show: { ...show, fieldsMode: ['json'] } },
		description: 'רשימה של שדות, בדיוק כמו בתיעוד של ה-API',
	},
];

export const signerValues: INodeProperties[] = [
	{
		displayName: 'שם',
		name: 'name',
		type: 'string',
		default: '',
		required: true,
	},
	{
		displayName: 'טלפון',
		name: 'phone',
		type: 'string',
		default: '',
		placeholder: '0501234567',
		description: 'לשליחה בוואטסאפ',
	},
	{
		displayName: 'מייל',
		name: 'email',
		type: 'string',
		default: '',
		placeholder: 'name@example.com',
	},
	{
		displayName: 'קוד חד-פעמי',
		name: 'otp',
		type: 'boolean',
		default: false,
		description:
			'החותם יקבל קוד של 6 ספרות לפני שיראה את המסמך: במייל אם אפשר, ואחרת בוואטסאפ. צריך מייל או טלפון. בדרך כלל אין צורך: הקישור האישי כבר ננעל למכשיר הראשון שפותח אותו.',
	},
	{
		displayName: 'שאלת אימות',
		name: 'verifyQuestion',
		type: 'string',
		default: '',
		placeholder: '4 הספרות האחרונות של תעודת הזהות',
		description: 'לא חובה, למסמכים רגישים. החותם צריך לענות עליה לפני שיראה את המסמך.',
	},
	{
		displayName: 'התשובה לשאלת האימות',
		name: 'verifyAnswer',
		type: 'string',
		typeOptions: { password: true },
		default: '',
		description: 'התשובה הנכונה. לא משנה רווחים, מקפים ואותיות גדולות או קטנות. נשמרת באתר רק כטביעה, ולא כטקסט.',
	},
];

export const sendOptions = (show: Show): INodeProperties => ({
	displayName: 'אפשרויות',
	name: 'options',
	type: 'collection',
	placeholder: 'הוספת אפשרות',
	default: {},
	displayOptions: { show },
	options: [
		{
			displayName: 'הודעה לחותמים',
			name: 'message',
			type: 'string',
			typeOptions: { rows: 3 },
			default: '',
			description: 'חובה. זה מה שהחותם רואה במייל ובוואטסאפ, יחד עם שם השולח והקישור לחתימה. שם הקובץ לא נשלח לחותם.',
		},
		{
			displayName: 'תוקף בימים',
			name: 'expiresInDays',
			type: 'number',
			default: 30,
			typeOptions: { minValue: 1, maxValue: 365 },
			description: 'אחרי כמה ימים הבקשה פגה (1 עד 365)',
		},
		{
			displayName: 'תזכורת כל כמה ימים',
			name: 'reminderEveryDays',
			type: 'number',
			default: 2,
			typeOptions: { minValue: 1, maxValue: 30 },
			description: 'תזכורת בוואטסאפ למי שעוד לא חתם, עד 3 תזכורות. צריך חיבור לוואטסאפ.',
		},
		{
			displayName: 'לשלוח בוואטסאפ',
			name: 'sendWhatsApp',
			type: 'boolean',
			default: true,
			description:
				'שליחת הקישור בוואטסאפ לכל חותם שיש לו טלפון, ובסוף קישור להורדת העותק החתום. בלי זה, הקישור חוזר בתוצאה (signUrl) ושולחים אותו לבד.',
		},
		{
			displayName: 'שליחה במייל',
			name: 'sendEmail',
			type: 'boolean',
			default: true,
			description:
				'שליחת הקישור במייל לכל חותם שיש לו מייל, מחשבון הגוגל שחובר באתר. בסוף נשלח עותק חתום לכל חותם עם מייל, ולבעל החשבון.',
		},
		{
			displayName: 'כתובת להתראות על הבקשה',
			name: 'webhookUrl',
			type: 'string',
			default: '',
			placeholder: 'https://n8n.example.com/webhook/...',
			description: 'כל האירועים של הבקשה הזאת יישלחו לכתובת, חתומים בסוד הכללי של החשבון',
		},
		{
			displayName: 'מזהה חיצוני',
			name: 'externalId',
			type: 'string',
			default: '',
			description: 'מזהה שלכם (למשל מספר הזמנה), עד 100 תווים. חוזר בכל תשובה ובכל התראה.',
		},
		{
			displayName: 'מידע נוסף (JSON)',
			name: 'metadata',
			type: 'json',
			default: '{}',
			description: 'אובייקט עד 4KB שחוזר בכל תשובה ובכל התראה',
		},
		{
			displayName: 'מפתח נגד כפילות',
			name: 'idempotencyKey',
			type: 'string',
			default: '',
			description:
				'עד 100 תווים. אותו מפתח בתוך 24 שעות מחזיר את אותה תשובה בלי ליצור שוב (שימושי כשמריצים שוב תהליך).',
		},
	],
});

export const returnAllFields = (show: Show): INodeProperties[] => [
	{
		displayName: 'להחזיר הכול',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		displayOptions: { show },
		description: 'אם להחזיר את כל התוצאות, או רק עד המספר שבשדה "כמה"',
	},
	{
		displayName: 'כמה',
		name: 'limit',
		type: 'number',
		default: 50,
		typeOptions: { minValue: 1 },
		displayOptions: { show: { ...show, returnAll: [false] } },
		description: 'המספר המקסימלי של תוצאות',
	},
];
