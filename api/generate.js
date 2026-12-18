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

    const prompt = `Analyze this study image carefully and extract EVERY SINGLE possible exam-style revision flashcard from the page (like structured Arabic/Biology/IT study decks).
Detect the primary language ("ar" for Arabic or "en" for English).
${wordingRule}

Exhaustive coverage rule:
- Do NOT limit yourself to 6 cards. Generate as many cards as needed to cover the testable information on the page (every definition, fact, function, example, comparison, numbered list item, term, date, formula, and detail).
- Break dense paragraphs or multi-item lists into separate focused questions so nothing on the page is skipped.
- Write clear, direct, exam-style questions (e.g., Define / State / Explain / Mention / What is / علل / عرّف / ما المقصود بـ / اذكر).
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
In "options", provide 4 plausible choices in the same language, with exactly ONE matching the "answer" verbatim.`;

    function safeParseJson(rawText) {
      const clean = rawText.replace(/```json|```/g, '').trim();
      try {
        return JSON.parse(clean);
      } catch {
        // Fallback if output got truncated mid-card: keep all complete cards
        const lastCompleteCard = clean.lastIndexOf('},');
        if (lastCompleteCard > 0) {
          const repaired = clean.slice(0, lastCompleteCard + 1) + ']}';
          return JSON.parse(repaired);
        }
        throw new Error('Could not parse JSON from model response. Try cropping to one section of the page.');
      }
    }

    const models = ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-2.5-flash'];
    let lastError = 'All models are currently busy. Please try again in a moment.';

    for (const model of models) {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            generationConfig: {
              maxOutputTokens: 16384,
              responseMimeType: 'application/json'
            },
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
          const parsed = safeParseJson(rawText);
          return res.status(200).json(parsed);
        }
      } else {
        lastError = data.error?.message || `Gemini API error (${response.status})`;
        if (![503, 429, 404, 400].includes(response.status)) {
          return res.status(response.status).json({ error: lastError });
        }
      }
    }

    return res.status(503).json({ error: lastError });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
