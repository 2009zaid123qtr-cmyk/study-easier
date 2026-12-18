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
      ? 'STRICT VERBATIM RULE: Copy definitions, terms, facts, and answers word-for-word from the image with ZERO altered words, letters, or punctuation marks.'
      : 'Keep every definition accurate, direct, and styled like an official school revision/exam card.';

    const prompt = `Analyze this study image carefully from top to bottom—including headings, paragraphs, bullet points, tables, diagrams, side notes, captions, and highlighted boxes—and turn it into exam-style revision flashcards (like structured Arabic/Biology/IT study decks).
Detect the primary language ("ar" for Arabic or "en" for English).
${wordingRule}

Rules for formulating questions:
- CRITICAL: Do NOT summarize, do NOT sample, and do NOT stop at 6 cards. Extract EVERY SINGLE distinct, testable question and answer that can be formed from this page so 100% of the content is covered.
- If a paragraph or box contains multiple separate facts, create separate cards for each distinct testable point.
- Write clear, direct, numbered-exam-style questions (e.g., Define / State / Explain / Mention / What is / علل / عرّف / ما المقصود بـ / اذكر).
- Assign each card a short 1-3 word "topic" tag (e.g., "Definitions", "Process", "التعريفات", "المقارنات") so cards can be filtered by tab.
- Preserve line breaks inside multi-point answers using "\\n".

Return ONLY a valid JSON object (no markdown fences, no extra text) in this exact format:
{
  "title": "Short 2-5 word topic title in the same language as the image",
  "language": "ar or en",
  "cards": [
    {
      "topic": "Short 1-3 word tag",
      "question": "Question text in the same language",
      "answer": "Answer text in the same language (use \\n for bullet/numbered points)",
      "options": ["Option 1", "Option 2", "Option 3", "Option 4"]
    }
  ]
}
Include ALL possible cards from the page. In "options", provide 4 plausible choices in the same language, with exactly ONE matching the "answer" verbatim.`;

    const models = ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-2.5-flash'];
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
            ],
            generationConfig: {
              temperature: 0.2,
              maxOutputTokens: 8192,
              responseMimeType: 'application/json'
            }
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
