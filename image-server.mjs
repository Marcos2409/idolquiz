
import http from 'node:http';

const PORT = Number(process.env.PORT || 3001);
const API_KEY = process.env.SERPAPI_KEY;

const cache = new Map();

const server = http.createServer(async (req, res) => {
    const allowedOrigins = [
        'http://localhost:4200',
        process.env.FRONTEND_URL
    ].filter(Boolean);

    const origin = req.headers.origin;

    if (allowedOrigins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
    }

    res.setHeader('Vary', 'Origin');

    res.setHeader(
        'Content-Type',
        'application/json; charset=utf-8'
    );

    const send = (status, data) => {
        res.writeHead(status);
        res.end(JSON.stringify(data));
    };

    const url = new URL(
        req.url,
        `http://localhost:${PORT}`
    );

    if (url.pathname === '/health') {
        return send(API_KEY ? 200 : 503, {
            available: Boolean(API_KEY)
        });
    }

    if (url.pathname !== '/images') {
        return send(404, { error: 'Not found' });
    }

    if (!API_KEY) {
        return send(503, {
            error: 'Falta configurar SERPAPI_KEY'
        });
    }

    const query = url.searchParams.get('q');

    if (!query || query.length > 200) {
        return send(400, {
            error: 'Consulta no válida'
        });
    }

    if (cache.has(query)) {
        return send(200, cache.get(query));
    }

    try {
        const endpoint = new URL(
            'https://serpapi.com/search.json'
        );

        endpoint.searchParams.set(
            'engine',
            'google_images'
        );

        endpoint.searchParams.set('q', query);
        endpoint.searchParams.set('api_key', API_KEY);
        endpoint.searchParams.set('safe', 'active');

        const response = await fetch(endpoint, {
            signal: AbortSignal.timeout(15000)
        });

        if (!response.ok) {
            throw new Error(`SerpAPI HTTP ${response.status}`);
        }

        const data = await response.json();

        if (data.error) {
            throw new Error(data.error);
        }

        const images = (data.images_results || [])
            .slice(0, 25)
            .map(image => ({
                url: image.thumbnail || image.original,
                source: image.link,
                title: image.title || '',
                provider: 'Google Images'
            }))
            .filter(image => image.url);

        const result = { images };

        cache.set(query, result);

        send(200, result);

    } catch (error) {
        console.error(error);

        send(502, {
            error: 'Error consultando el proveedor externo'
        });
    }
});

server.listen(PORT, '0.0.0.0', () => {
    console.log(
        `Servidor de imágenes: http://localhost:${PORT}`
    );

    if (!API_KEY) {
        console.warn('SERPAPI_KEY no configurada');
    }
});
