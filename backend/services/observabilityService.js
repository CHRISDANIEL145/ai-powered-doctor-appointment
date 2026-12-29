import { monitorEventLoopDelay } from 'perf_hooks';

const SENSITIVE_PATTERN = /password|token|secret|authorization|cookie|mfasecret|rawreport|extractedtext|signature/i;

const DURATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30];

const state = {
    startedAt: Date.now(),
    inFlight: 0,
    httpRequestsTotal: new Map(),
    errorCategoriesTotal: new Map(),
    durationBuckets: new Map(),
    durationSum: new Map(),
    durationCount: new Map(),
    aiProxyRequests: new Map(),
    bookingOutcomes: new Map()
};

let loopMonitor = null;
try {
    loopMonitor = monitorEventLoopDelay({ resolution: 20 });
    loopMonitor.enable();
} catch {
    loopMonitor = null;
}

const sanitizeForLog = (obj, depth = 0) => {
    if (depth > 3 || obj === null || obj === undefined) return obj;
    if (Array.isArray(obj)) return obj.slice(0, 10).map((x) => sanitizeForLog(x, depth + 1));
    if (typeof obj === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(obj)) {
            out[k] = SENSITIVE_PATTERN.test(k) ? '[REDACTED]' : sanitizeForLog(v, depth + 1);
        }
        return out;
    }
    if (typeof obj === 'string' && obj.length > 256) return `${obj.slice(0, 256)}...`;
    return obj;
};

export const logStructured = (level, event, details = {}) => {
    if (process.env.NODE_ENV === 'test' && process.env.ENABLE_TEST_LOGS !== 'true') {
        return;
    }
    const payload = {
        ts: new Date().toISOString(),
        level,
        service: 'prescripto-backend',
        event,
        ...sanitizeForLog(details)
    };
    const line = JSON.stringify(payload);
    if (level === 'error') {
        console.error(line);
    } else if (level === 'warn') {
        console.warn(line);
    } else {
        console.log(line);
    }
};

const normalizeRouteLabel = (req) => {
    const raw = (req.baseUrl || '') + (req.route?.path || req.path || '/');
    return String(raw)
        .replace(/[0-9a-fA-F]{24}/g, ':id')
        .replace(/\d+/g, ':num')
        .replace(/\/+/g, '/') || '/';
};

const categorizeStatus = (status, route) => {
    if (status === 401 || status === 403) return 'auth_or_consent_denied';
    if (status === 400 || status === 404 || status === 409 || status === 413 || status === 422) return 'client_validation_or_conflict';
    if (status === 429) return 'rate_limited';
    if (status === 503 && route.includes('/api/ai')) return 'ai_service_unavailable';
    if (status === 504) return 'request_timeout';
    if (status >= 500) return 'server_error';
    return null;
};

const incMap = (map, key, amount = 1) => {
    map.set(key, (map.get(key) || 0) + amount);
};

export const recordAiProxyMetric = (operation, outcome) => {
    incMap(state.aiProxyRequests, `${operation}|${outcome}`);
};

export const recordBookingMetric = (outcome) => {
    incMap(state.bookingOutcomes, outcome);
};

export const metricsMiddleware = (req, res, next) => {
    if (req.path === '/metrics') return next();
    const startNs = process.hrtime.bigint();
    state.inFlight += 1;
    let decremented = false;

    const finalize = (completed) => {
        if (!decremented) {
            decremented = true;
            state.inFlight = Math.max(0, state.inFlight - 1);
        }
        if (!completed) return;

        const durationSec = Number(process.hrtime.bigint() - startNs) / 1e9;
        const route = normalizeRouteLabel(req);
        const method = req.method;
        const status = res.statusCode || 200;

        incMap(state.httpRequestsTotal, `${method}|${route}|${status}`);
        const baseKey = `${method}|${route}`;
        incMap(state.durationCount, baseKey, 1);
        incMap(state.durationSum, baseKey, durationSec);

        for (const le of DURATION_BUCKETS) {
            if (durationSec <= le) {
                incMap(state.durationBuckets, `${baseKey}|${le}`, 1);
            }
        }
        incMap(state.durationBuckets, `${baseKey}|+Inf`, 1);

        const category = categorizeStatus(status, route);
        if (category) {
            incMap(state.errorCategoriesTotal, category);
        }

        if (status >= 500 || durationSec > 2.0) {
            logStructured(status >= 500 ? 'error' : 'warn', 'http_request', {
                correlationId: req.correlationId,
                method,
                route,
                status,
                durationMs: Math.round(durationSec * 1000)
            });
        }
    };

    res.on('finish', () => finalize(true));
    res.on('close', () => finalize(false));
    return next();
};

export const resetMetricsForTest = () => {
    state.httpRequestsTotal.clear();
    state.errorCategoriesTotal.clear();
    state.durationBuckets.clear();
    state.durationSum.clear();
    state.durationCount.clear();
    state.aiProxyRequests.clear();
    state.bookingOutcomes.clear();
    state.inFlight = 0;
};

export const renderPrometheusMetrics = ({ dbReadyState = 0 } = {}) => {
    const lines = [];
    const mem = process.memoryUsage();
    const uptimeSec = (Date.now() - state.startedAt) / 1000;
    const lagP95Sec = loopMonitor ? loopMonitor.percentile(95) / 1e9 : 0;

    lines.push('# HELP prescripto_backend_uptime_seconds Process uptime in seconds');
    lines.push('# TYPE prescripto_backend_uptime_seconds gauge');
    lines.push(`prescripto_backend_uptime_seconds ${uptimeSec.toFixed(2)}`);

    lines.push('# HELP prescripto_postgresql_connected PostgreSQL readiness state (1=connected, 0=not connected)');
    lines.push('# TYPE prescripto_postgresql_connected gauge');
    lines.push(`prescripto_postgresql_connected ${dbReadyState === 1 ? 1 : 0}`);

    lines.push('# HELP prescripto_http_in_flight_requests Current in-flight HTTP requests');
    lines.push('# TYPE prescripto_http_in_flight_requests gauge');
    lines.push(`prescripto_http_in_flight_requests ${state.inFlight}`);

    lines.push('# HELP prescripto_nodejs_rss_bytes Resident set size in bytes');
    lines.push('# TYPE prescripto_nodejs_rss_bytes gauge');
    lines.push(`prescripto_nodejs_rss_bytes ${mem.rss}`);

    lines.push('# HELP prescripto_nodejs_heap_used_bytes V8 heap used bytes');
    lines.push('# TYPE prescripto_nodejs_heap_used_bytes gauge');
    lines.push(`prescripto_nodejs_heap_used_bytes ${mem.heapUsed}`);

    lines.push('# HELP prescripto_nodejs_eventloop_lag_p95_seconds Event loop p95 lag seconds');
    lines.push('# TYPE prescripto_nodejs_eventloop_lag_p95_seconds gauge');
    lines.push(`prescripto_nodejs_eventloop_lag_p95_seconds ${lagP95Sec.toFixed(6)}`);

    lines.push('# HELP prescripto_http_requests_total Total HTTP requests processed');
    lines.push('# TYPE prescripto_http_requests_total counter');
    for (const [k, v] of state.httpRequestsTotal.entries()) {
        const [method, route, status] = k.split('|');
        lines.push(`prescripto_http_requests_total{method="${method}",route="${route}",status="${status}"} ${v}`);
    }

    lines.push('# HELP prescripto_error_categories_total Error count by category (PHI-free)');
    lines.push('# TYPE prescripto_error_categories_total counter');
    for (const [cat, v] of state.errorCategoriesTotal.entries()) {
        lines.push(`prescripto_error_categories_total{category="${cat}"} ${v}`);
    }

    lines.push('# HELP prescripto_http_request_duration_seconds Request latency histogram');
    lines.push('# TYPE prescripto_http_request_duration_seconds histogram');
    for (const [baseKey, count] of state.durationCount.entries()) {
        const [method, route] = baseKey.split('|');
        for (const le of [...DURATION_BUCKETS, '+Inf']) {
            const bVal = state.durationBuckets.get(`${baseKey}|${le}`) || 0;
            lines.push(`prescripto_http_request_duration_seconds_bucket{method="${method}",route="${route}",le="${le}"} ${bVal}`);
        }
        lines.push(`prescripto_http_request_duration_seconds_sum{method="${method}",route="${route}"} ${(state.durationSum.get(baseKey) || 0).toFixed(6)}`);
        lines.push(`prescripto_http_request_duration_seconds_count{method="${method}",route="${route}"} ${count}`);
    }

    lines.push('# HELP prescripto_ai_proxy_requests_total Backend-to-FastAPI proxy calls');
    lines.push('# TYPE prescripto_ai_proxy_requests_total counter');
    for (const [k, v] of state.aiProxyRequests.entries()) {
        const [op, outcome] = k.split('|');
        lines.push(`prescripto_ai_proxy_requests_total{operation="${op}",outcome="${outcome}"} ${v}`);
    }

    lines.push('# HELP prescripto_booking_outcomes_total Atomic booking outcomes');
    lines.push('# TYPE prescripto_booking_outcomes_total counter');
    for (const [outcome, v] of state.bookingOutcomes.entries()) {
        lines.push(`prescripto_booking_outcomes_total{outcome="${outcome}"} ${v}`);
    }

    return `${lines.join('\n')}\n`;
};
