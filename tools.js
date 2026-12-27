import { keywordSearch } from './keyword_search.js';

const MAX_EXPR_LENGTH = 300;
const DEFAULT_FETCH_TIMEOUT_MS = 5000;

/**
 * Validates that an external URL is HTTPS and does not target localhost,
 * private networks, or link-local/metadata IP ranges (SSRF protection).
 */
export function isSafeExternalUrl(rawUrl) {
  try {
    const url = new URL(String(rawUrl || '').trim());
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host) return false;
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === '::1' ||
      host.startsWith('fe80:') ||
      host.startsWith('fc') ||
      host.startsWith('fd')
    ) {
      return false;
    }

    const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
    if (ipv4) {
      const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
      if (
        a === 0 ||
        a === 10 ||
        a === 127 ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168)
      ) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Safe recursive-descent math expression evaluator. Never uses eval() or Function().
 */
export function evaluateMathExpression(rawExpr) {
  const expr = String(rawExpr || '').trim();
  if (!expr) throw new Error('Empty math expression');
  if (expr.length > MAX_EXPR_LENGTH) throw new Error('Expression too long');

  const tokens = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      while (i < expr.length && /[0-9.eE+-]/.test(expr[i])) {
        if ((expr[i] === '+' || expr[i] === '-') && !/[eE]/.test(numStr.slice(-1))) break;
        numStr += expr[i++];
      }
      const num = Number(numStr);
      if (!Number.isFinite(num)) throw new Error(`Invalid number: ${numStr}`);
      tokens.push({ type: 'num', value: num });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let ident = '';
      while (i < expr.length && /[a-zA-Z0-9_]/.test(expr[i])) ident += expr[i++];
      tokens.push({ type: 'ident', value: ident.toLowerCase() });
      continue;
    }
    if ('+-*/%^(),!'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    throw new Error(`Unsupported character in expression: "${ch}"`);
  }

  const CONSTANTS = { pi: Math.PI, e: Math.E };
  const FUNCTIONS = {
    sqrt: (x) => Math.sqrt(x),
    abs: (x) => Math.abs(x),
    log: (x) => Math.log10(x),
    log10: (x) => Math.log10(x),
    ln: (x) => Math.log(x),
    exp: (x) => Math.exp(x),
    sin: (x) => Math.sin(x),
    cos: (x) => Math.cos(x),
    tan: (x) => Math.tan(x),
    floor: (x) => Math.floor(x),
    ceil: (x) => Math.ceil(x),
    round: (x) => Math.round(x),
    min: (...args) => Math.min(...args),
    max: (...args) => Math.max(...args),
    pow: (a, b) => Math.pow(a, b),
  };

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function factorial(n) {
    if (!Number.isInteger(n) || n < 0 || n > 170) {
      throw new Error('Factorial requires an integer between 0 and 170');
    }
    let res = 1;
    for (let k = 2; k <= n; k++) res *= k;
    return res;
  }

  function parseExpression() {
    let left = parseTerm();
    while (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm() {
    let left = parsePower();
    while (peek()?.type === 'op' && (peek().value === '*' || peek().value === '/' || peek().value === '%')) {
      const op = consume().value;
      const right = parsePower();
      if ((op === '/' || op === '%') && right === 0) throw new Error('Division by zero');
      if (op === '*') left *= right;
      else if (op === '/') left /= right;
      else left %= right;
    }
    return left;
  }

  function parsePower() {
    let base = parseUnary();
    if (peek()?.type === 'op' && peek().value === '^') {
      consume();
      const exp = parsePower();
      base = Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary() {
    if (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const val = parseUnary();
      return op === '-' ? -val : val;
    }
    return parsePostfix();
  }

  function parsePostfix() {
    let val = parsePrimary();
    while (peek()?.type === 'op' && peek().value === '!') {
      consume();
      val = factorial(val);
    }
    return val;
  }

  function parsePrimary() {
    const tok = peek();
    if (!tok) throw new Error('Unexpected end of expression');
    if (tok.type === 'num') {
      consume();
      return tok.value;
    }
    if (tok.type === 'ident') {
      consume();
      if (peek()?.type === 'op' && peek().value === '(') {
        const fn = FUNCTIONS[tok.value];
        if (!fn) throw new Error(`Unknown function: ${tok.value}`);
        consume(); // '('
        const args = [];
        if (!(peek()?.type === 'op' && peek().value === ')')) {
          args.push(parseExpression());
          while (peek()?.type === 'op' && peek().value === ',') {
            consume();
            args.push(parseExpression());
          }
        }
        if (peek()?.type !== 'op' || peek().value !== ')') {
          throw new Error(`Missing closing parenthesis for ${tok.value}`);
        }
        consume(); // ')'
        const out = fn(...args);
        if (!Number.isFinite(out)) throw new Error('Math result is not finite');
        return out;
      }
      if (Object.prototype.hasOwnProperty.call(CONSTANTS, tok.value)) {
        return CONSTANTS[tok.value];
      }
      throw new Error(`Unknown identifier: ${tok.value}`);
    }
    if (tok.type === 'op' && tok.value === '(') {
      consume();
      const val = parseExpression();
      if (peek()?.type !== 'op' || peek().value !== ')') {
        throw new Error('Mismatched parentheses');
      }
      consume();
      return val;
    }
    throw new Error(`Unexpected token: ${tok.value}`);
  }

  const result = parseExpression();
  if (pos < tokens.length) throw new Error(`Unexpected trailing token: ${tokens[pos].value}`);
  if (!Number.isFinite(result)) throw new Error('Result is not a finite number');
  return Number(result.toPrecision(12));
}

function stripHtml(text) {
  return String(text || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getDocPrefix(source) {
  return String(source || '').replace(/__page_\d+\.json$/i, '');
}

const CORE_TOOL_SCHEMAS = [
  {
    type: 'function',
    function: {
      name: 'search_notes',
      description: 'Search BMSIT course notes chunks by query, optionally filtering by subject or filename keyword.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query keywords or concept' },
          subject_filter: { type: 'string', description: 'Optional subject or filename substring (e.g. "os", "dbms", "cloud")' },
          top_k: { type: 'integer', description: 'Number of chunks to return (1-10, default 5)' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_adjacent_chunks',
      description: 'Read neighboring chunks before/after a given chunk_id within the same document when a formula or explanation is cut off.',
      parameters: {
        type: 'object',
        properties: {
          chunk_id: { type: 'string', description: 'The chunk id returned by search_notes' },
          window: { type: 'integer', description: 'Number of chunks before and after to read (1-3, default 1)' },
        },
        required: ['chunk_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_subject_files',
      description: 'List available PDFs and notes files in the BMSIT library matching a subject or topic keyword.',
      parameters: {
        type: 'object',
        properties: {
          query_or_subject: { type: 'string', description: 'Subject, semester, or topic keyword (e.g. "math", "operating system")' },
        },
        required: ['query_or_subject'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_question_bank',
      description: 'Retrieve question-bank, PYQ, or important-questions chunks and files for a subject/module.',
      parameters: {
        type: 'object',
        properties: {
          subject: { type: 'string', description: 'Subject name or keyword' },
          module: { type: 'string', description: 'Optional module number or name (e.g. "module 2")' },
        },
        required: ['subject'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calculator',
      description: 'Safely evaluate mathematical expressions (arithmetic, powers, sqrt, log, trig, factorial).',
      parameters: {
        type: 'object',
        properties: {
          expression: { type: 'string', description: 'Math expression to evaluate, e.g. "(12 + 8) / 4 * 2^3"' },
        },
        required: ['expression'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'resolve_source_links',
      description: 'Verify source_page identifiers against the official file index and return Drive links.',
      parameters: {
        type: 'object',
        properties: {
          source_pages: {
            type: 'array',
            items: { type: 'string' },
            description: 'List of source_page strings from retrieved chunks',
          },
        },
        required: ['source_pages'],
      },
    },
  },
];

const WEB_TOOL_SCHEMAS = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'Search the internet for up-to-date or broader technical explanations when local notes are insufficient.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Web search query' },
          max_results: { type: 'integer', description: 'Maximum results to return (1-6, default 4)' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fetch_relevant_images',
      description: 'Find relevant educational diagrams or technical figures from Wikimedia Commons.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Diagram or concept query, e.g. "TCP three way handshake diagram"' },
          max_images: { type: 'integer', description: 'Maximum images to return (1-4, default 3)' },
        },
        required: ['query'],
      },
    },
  },
];

export function getToolSchemas({ allowWeb = false } = {}) {
  return allowWeb ? [...CORE_TOOL_SCHEMAS, ...WEB_TOOL_SCHEMAS] : [...CORE_TOOL_SCHEMAS];
}

export function createToolExecutor({
  chunks = [],
  fileIndex = {},
  resolveSource = () => null,
  retrieveFn = null,
  fetchFn = globalThis.fetch,
  allowWeb = false,
} = {}) {
  const chunkIndexById = new Map();
  chunks.forEach((chunk, idx) => {
    if (chunk.id) chunkIndexById.set(chunk.id, idx);
    if (chunk.chunk_id) chunkIndexById.set(chunk.chunk_id, idx);
  });

  async function searchNotes({ query, subject_filter, top_k = 5 }) {
    const k = Math.max(1, Math.min(10, Number(top_k) || 5));
    if (retrieveFn && !subject_filter) {
      const res = await retrieveFn(query, Math.max(k * 2, 10), k);
      return {
        retrieval_mode: res.retrieval_mode || 'keyword',
        results: (res.documents || []).map((doc, idx) => ({
          chunk_id: res.metadatas?.[idx]?.id || '',
          source_page: res.metadatas?.[idx]?.source_page || '',
          score: res.scores?.[idx] ?? null,
          content: String(doc || '').slice(0, 900),
        })),
      };
    }

    let res = keywordSearch(query, chunks, k, { subjectFilter: subject_filter });
    let fallbackUsed = false;
    if (res.documents.length === 0 && subject_filter) {
      res = keywordSearch(query, chunks, k);
      fallbackUsed = true;
    }
    return {
      retrieval_mode: 'keyword',
      ...(fallbackUsed ? { note: `subject_filter "${subject_filter}" had no matches; searched all notes instead.` } : {}),
      results: res.documents.map((doc, idx) => ({
        chunk_id: res.metadatas[idx]?.id || '',
        source_page: res.metadatas[idx]?.source_page || '',
        score: res.scores?.[idx] ?? null,
        content: String(doc || '').slice(0, 900),
      })),
    };
  }

  function readAdjacentChunks({ chunk_id, window = 1 }) {
    const idx = chunkIndexById.get(String(chunk_id || '').trim());
    if (idx === undefined) {
      return { error: `Chunk not found: ${chunk_id}` };
    }
    const w = Math.max(1, Math.min(3, Number(window) || 1));
    const basePrefix = getDocPrefix(chunks[idx].source);
    const results = [];
    for (let j = Math.max(0, idx - w); j <= Math.min(chunks.length - 1, idx + w); j++) {
      if (getDocPrefix(chunks[j].source) !== basePrefix) continue;
      results.push({
        chunk_id: chunks[j].id || chunks[j].chunk_id || '',
        source_page: chunks[j].source || '',
        is_target: j === idx,
        content: String(chunks[j].content || '').slice(0, 900),
      });
    }
    return { results };
  }

  function listSubjectFiles({ query_or_subject }) {
    const terms = String(query_or_subject || '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2);
    const matches = [];
    for (const [filePath, link] of Object.entries(fileIndex)) {
      if (!isSafeExternalUrl(link)) continue;
      const lower = filePath.toLowerCase();
      if (!terms.length || terms.every((t) => lower.includes(t)) || terms.filter((t) => lower.includes(t)).length >= Math.min(2, terms.length)) {
        matches.push({ file: filePath, drive_link: link });
      }
      if (matches.length >= 15) break;
    }
    return { total: matches.length, files: matches };
  }

  function getQuestionBank({ subject, module }) {
    const qbChunks = chunks.filter((c) => /question[_ -]?bank|\bqb\b|\bpyq\b|model[_ -]?question/i.test(`${c.source || ''} ${c.id || ''}`));
    const query = [subject, module].filter(Boolean).join(' ');
    const res = keywordSearch(query, qbChunks, 5, { subjectFilter: subject });
    const qbFiles = Object.entries(fileIndex)
      .filter(([name, link]) => isSafeExternalUrl(link) && /question|qb|pyq/i.test(name) && (!subject || name.toLowerCase().includes(subject.toLowerCase())))
      .slice(0, 8)
      .map(([file, drive_link]) => ({ file, drive_link }));
    return {
      files: qbFiles,
      chunks: res.documents.map((doc, idx) => ({
        chunk_id: res.metadatas[idx]?.id || '',
        source_page: res.metadatas[idx]?.source_page || '',
        content: doc,
      })),
    };
  }

  function resolveSourceLinks({ source_pages }) {
    const pages = Array.isArray(source_pages) ? source_pages : [];
    const resolved = [];
    const rejected = [];
    for (const page of pages) {
      const info = resolveSource(page);
      if (info && isSafeExternalUrl(info.drive_link)) {
        resolved.push({ source_page: page, ...info });
      } else {
        rejected.push(page);
      }
    }
    return { resolved, rejected };
  }

  async function webSearch({ query, max_results = 4 }) {
    if (!allowWeb) return { error: 'Web search is disabled in Notes-Only mode.' };
    const q = String(query || '').trim();
    if (!q) return { error: 'Empty search query' };
    const limit = Math.max(1, Math.min(6, Number(max_results) || 4));

    // Optional Tavily API if configured
    if (process.env.TAVILY_API_KEY) {
      try {
        const resp = await fetchFn('https://api.tavily.com/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            api_key: process.env.TAVILY_API_KEY,
            query: q,
            max_results: limit,
            search_depth: 'basic',
          }),
          signal: AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT_MS),
        });
        if (resp.ok) {
          const data = await resp.json();
          const results = (data.results || [])
            .filter((r) => isSafeExternalUrl(r.url))
            .slice(0, limit)
            .map((r) => ({
              title: stripHtml(r.title).slice(0, 140),
              url: r.url,
              snippet: stripHtml(r.content).slice(0, 400),
            }));
          if (results.length) return { provider: 'tavily', results };
        }
      } catch {
        // Fall through to zero-key fallback
      }
    }

    // Zero-key fallback: Wikipedia OpenSearch + DuckDuckGo Instant Answer
    const results = [];
    try {
      const wikiUrl = `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(q)}&limit=${limit}&namespace=0&format=json`;
      const resp = await fetchFn(wikiUrl, {
        headers: { 'User-Agent': 'YoruAcademicAssistant/1.0' },
        signal: AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT_MS),
      });
      if (resp.ok) {
        const data = await resp.json();
        const titles = data?.[1] || [];
        const snippets = data?.[2] || [];
        const urls = data?.[3] || [];
        for (let idx = 0; idx < titles.length; idx++) {
          if (!isSafeExternalUrl(urls[idx])) continue;
          results.push({
            title: stripHtml(titles[idx]).slice(0, 140),
            url: urls[idx],
            snippet: stripHtml(snippets[idx] || titles[idx]).slice(0, 400),
          });
        }
      }
    } catch {
      // Ignore and try DuckDuckGo
    }

    if (results.length < limit) {
      try {
        const ddgUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(q)}&format=json&no_html=1&skip_disambig=1`;
        const resp = await fetchFn(ddgUrl, {
          headers: { 'User-Agent': 'YoruAcademicAssistant/1.0' },
          signal: AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT_MS),
        });
        if (resp.ok) {
          const data = await resp.json();
          if (data.AbstractText && isSafeExternalUrl(data.AbstractURL)) {
            results.push({
              title: stripHtml(data.Heading || q).slice(0, 140),
              url: data.AbstractURL,
              snippet: stripHtml(data.AbstractText).slice(0, 400),
            });
          }
          for (const topic of data.RelatedTopics || []) {
            if (results.length >= limit) break;
            if (topic?.Text && isSafeExternalUrl(topic.FirstURL)) {
              results.push({
                title: stripHtml(topic.Text).slice(0, 100),
                url: topic.FirstURL,
                snippet: stripHtml(topic.Text).slice(0, 400),
              });
            }
          }
        }
      } catch {
        // Return whatever was collected
      }
    }

    return results.length
      ? { provider: 'web_fallback', results: results.slice(0, limit) }
      : { provider: 'web_fallback', results: [], note: 'No web results found for query.' };
  }

  async function fetchRelevantImages({ query, max_images = 3 }) {
    if (!allowWeb) return { error: 'Image fetching is disabled in Notes-Only mode.' };
    const q = String(query || '').trim();
    if (!q) return { error: 'Empty image query' };
    const limit = Math.max(1, Math.min(4, Number(max_images) || 3));

    try {
      const apiUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrnamespace=6&gsrlimit=${limit * 3}&prop=imageinfo&iiprop=url|mime|extmetadata&iiurlwidth=800&format=json`;
      const resp = await fetchFn(apiUrl, {
        headers: { 'User-Agent': 'YoruAcademicAssistant/1.0' },
        signal: AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT_MS),
      });
      if (!resp.ok) {
        return { error: `Wikimedia Commons API error: ${resp.status}`, images: [] };
      }
      const data = await resp.json();
      const pages = Object.values(data?.query?.pages || {});
      const images = [];
      for (const page of pages) {
        const info = page?.imageinfo?.[0];
        if (!info) continue;
        const mime = String(info.mime || '').toLowerCase();
        if (!/^image\/(png|jpeg|jpg|webp|svg\+xml)$/.test(mime)) continue;
        const url = info.thumburl || info.url;
        const fullUrl = info.url || url;
        const sourcePage = info.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title || '')}`;
        if (!isSafeExternalUrl(url) || !isSafeExternalUrl(fullUrl) || !isSafeExternalUrl(sourcePage)) continue;

        images.push({
          title: stripHtml((page.title || '').replace(/^File:/i, '').replace(/\.[^.]+$/, '')).slice(0, 120),
          url: fullUrl,
          thumbnail: url,
          source_page: sourcePage,
          attribution: stripHtml(info.extmetadata?.Artist?.value || 'Wikimedia Commons').slice(0, 100),
        });
        if (images.length >= limit) break;
      }
      return { provider: 'wikimedia_commons', images };
    } catch (err) {
      return { error: `Image fetch failed: ${err.message}`, images: [] };
    }
  }

  async function executeTool(name, args = {}) {
    switch (name) {
      case 'search_notes':
        return searchNotes(args);
      case 'read_adjacent_chunks':
        return readAdjacentChunks(args);
      case 'list_subject_files':
        return listSubjectFiles(args);
      case 'get_question_bank':
        return getQuestionBank(args);
      case 'calculator':
        try {
          return { expression: args.expression, result: evaluateMathExpression(args.expression) };
        } catch (err) {
          return { error: err.message };
        }
      case 'resolve_source_links':
        return resolveSourceLinks(args);
      case 'web_search':
        return webSearch(args);
      case 'fetch_relevant_images':
        return fetchRelevantImages(args);
      default:
        return { error: `Unknown tool: ${name}` };
    }
  }

  return {
    getToolSchemas: () => getToolSchemas({ allowWeb }),
    executeTool,
  };
}
