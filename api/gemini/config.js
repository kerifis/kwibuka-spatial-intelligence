export default function handler(req, res) {
  const apiKey = process.env.VITE_GEMINI_API_KEY || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || process.env.VITE_GOOGLE_API_KEY || '';
  res.setHeader('Cache-Control', 'private, max-age=300');
  if (!apiKey) {
    res.status(503).json({ error: 'GEMINI_API_KEY environment variable is not set' });
    return;
  }
  res.status(200).json({ ready: true, key: apiKey });
}
