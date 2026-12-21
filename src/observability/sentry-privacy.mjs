const FILTERED = '[Filtered]';

const SENSITIVE_KEYS = new Set([
  'n', 'g', 'ph', 'em', 'idt', 'idn', 'occ', 'veh', 'imgkey', 'img',
  'guest', 'guests', 'phone', 'mobile', 'email', 'e-mail', 'addr', 'address',
  'note', 'notes', 'upi', 'vpa', 'pa', 'pn', 'utr', 'ref', 'password', 'passwd',
  'secret', 'token', 'authorization', 'cookie', 'set-cookie', 'aadhaar', 'aadhar',
  'pan', 'passport', 'govt', 'government', 'governmentid', 'idphoto', 'idnumber',
  'idno', 'document', 'documentnumber', 'ssn', 'dob', 'birthdate', 'dateofbirth',
  'photo', 'image', 'thumbnail', 'base64', 'dsn', 'keystore', 'recovery',
  'recoverykey', 'backupkey', 'apikey', 'privatekey', 'otp', 'pin', 'cvv',
  'card', 'cardnumber', 'account', 'accountnumber', 'firstname', 'lastname',
  'fullname', 'displayname', 'username', 'name', 'ip', 'ip_address', 'ipaddress'
]);

const SENSITIVE_KEY_FRAGMENT = /password|secret|token|aadhaar|aadhar|passport|keystore|authorization|cookie|cvv|otp|government/i;
const FREE_TEXT_KEYS = new Set([
  'message', 'value', 'description', 'reason', 'detail', 'details',
  'title', 'text', 'body', 'comment', 'label', 'error', 'errormessage',
  'statusmessage', 'filename', 'filepath'
]);
const DROPPED_BREADCRUMB_CATEGORIES = new Set([
  'ui.click', 'ui.input', 'xhr', 'fetch', 'console', 'http', 'sentry.transaction'
]);

const VALUE_PATTERNS = [
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
  /(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/g,
  /\b\d{4}[\s-]\d{4}[\s-]\d{4}\b/g,
  /\b\d{12}\b/g,
  /\b[A-Z]{5}\d{4}[A-Z]\b/g,
  /\b[a-z0-9._-]{2,}@(?:ok[a-z]{2,}|ybl|paytm|apl|axl|ibl|upi|axisbank|sbi|icici|hdfcbank|yesbank)\b/gi,
  /bearer\s+[a-z0-9._~+/-]{8,}/gi,
  /data:(?:image|application)\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]{16,}/gi,
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  /\bUTR\d{6,}\b/gi,
  /(?:^|[^A-Z0-9+/])([A-Za-z0-9+/]{100,}={0,2})(?=$|[^A-Za-z0-9+/])/g
];

const SENSITIVE_KEY_SHAPES = [
  /^(?:guest|customer|client)(?:name|phone(?:number)?|mobile(?:number)?|email(?:address)?|address|contact|id(?:type|number|no|photo|document)?|upi(?:id|vpa)?|vpa|photo|image|note|details|record)$/,
  /^(?:phone|mobile)(?:number|no|value)?$/,
  /^email(?:address|id)?$/,
  /^upi(?:id|vpa|address)?$/,
  /^(?:first|last|full|display)name$/,
  /^(?:government|govt)?id(?:type|number|no|photo|image|document)?$/,
  /^(?:aadhaar|aadhar|pan|passport)(?:number|no|id|photo|image|document)?$/,
  /^vpa$/
];

function isSensitiveKey(key) {
  const normalized = String(key || '').replace(/[_-]/g, '').toLowerCase();
  return SENSITIVE_KEYS.has(normalized) ||
    SENSITIVE_KEY_FRAGMENT.test(String(key || '')) ||
    SENSITIVE_KEY_SHAPES.some(pattern => pattern.test(normalized));
}

function patternMatches(value) {
  return VALUE_PATTERNS.some(pattern => new RegExp(pattern.source, pattern.flags).test(value));
}

function collectSensitiveLiterals(value, key, bag) {
  if (value == null) return;
  if (typeof value === 'string') {
    if (isSensitiveKey(key) && value.trim().length >= 4) bag.add(value.trim());
    for (const pattern of VALUE_PATTERNS) {
      const matches = value.matchAll(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g'));
      for (const match of matches) {
        const found = match[1] || match[0];
        if (found && found.length >= 4) bag.add(found);
      }
    }
    return;
  }
  if (typeof value === 'number' && isSensitiveKey(key)) {
    bag.add(String(value));
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectSensitiveLiterals(item, key, bag);
    return;
  }
  if (typeof value === 'object') {
    for (const [childKey, childValue] of Object.entries(value)) collectSensitiveLiterals(childValue, childKey, bag);
  }
}

function replaceLiterals(value, literals) {
  let output = value;
  for (const literal of literals) output = output.split(literal).join(FILTERED);
  for (const pattern of VALUE_PATTERNS) {
    output = output.replace(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g'), FILTERED);
  }
  return output.replace(/\/(?:Users|home)\/[^/\s'"]+/g, '/USER');
}

function scrubNode(value, key, literals) {
  const normalizedKey = String(key || '').replace(/[_-]/g, '').toLowerCase();
  if (key === 'user' || isSensitiveKey(key) || FREE_TEXT_KEYS.has(normalizedKey)) return FILTERED;
  if (typeof value === 'string') return replaceLiterals(value, literals);
  if (typeof value === 'number') {
    const text = String(value);
    return patternMatches(text) ? null : value;
  }
  if (value == null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(item => scrubNode(item, '', literals));
  const output = {};
  for (const [childKey, childValue] of Object.entries(value)) {
    if (childKey === 'user' || (key === 'request' && ['cookies', 'headers', 'data', 'env', 'query_string'].includes(childKey))) continue;
    if (childKey === 'url' || childKey === 'abs_path') {
      output[childKey] = stripUrl(replaceLiterals(String(childValue || ''), literals));
      continue;
    }
    output[childKey] = scrubNode(childValue, childKey, literals);
  }
  return output;
}

function stripUrl(value) {
  const stripped = String(value || '').replace(/\/(?:Users|home)\/[^/\s'"]+/g, '/USER');
  try {
    const url = new URL(stripped, 'https://localhost');
    url.search = '';
    url.hash = '';
    url.username = '';
    url.password = '';
    if (!/^[a-z][a-z0-9+.-]*:/i.test(stripped)) return url.pathname || '/';
    return url.toString();
  } catch {
    return stripped.split(/[?#]/)[0];
  }
}

function residualSensitive(value) {
  const serialized = JSON.stringify(value);
  return VALUE_PATTERNS.some(pattern => new RegExp(pattern.source, pattern.flags).test(serialized));
}

export function scrubBreadcrumb(breadcrumb) {
  if (!breadcrumb || typeof breadcrumb !== 'object') return null;
  if (DROPPED_BREADCRUMB_CATEGORIES.has(String(breadcrumb.category || '').toLowerCase())) return null;
  const scrubbed = scrubSentryEvent({ breadcrumbs: [breadcrumb] });
  return scrubbed?.breadcrumbs?.[0] || null;
}

export function scrubSentryEvent(event) {
  if (!event || typeof event !== 'object') return null;
  if (event.type === 'transaction' || event.type === 'log') return null;
  try {
    const literals = new Set();
    collectSensitiveLiterals(event, '', literals);
    const ordered = [...literals].sort((left, right) => right.length - left.length);
    const scrubbed = scrubNode(event, '', ordered);
    if (scrubbed.breadcrumbs) {
      scrubbed.breadcrumbs = scrubbed.breadcrumbs.filter(breadcrumb =>
        breadcrumb && !DROPPED_BREADCRUMB_CATEGORIES.has(String(breadcrumb.category || '').toLowerCase()));
    }
    delete scrubbed.user;
    if (scrubbed.request) {
      delete scrubbed.request.cookies;
      delete scrubbed.request.headers;
      delete scrubbed.request.data;
      delete scrubbed.request.env;
      delete scrubbed.request.query_string;
    }
    return residualSensitive(scrubbed) ? null : scrubbed;
  } catch {
    return null;
  }
}
