// Google Maps JS 키는 브라우저용 공개 키다. KMA_API_KEY는 반환하지 않는다.
module.exports = function publicConfig(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.statusCode = 405;
    return res.end(JSON.stringify({ error: 'method_not_allowed' }));
  }
  res.statusCode = 200;
  return res.end(JSON.stringify({
    googleMapsApiKey: String(process.env.GOOGLE_MAPS_API_KEY || '').trim(),
    kmaConfigured: Boolean(String(process.env.KMA_API_KEY || '').trim())
  }));
};
