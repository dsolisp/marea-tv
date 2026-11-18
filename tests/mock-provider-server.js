/* Servidor de referencia para comparaciones visuales (no se empaqueta en el APK).
 * Sirve la UI compartida y un proveedor Xtream simulado con medios de muestra.
 * Uso: node tests/mock-provider-server.js [puerto]   (por defecto 8090)
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.argv[2] || 8090);
const SAMPLE = 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4';

const LIVE_CATS = [
    { category_id: '1', category_name: 'Deportes', parent_id: 0 },
    { category_id: '2', category_name: 'Noticias', parent_id: 0 }
];
const LIVE = [
    { num: 1, name: 'Canal Deportes 1', stream_id: 101, stream_icon: '', category_id: '1', container_extension: 'mp4', epg_channel_id: 'dep1', tv_archive: 0 },
    { num: 2, name: 'Canal Deportes 2', stream_id: 102, stream_icon: '', category_id: '1', container_extension: 'mp4', epg_channel_id: 'dep2', tv_archive: 0 },
    { num: 3, name: 'Noticias 24h', stream_id: 201, stream_icon: '', category_id: '2', container_extension: 'mp4', epg_channel_id: 'not1', tv_archive: 0 },
    { num: 4, name: 'Noticias Internacional', stream_id: 202, stream_icon: '', category_id: '2', container_extension: 'mp4', epg_channel_id: 'not2', tv_archive: 0 }
];
const VOD_CATS = [{ category_id: '3', category_name: 'Películas', parent_id: 0 }];
const VOD = [
    { num: 1, name: 'Película de muestra A', stream_id: 301, category_id: '3', container_extension: 'mp4', rating: '7.5', added: '1700000000', movie_image: '' },
    { num: 2, name: 'Película de muestra B', stream_id: 302, category_id: '3', container_extension: 'mp4', rating: '6.9', added: '1700000000', movie_image: '' }
];
const SERIES_CATS = [{ category_id: '4', category_name: 'Series', parent_id: 0 }];
const SERIES = [{ num: 1, name: 'Serie de muestra', series_id: 401, category_id: '4', cover: '', plot: 'Una serie de prueba para la comparación visual.', genre: 'Drama', releaseDate: '2024-01-01' }];

function pad(n) { return (n < 10 ? '0' : '') + n; }
function stamp(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
        pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':00';
}
function epgFor(id) {
    const now = new Date();
    const a = new Date(now.getTime() - 30 * 60000);
    const b = new Date(now.getTime() + 60 * 60000);
    return {
        epg_listings: [
            { id: '1', epg_id: id, title: 'Programa en curso', lang: 'es', start: stamp(a), end: stamp(b), description: 'Emisión de prueba.', now_playing: 1, has_archive: 0 },
            { id: '2', epg_id: id, title: 'A continuación', lang: 'es', start: stamp(b), end: stamp(new Date(b.getTime() + 60 * 60000)), description: '', now_playing: 0, has_archive: 0 }
        ]
    };
}

function api(query) {
    const action = query.action || '';
    switch (action) {
        case '': return {
            user_info: { auth: 1, username: query.username || 'demo', status: 'Active', exp_date: '1800000000', is_trial: '0', active_cons: '0', created_at: '1600000000', max_connections: '1', allowed_output_formats: ['m3u8', 'ts', 'mp4'] },
            server_info: { url: '127.0.0.1', port: String(PORT), https_port: '', server_protocol: 'http', rtmp_port: '', timezone: 'America/Costa_Rica', timestamp_now: Math.floor(Date.now() / 1000), time_now: stamp(new Date()) }
        };
        case 'get_live_categories': return LIVE_CATS;
        case 'get_live_streams': return LIVE;
        case 'get_vod_categories': return VOD_CATS;
        case 'get_vod_streams': return VOD;
        case 'get_series_categories': return SERIES_CATS;
        case 'get_series': return SERIES;
        case 'get_series_info': return {
            info: { name: 'Serie de muestra', cover: '', plot: 'Una serie de prueba.', genre: 'Drama', releaseDate: '2024-01-01', rating: '7' },
            episodes: {
                '1': [
                    { id: '501', episode_num: 1, title: 'Episodio uno', container_extension: 'mp4', info: { duration_secs: 600, duration: '00:10:00', plot: '' } },
                    { id: '502', episode_num: 2, title: 'Episodio dos', container_extension: 'mp4', info: { duration_secs: 600, duration: '00:10:00', plot: '' } }
                ]
            }
        };
        case 'get_short_epg': return epgFor(query.stream_id || '1');
        case 'get_simple_data_table': return epgFor(query.stream_id || '1');
        default: return [];
    }
}

const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json' };

http.createServer(function (req, res) {
    const u = new URL(req.url, 'http://localhost');
    const p = u.pathname;
    if (p === '/player_api.php') {
        const q = {}; u.searchParams.forEach(function (v, k) { q[k] = v; });
        const body = JSON.stringify(api(q));
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        return res.end(body);
    }
    if (p === '/xmltv.php') {
        res.writeHead(200, { 'Content-Type': 'text/xml' });
        return res.end('<?xml version="1.0"?><tv generator-info-name="mock"></tv>');
    }
    if (/^\/(live|movie|series)\//.test(p)) {
        res.writeHead(302, { Location: SAMPLE });
        return res.end();
    }
    let file = path.normalize(path.join(ROOT, p === '/' ? 'index.html' : p));
    if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, function (err, data) {
        if (err) { res.writeHead(404); return res.end('not found'); }
        res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
        res.end(data);
    });
}).listen(PORT, '127.0.0.1', function () {
    console.log('mock provider + UI en http://127.0.0.1:' + PORT);
});