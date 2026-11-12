const https = require('https');

const urls = [
  'https://www.alucalculator.com/release-manifest.json',
  'https://www.alucalculator.com/',
  'https://www.alucalculator.com/machining-details/',
  'https://www.alucalculator.com/bearings/',
  'https://www.alucalculator.com/welding/',
  'https://www.alucalculator.com/gears/',
  'https://www.alucalculator.com/shafts/',
  'https://www.alucalculator.com/voltage-drop/',
  'https://www.alucalculator.com/filter-design/',
  'https://www.alucalculator.com/materials/6063-t5/',
  'https://www.alucalculator.com/materials/6082-t6/',
];

function checkUrl(url) {
  return new Promise((resolve) => {
    const u = new URL(url);
    const req = https.request(
      {
        hostname: u.hostname,
        path: u.pathname + (u.search || '') + '?_nocache=' + Date.now(),
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'Pragma': 'no-cache',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json,*/*;q=0.8',
        },
        timeout: 10000,
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => {
          if (body.length < 50000) body += chunk;
        });
        res.on('end', () => {
          resolve({
            url,
            status: res.statusCode,
            date: res.headers['date'],
            lastModified: res.headers['last-modified'],
            etag: res.headers['etag'],
            server: res.headers['server'],
            bodyLength: body.length,
            bodySnippet: body.substring(0, 300),
            fullBody: body,
          });
        });
      }
    );

    req.on('error', (err) => {
      resolve({ url, error: err.message });
    });
    req.on('timeout', () => {
      req.destroy();
      resolve({ url, error: 'TIMEOUT' });
    });
    req.end();
  });
}

async function run() {
  for (const url of urls) {
    const res = await checkUrl(url);
    console.log('=== ' + url + ' ===');
    if (res.error) {
      console.log('ERROR:', res.error);
    } else {
      console.log(`Status: ${res.status} | Date: ${res.date} | Last-Modified: ${res.lastModified || 'N/A'} | ETag: ${res.etag || 'N/A'}`);
      // Check content keywords
      if (url.includes('machining-details')) {
        console.log('Contains vf·ap·ae / vf?:', res.fullBody.includes('v_f') || res.fullBody.includes('vf'));
        console.log('Contains vc·ap·ae / vc?:', res.fullBody.includes('v_c') || res.fullBody.includes('vc'));
      }
      if (url.includes('bearings')) {
        console.log('Contains 10^6:', res.fullBody.includes('10^6') || res.fullBody.includes('10⁶'));
      }
      if (url.includes('welding')) {
        console.log('Contains sqrt(2) or 1.414:', res.fullBody.includes('\\sqrt{2}') || res.fullBody.includes('sqrt'));
      }
      if (url.includes('materials')) {
        console.log('Contains certified density?:', res.fullBody.includes('certified density') || res.fullBody.includes('Certified Density') || res.fullBody.includes('sertifikalı yoğunluk'));
      }
      if (url.includes('release-manifest')) {
        console.log('Release manifest content:', res.bodySnippet);
      }
    }
  }
}

run();
