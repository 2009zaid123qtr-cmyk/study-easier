export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ error: 'GEMINI_API_KEY is missing in Vercel Environment Variables.' });
    }

    const { imageBase64, mimeType, verbatim = false } = req.body || {};
    if (!imageBase64) {
      return res.status(400).json({ error: 'No image data received.' });
    }

    const wordingRule = verbatim
      ? 'STRICT RULE: Copy definitions, terms, and answers verbatim with exact wording from the image—do not paraphrase or alter words, letters, or punctuation.'
      : 'Keep definitions accurate and concise while clearly explaining each concept.';

    const prompt = `Analyze this study image carefully. Detect the primary language of the text (e.g., "ar" for Arabic or "en" for English).
${wordingRule}

Return ONLY a valid JSON object (no markdown fences, no extra text) in this exact format:
{
  "title": "Short 2-5 word topic title in the same language as the image",
  "language": "ar or en",
  "cards": [
    {
      "question": "Question text in the same language",
      "answer": "Answer text in the same language",
      "options": ["Wrong or correct option 1", "Option 2", "Option 3", "Option 4"]
    }
  ]
}
Include 6 cards. For each card's "options" array, include 4 plausible choices in the same language, with exactly ONE matching the "answer" verbatim.`;

    const models = ['gemini-4-hydrogen', 'gemini-2.5-flash', 'gemini-2.0-flash'];
    let lastError = 'All models are currently busy. Please try again in a moment.';

    for (const model of models) {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: prompt },
                  {
                    inlineData: {
                      mimeType: mimeType || 'image/jpeg',
                      data: imageBase64
                    }
                  }
                ]
              }
            ]
          })
        }
      );

      const data = await response.json();

      if (response.ok) {
        const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
        if (rawText) {
          const cleanJson = rawText.replace(/```json|```/g, '').trim();
          const parsed = JSON.parse(cleanJson);
          return res.status(200).json(parsed);
        }
      } else {
        lastError = data.error?.message || `Gemini API error (${response.status})`;
        // Retry next model on high demand / overload (503, 429) or missing model (404)
        if (![503, 429, 404].includes(response.status)) {
          return res.status(response.status).json({ error: lastError });
        }
      }
    }

    return res.status(503).json({ error: lastError });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
